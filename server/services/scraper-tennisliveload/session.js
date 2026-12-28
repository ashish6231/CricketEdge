/**
 * services/scraper-tennisliveload/session.js
 * TennisLiveLoad Session Manager
 *
 * Reuse the session stored in MariaDB and coordinate upstream login recovery
 * across polling requests, worker replicas and the admin panel.
 */

const fs = require('fs');
const path = require('path');
const axios = require('axios');
const prisma = require('../../db/prisma');
const transport = require('./transport');
const { getCacheRedisClient, acquireLock, refreshLock, releaseLock } = require('../../shared/redis');
const { createLoginRecoveryStore, getRateLimitRetryAt, getLoginRetryAfter } = require('./loginRecovery');

const COOKIES_FILE = process.env.TLL_COOKIES_FILE || path.join(__dirname, '../../tennis_cookies.json');
const SESSION_KEY = 'TENNIS_SESSION_COOKIES';
const LOCK_KEY = 'scraper:tll:lock';
const recoveryStore = createLoginRecoveryStore(prisma.siteSettings);
const LOCK_TTL_SEC = 30;

const FIXED_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

let _sessionCookies = '';
let _heartbeatTimer = null;
let _isLockHolder = false;
let _consecutive401Count = 0;
let _loginPromise = null;
let _pendingLogin = null;
let _recovery = null;
let _dbSyncPromise = null;
let _lastLoginError = null;
let _lastDbSyncAt = 0;

function normalizeSessionCookie(value) {
  let cookie = String(value || '').trim().replace(/^"|"$/g, '')
    .replace(/^Cookie:\s*/i, '').replace(/\\([*~])/g, '$1');
  if (!cookie) return '';
  const namedCookie = cookie.split(';').map(part => part.trim())
    .find(part => /^cricket_live_load_session=/i.test(part));
  if (namedCookie) return namedCookie.slice(namedCookie.indexOf('=') + 1).trim() ? namedCookie : '';
  return `cricket_live_load_session=${cookie}`;
}

function getCookies() {
  return normalizeSessionCookie(_sessionCookies);
}

function getFixedUserAgent() {
  return FIXED_USER_AGENT;
}

function getCookieExpiryMs(cookie = _sessionCookies) {
  if (!cookie) return 0;
  const parts = cookie.split('*');
  if (parts.length >= 6) {
    const expiry = parseInt(parts[5], 10);
    if (!isNaN(expiry) && expiry > 0) return Math.max(0, expiry - Date.now());
  }
  return -1;
}

function getCookieExpiryTimestamp(cookie = _sessionCookies) {
  if (!cookie) return null;
  const parts = cookie.split('*');
  if (parts.length >= 6) {
    const expiry = parseInt(parts[5], 10);
    if (!isNaN(expiry) && expiry > 0) return expiry;
  }
  return null;
}

function isConnected() {
  const cookie = getCookies();
  if (!cookie || _pendingLogin || _consecutive401Count > 0) return false;
  const msLeft = getCookieExpiryMs(cookie);
  return msLeft === -1 || msLeft > 0;
}

function sessionRevision(row) {
  // Direct edits in MariaDB can change just the cookie, leaving Prisma's
  // updatedAt untouched. Match both before replacing any existing session.
  const where = { key: SESSION_KEY, updatedAt: row.updatedAt };
  if (typeof row.value?.cookie === 'string') {
    where.value = { path: '$.cookie', equals: row.value.cookie };
  }
  return where;
}

async function reconcileExpiry(row, cookie) {
  const expiry = getCookieExpiryTimestamp(cookie);
  if (!row?.updatedAt || !expiry || expiry <= Date.now() || row.value.expiry === expiry) return;
  try {
    await prisma.siteSettings.updateMany({
      where: sessionRevision(row),
      data: { value: { ...row.value, expiry }, isPublic: false },
    });
  } catch {
    console.warn('⚠️  [TLL-Session] Could not update the stored session expiry');
  }
}

/**
 * Save session ONLY to MariaDB Database (and in-memory + optional redis cache).
 * Strictly NEVER writes to .env!
 */
async function saveSession(newCookie, { previousCookie, expectedRow } = {}) {
  if (!newCookie || typeof newCookie !== 'string') return false;
  const trimmed = normalizeSessionCookie(newCookie);
  if (!trimmed || /[\r\n]/.test(trimmed) || getCookieExpiryMs(trimmed) === 0) return false;

  const expiryMs = getCookieExpiryTimestamp(trimmed);

  // 1. Save to MariaDB (Single Source of Truth)
  try {
    const value = { cookie: trimmed, expiry: expiryMs, updatedAt: new Date().toISOString() };
    const key = SESSION_KEY;
    const create = { key, value, category: 'scraper', isPublic: false,
      description: 'Active tennisliveload.com session cookie' };
    if (previousCookie) {
      const { ok, row, cookie } = await readSessionRowFromDb({ retries: 0 });
      if (!ok || cookie !== previousCookie || getCookies() !== previousCookie) return false;
      expectedRow = row;
    }
    // Only an explicit admin save can unconditionally replace a session. An
    // automatic response belongs to the exact DB revision it started with.
    if (expectedRow === null) {
      await prisma.siteSettings.create({ data: create });
    } else if (expectedRow !== undefined) {
      const updatedAt = new Date(Math.max(Date.now(), expectedRow.updatedAt.getTime() + 1));
      const { count } = await prisma.siteSettings.updateMany({
        where: sessionRevision(expectedRow),
        data: { value, updatedAt, isPublic: false },
      });
      if (count === 0) return false;
    } else {
      await prisma.siteSettings.upsert({
        where: { key }, create, update: { value, isPublic: false },
      });
    }
  } catch (error) {
    if (expectedRow === null && error.code === 'P2002') return false;
    _lastLoginError = 'Could not save the session cookie to MariaDB';
    console.warn(`⚠️  [TLL-Session] ${_lastLoginError}`);
    return false;
  }
  if (trimmed !== getCookies()) _consecutive401Count = 0;
  _sessionCookies = trimmed;
  _pendingLogin = null;
  _lastLoginError = null;
  _lastDbSyncAt = Date.now();
  cacheLocalSession(trimmed);

  // 2. Cache in Redis (if available)
  try {
    const redis = getCacheRedisClient();
    await redis.set('tll:session:cookies', trimmed, 'EX', 86400 * 2);
  } catch {}

  const msLeft = getCookieExpiryMs(trimmed);
  const hoursLeft = msLeft > 0 ? (msLeft / (1000 * 60 * 60)).toFixed(1) : 'unknown';
  console.log(`✅ [TLL-Session] session updated (valid for ~${hoursLeft}h)`);
  return true;
}

async function readSessionRowFromDb({ retries = 1 } = {}) {
  if (!prisma || typeof prisma.siteSettings?.findUnique !== 'function') return { ok: false, row: null };
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const row = await prisma.siteSettings.findUnique({ where: { key: SESSION_KEY } });
      const cookie = row?.value?.cookie ? normalizeSessionCookie(row.value.cookie) : '';
      return { ok: true, row, cookie };
    } catch {
      if (attempt < retries) {
        await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)));
      } else {
        console.warn('⚠️  [TLL-Session] failed to query DB for cookie');
      }
    }
  }
  return { ok: false, row: null, cookie: '' };
}

/**
 * Pull any newer/different valid cookie stored in MariaDB (e.g. saved by another
 * process/deploy or via the admin panel) into memory before triggering auto-login.
 */
async function syncSessionFromDb({ excludeCookie = '', requireRead = false } = {}) {
  const excluded = normalizeSessionCookie(excludeCookie);
  const previous = getCookies();
  const { ok, cookie, row } = await readSessionRowFromDb({ retries: 0 });
  // An unreadable row is not evidence that the shared session needs replacing.
  if (!ok && requireRead) throw new Error('Session lookup failed');
  if (!ok) return false;
  _lastDbSyncAt = Date.now();
  const current = getCookies();
  if (current !== previous) return isConnected() && current !== excluded;
  if (!cookie || getCookieExpiryMs(cookie) === 0) {
    if (current) {
      _sessionCookies = cookie;
      cacheLocalSession('');
    }
    return false;
  }
  if (cookie === excluded) return false;
  if (cookie !== current) {
    _sessionCookies = cookie;
    _pendingLogin = null;
    _consecutive401Count = 0;
    _lastLoginError = null;
    cacheLocalSession(cookie);
    await reconcileExpiry(row, cookie);
    console.log('🔄 [TLL-Session] synced newer session cookie from MariaDB Database');
  }
  return isConnected();
}

async function syncFromDbIfStale(maxAgeMs = 60000) {
  if (_dbSyncPromise) return _dbSyncPromise;
  if (Date.now() - _lastDbSyncAt < maxAgeMs) return false;
  _lastDbSyncAt = Date.now();
  _dbSyncPromise = syncSessionFromDb().finally(() => { _dbSyncPromise = null; });
  return _dbSyncPromise;
}

// Mirror only a successful DB read. A missing/cleared row is authoritative.
function cacheLocalSession(cookie) {
  try {
    const tmp = COOKIES_FILE + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ cookies: cookie, expiry: getCookieExpiryTimestamp(cookie), updatedAt: new Date().toISOString() }), { mode: 0o600 });
    fs.renameSync(tmp, COOKIES_FILE);
  } catch { /* Read-only deployments can still use MariaDB. */ }
}

async function loadSavedSession() {
  const previous = getCookies();
  _lastDbSyncAt = Date.now();
  const { ok: dbOk, cookie, row } = await readSessionRowFromDb({ retries: 0 });

  if (previous !== getCookies()) return isConnected();
  if (dbOk) {
    if (cookie !== getCookies()) {
      _sessionCookies = cookie;
      _consecutive401Count = 0;
    }
    cacheLocalSession(cookie);
    await reconcileExpiry(row, cookie);
  } else if (!getCookies() && !_consecutive401Count) {
    // Do not initiate a second login or overwrite MariaDB during an outage.
    try {
      const saved = normalizeSessionCookie(JSON.parse(fs.readFileSync(COOKIES_FILE, 'utf8')).cookies);
      if (getCookieExpiryMs(saved) > 0) _sessionCookies = saved;
    } catch { /* No usable local copy. */ }
  }
  _lastDbSyncAt = Date.now();
  return isConnected();
}

async function prepareRequest() {
  if (_pendingLogin) return autoLogin();
  // Keep picking up replacements from other workers even during a login cooldown.
  if (isConnected()) {
    // A slow database check must not stall all four healthy feeds at once.
    void syncFromDbIfStale(60000).catch(() => {});
    return true;
  }
  await syncFromDbIfStale(10000);
  if (isConnected()) return true;
  const cookie = getCookies();
  const reason = !cookie ? 'missing_session' : getCookieExpiryMs(cookie) === 0 ? 'expired_session' : 'rejected_session';
  return autoLogin({ reason, failedCookie: cookie });
}

// A successful provider login can revoke the old cookie. Keep the result private
// until the original DB revision is updated or a newer session supersedes it.
async function persistLogin(pending) {
  if (await saveSession(pending.cookie, { expectedRow: pending.row })) return true;
  const latest = await readSessionRowFromDb({ retries: 0 });
  if (latest.ok && (latest.row?.updatedAt?.getTime() !== pending.row?.updatedAt?.getTime()
      || latest.cookie !== pending.previousCookie)) {
    _pendingLogin = null;
    return syncSessionFromDb({ excludeCookie: pending.previousCookie });
  }
  if (_pendingLogin !== pending) return isConnected();
  pending.retryAt = Date.now() + 5000;
  _lastLoginError = 'Login succeeded. Retrying the session save to MariaDB.';
  return false;
}

async function syncLoginRecoveryStatus() {
  try {
    const state = await recoveryStore.read();
    if (state && (!_recovery || state.retryAt >= _recovery.retryAt)) _recovery = state;
  } catch {
    // Keep the last known retry window if MariaDB is temporarily unavailable.
  }
}

async function autoLogin({ reason = '401', failedCookie = '' } = {}) {
  const failed = normalizeSessionCookie(failedCookie);
  const current = getCookies();
  if (failed && current && current !== failed && isConnected()) return true;
  if (_loginPromise) return _loginPromise;
  if (_pendingLogin && getCookieExpiryMs(_pendingLogin.cookie) === 0) _pendingLogin = null;
  if (_pendingLogin) {
    if (_pendingLogin.retryAt > Date.now()) return false;
    _loginPromise = persistLogin(_pendingLogin).finally(() => { _loginPromise = null; });
    return _loginPromise;
  }

  const email = process.env.TENNIS_EMAIL;
  const password = process.env.TENNIS_PASSWORD;
  if (!email || !password) {
    _lastLoginError = 'TENNIS_EMAIL or TENNIS_PASSWORD not configured';
    return false;
  }
  if (_recovery?.retryAt > Date.now()) return false;

  _loginPromise = (async () => {
    try {
      if (await syncSessionFromDb({ excludeCookie: failed || current, requireRead: true })) return true;
      const { state, revision } = await recoveryStore.claim();
      _recovery = state;
      if (!revision) return false;

      // The admin or another worker may have replaced the cookie while we
      // acquired the shared retry window. Check again before any HTTP call.
      const before = await readSessionRowFromDb({ retries: 0 });
      if (!before.ok) throw new Error('Session lookup failed');
      const excluded = failed || current;
      if (getCookies() !== current && isConnected()) return true;
      if (before.cookie !== excluded && getCookieExpiryMs(before.cookie) !== 0) {
        return syncSessionFromDb({ excludeCookie: excluded });
      }

      // Only persist controlled diagnostic messages. Never store a response
      // body, request headers, raw exception or credentials in the retry row.
      async function failedLogin(message, retryAfter, rateLimited = false) {
        const until = getRateLimitRetryAt(retryAfter, Date.now(), rateLimited ? undefined : 0);
        _recovery = { ...state, lastError: message, rateLimited, retryAt: Math.max(state.retryAt, until) };
        _lastLoginError = message;
        try { await recoveryStore.saveFailure(revision, _recovery); }
        catch { /* Keep the local cooldown if the DB is unavailable. */ }
        console.warn('⚠️  [TLL-Session]', message);
        // A concurrent admin save still takes priority over a failed attempt.
        if (getCookies() !== current && isConnected()) return true;
        return syncSessionFromDb({ excludeCookie: excluded });
      }

      console.log(`🔑 [TLL-Session] requesting upstream login (${reason})`);
      const baseUrl = (process.env.TENNIS_BASE_URL || 'https://tennisliveload.com').replace(/\/$/, '');
      const res = await axios.post(`${baseUrl}/api/auth/login`, { email, password }, {
        ...transport,
        headers: {
          'User-Agent': FIXED_USER_AGENT,
          'Accept': 'application/json, text/plain, */*',
          'Referer': `${baseUrl}/login`,
          'Origin': baseUrl,
          'Content-Type': 'application/json',
        },
        timeout: 15000,
        maxRedirects: 0,
        validateStatus: () => true,
      }).catch(error => ({ networkError: ['ECONNABORTED', 'ETIMEDOUT'].includes(error.code)
        ? 'Upstream login timed out' : 'Could not connect to upstream login' }));

      if (res.networkError) return failedLogin(res.networkError);
      const retryAfter = res.headers?.['retry-after'];
      if (res.status === 429) {
        return failedLogin('Upstream login rate limit (HTTP 429)', getLoginRetryAfter(res.headers), true);
      }
      // A sign-in redirect may itself set the cookie. Never replay the POST.
      if ((res.status < 200 || res.status >= 300) && ![301, 302, 303, 307, 308].includes(res.status)) {
        return failedLogin(`Upstream login HTTP ${res.status}`, retryAfter);
      }
      const cookie = readSetCookie(res.headers?.['set-cookie']);
      if (!cookie || cookie === excluded || getCookieExpiryMs(cookie) === 0) {
        return failedLogin('Login response did not include a new valid session cookie', retryAfter);
      }
      _pendingLogin = { cookie, row: before.row ?? null, previousCookie: before.cookie };
      return persistLogin(_pendingLogin);
    } catch {
      if (!_recovery?.rateLimited) _lastLoginError = 'Could not complete coordinated login recovery';
      console.warn(`❌ [TLL-Session] ${_lastLoginError}`);
      return false;
    }
  })();
  try {
    return await _loginPromise;
  } finally {
    _loginPromise = null;
  }
}

function recordSuccessfulCall(usedCookie = getCookies()) {
  if (usedCookie === getCookies()) _consecutive401Count = 0;
}

function record401Failure(usedCookie = getCookies()) {
  if (usedCookie === getCookies()) _consecutive401Count++;
  return _consecutive401Count;
}

function readSetCookie(header) {
  const list = Array.isArray(header) ? header : [header];
  // Some proxies combine Set-Cookie headers. Don't split the comma in Expires.
  const last = list.flatMap(raw => String(raw || '').split(/,\s*(?=[^=;,\s]+=)/))
    .map(part => part.trim()).findLast(part => /^cricket_live_load_session=/i.test(part));
  if (!last || /[\r\n]/.test(last)) return '';
  const maxAge = last.match(/;\s*max-age\s*=\s*(-?\d+)/i);
  const expires = last.match(/;\s*expires\s*=\s*([^;]+)/i);
  if (maxAge ? Number(maxAge[1]) <= 0 : expires && Date.parse(expires[1]) <= Date.now()) return '';
  return normalizeSessionCookie(last.split(';')[0]);
}

async function saveRefreshedCookies(header, usedCookie = getCookies()) {
  const current = getCookies();
  if (current !== usedCookie) return;
  const refreshed = readSetCookie(header);
  if (!refreshed || refreshed === current || getCookieExpiryMs(refreshed) === 0) return;
  const oldExpiry = getCookieExpiryTimestamp(current) || 0;
  if ((getCookieExpiryTimestamp(refreshed) || 0) >= oldExpiry) {
    await saveSession(refreshed, { previousCookie: current });
  }
}

async function acquireSingletonLock(timeoutMs = 60000) {
  const pid = `${process.pid}-${Date.now()}`;
  const start = Date.now();

  console.log('🔒 [TLL-Session] acquiring singleton scraper lock...');
  while (Date.now() - start < timeoutMs) {
    const acquired = await acquireLock(LOCK_KEY, LOCK_TTL_SEC, pid);
    if (acquired) {
      _isLockHolder = true;
      console.log('👑 [TLL-Session] singleton lock acquired! Active scraper process:', pid);

      // Setup heartbeat to refresh lock every 10s
      if (_heartbeatTimer) clearInterval(_heartbeatTimer);
      _heartbeatTimer = setInterval(async () => {
        if (_isLockHolder) {
          await refreshLock(LOCK_KEY, LOCK_TTL_SEC, pid);
        }
      }, 10000);

      // Clean release on shutdown
      const cleanup = async () => {
        if (_isLockHolder) {
          console.log('👋 [TLL-Session] releasing singleton lock on shutdown...');
          _isLockHolder = false;
          if (_heartbeatTimer) clearInterval(_heartbeatTimer);
          await releaseLock(LOCK_KEY, pid);
        }
      };

      process.once('SIGTERM', async () => {
        await cleanup();
        process.exit(0);
      });
      process.once('SIGINT', async () => {
        await cleanup();
        process.exit(0);
      });

      return true;
    }

    // Wait 1s and retry
    await new Promise(r => setTimeout(r, 1000));
  }

  console.warn('⚠️  [TLL-Session] could not acquire singleton lock within timeout. Running in standby.');
  return false;
}

function isSingletonLeader() {
  return _isLockHolder;
}

function getNextSessionCheckAt() {
  if (_pendingLogin) return _pendingLogin.retryAt;
  if (isConnected()) return getCookieExpiryTimestamp();
  if (_recovery?.retryAt > Date.now()) return _recovery.retryAt;
  // The cookie can expire during a slow poll, or the shared lookup may fail.
  return Date.now() + 10000;
}

function getStatus() {
  const cookie = getCookies();
  const msLeft = getCookieExpiryMs(cookie);
  const expiryTimestamp = getCookieExpiryTimestamp(cookie);
  const connected = isConnected();
  const hoursLeft = msLeft > 0 ? (msLeft / 3600000).toFixed(1) : msLeft === 0 ? '0' : 'Unknown';
  const sessionState = !cookie ? 'missing' : msLeft === 0 ? 'expired' : connected ? 'active' : 'rejected';
  const nextAttempt = _pendingLogin?.retryAt ?? _recovery?.retryAt;
  const retryAt = nextAttempt > Date.now() ? nextAttempt : null;
  const baseUrl = process.env.TENNIS_BASE_URL || 'https://tennisliveload.com';

  return {
    providerHost: URL.canParse(baseUrl) ? new URL(baseUrl).hostname : null,
    isConnected: connected,
    hoursLeft,
    msLeft,
    sessionState,
    expiryTimestamp,
    hasCredentials: Boolean(process.env.TENNIS_EMAIL && process.env.TENNIS_PASSWORD),
    consecutive401s: _consecutive401Count,
    source: 'MariaDB Database',
    lastLoginAttemptAt: _recovery?.lastAttemptAt ? new Date(_recovery.lastAttemptAt).toISOString() : null,
    loginRetryAt: retryAt,
    loginRateLimited: Boolean(retryAt && _recovery?.rateLimited),
    lastLoginError: _pendingLogin ? _lastLoginError : retryAt && _recovery?.rateLimited ? 'Upstream login rate limit (HTTP 429)'
      : connected ? null : _recovery?.lastError || _lastLoginError,
    // Compat for AdminSettings.jsx UI metrics:
    automatedAttemptsUsed: 0,
    emergencyTryAvailable: true,
  };
}

module.exports = {
  getCookies,
  getFixedUserAgent,
  isConnected,
  getCookieExpiryMs,
  getCookieExpiryTimestamp,
  saveSession,
  syncSessionFromDb,
  syncFromDbIfStale,
  loadSavedSession,
  prepareRequest,
  syncLoginRecoveryStatus,
  autoLogin,
  saveRefreshedCookies,
  recordSuccessfulCall,
  record401Failure,
  acquireSingletonLock,
  isSingletonLeader,
  getNextSessionCheckAt,
  getStatus,
};

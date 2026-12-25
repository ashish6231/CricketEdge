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
const { getRedisClient, acquireLock, refreshLock, releaseLock } = require('../../shared/redis');
const { createLoginRecoveryStore, getRateLimitRetryAt } = require('./loginRecovery');

const COOKIES_FILE = process.env.TLL_COOKIES_FILE || path.join(__dirname, '../../tennis_cookies.json');
const LOCK_KEY = 'scraper:tll:lock';
const recoveryStore = createLoginRecoveryStore(prisma.siteSettings);
const LOCK_TTL_SEC = 30;

const FIXED_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

let _sessionCookies = '';
let _heartbeatTimer = null;
let _isLockHolder = false;
let _consecutive401Count = 0;
let _loginPromise = null;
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
  if (!cookie || _consecutive401Count > 0) return false;
  const msLeft = getCookieExpiryMs(cookie);
  return msLeft === -1 || msLeft > 0;
}

/**
 * Save session ONLY to MariaDB Database (and in-memory + optional redis cache).
 * Strictly NEVER writes to .env!
 */
async function saveSession(newCookie, { previousCookie } = {}) {
  if (!newCookie || typeof newCookie !== 'string') return false;
  const trimmed = normalizeSessionCookie(newCookie);
  if (!trimmed) return false;

  const expiryMs = getCookieExpiryTimestamp(trimmed);

  // 1. Save to MariaDB (Single Source of Truth)
  try {
    const value = { cookie: trimmed, expiry: expiryMs, updatedAt: new Date().toISOString() };
    if (previousCookie) {
      const { ok, row, cookie } = await readSessionRowFromDb({ retries: 0 });
      if (!ok || cookie !== previousCookie || getCookies() !== previousCookie) return false;
      const updatedAt = new Date(Math.max(Date.now(), row.updatedAt.getTime() + 1));
      const { count } = await prisma.siteSettings.updateMany({
        where: { key: 'TENNIS_SESSION_COOKIES', updatedAt: row.updatedAt },
        data: { value, updatedAt },
      });
      if (count === 0) return false;
    } else {
      await prisma.siteSettings.upsert({
        where: { key: 'TENNIS_SESSION_COOKIES' },
        create: {
          key: 'TENNIS_SESSION_COOKIES',
          value,
          category: 'scraper',
          description: 'Active tennisliveload.com session cookie',
          isPublic: false,
        },
        update: { value },
      });
    }
  } catch {
    _lastLoginError = 'Could not save the session cookie to MariaDB';
    console.warn(`⚠️  [TLL-Session] ${_lastLoginError}`);
    return false;
  }
  if (trimmed !== getCookies()) _consecutive401Count = 0;
  _sessionCookies = trimmed;
  _lastLoginError = null;
  _lastDbSyncAt = Date.now();

  // 2. Cache in Redis (if available)
  try {
    const redis = getRedisClient();
    await redis.set('tll:session:cookies', trimmed, 'EX', 86400 * 2);
  } catch {}

  // 3. Non-blocking local disk backup for offline debugging
  try {
    fs.writeFileSync(COOKIES_FILE, JSON.stringify({ cookies: trimmed, expiry: expiryMs, updatedAt: new Date().toISOString() }, null, 2), 'utf8');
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
      const row = await prisma.siteSettings.findUnique({ where: { key: 'TENNIS_SESSION_COOKIES' } });
      const cookie = row?.value?.cookie ? normalizeSessionCookie(row.value.cookie) : '';
      return { ok: true, row, cookie };
    } catch (err) {
      if (attempt < retries) {
        await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)));
      } else {
        console.warn('⚠️  [TLL-Session] failed to query DB for cookie:', err.message);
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
  const { ok, cookie } = await readSessionRowFromDb({ retries: 0 });
  // An unreadable row is not evidence that the shared session needs replacing.
  if (!ok && requireRead) throw new Error('Session lookup failed');
  if (!ok) return false;
  _lastDbSyncAt = Date.now();
  if (!cookie) return false;
  const msLeft = getCookieExpiryMs(cookie);
  if (msLeft === 0) return false;

  const current = getCookies();
  if (current !== previous) return isConnected() && current !== excluded;
  if (cookie === excluded) return false;
  if (cookie !== current) {
    _sessionCookies = cookie;
    _consecutive401Count = 0;
    _lastLoginError = null;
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

async function loadSavedSession() {
  _lastDbSyncAt = Date.now();
  const { ok: dbOk, cookie } = await readSessionRowFromDb({ retries: 2 });

  if (dbOk && cookie !== getCookies()) {
    _sessionCookies = cookie;
    _consecutive401Count = 0;
  }
  return isConnected();
}

async function prepareRequest() {
  // Keep picking up replacements from other workers even during a login cooldown.
  await syncFromDbIfStale(isConnected() ? 60000 : 10000);
  if (isConnected()) return true;
  const cookie = getCookies();
  const reason = !cookie ? 'missing_session' : getCookieExpiryMs(cookie) === 0 ? 'expired_session' : 'rejected_session';
  return autoLogin({ reason, failedCookie: cookie });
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
  if (_loginPromise) return _loginPromise;
  const failed = normalizeSessionCookie(failedCookie);
  const current = getCookies();
  if (failed && current && current !== failed && isConnected()) return true;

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

      console.log(`🔑 [TLL-Session] requesting upstream login (${reason})`);
      const baseUrl = (process.env.TENNIS_BASE_URL || 'https://tennisliveload.com').replace(/\/$/, '');
      const res = await axios.post(`${baseUrl}/api/auth/login`, { email, password }, {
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
      });

      if (res.status === 429) {
        const retryAfter = res.headers?.['retry-after'];
        // Apply the local stop immediately, even if the shared status write is interrupted.
        _recovery = {
          ...state,
          retryAt: Math.max(state.retryAt, getRateLimitRetryAt(retryAfter)),
          rateLimited: true,
        };
        _lastLoginError = 'Upstream login rate limit (HTTP 429)';
        _recovery = await recoveryStore.saveRateLimit(revision, state, retryAfter);
        console.warn(`⚠️  [TLL-Session] upstream login rate limited. Retry after ${new Date(_recovery.retryAt).toISOString()}`);
        return false;
      }
      if (res.status === 200) {
        const cookie = readSetCookie(res.headers?.['set-cookie']);
        if (cookie && cookie !== failed && getCookieExpiryMs(cookie) !== 0) {
          return await saveSession(cookie);
        }
        _lastLoginError = 'Login response did not include a valid session cookie';
        console.warn(`⚠️  [TLL-Session] ${_lastLoginError}`);
        return false;
      }

      _lastLoginError = `Upstream login HTTP ${res.status}`;
      console.warn(`❌ [TLL-Session] ${_lastLoginError}`);
      return false;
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
  return list.map(raw => String(raw || '').split(';')[0].trim())
    .find(part => /^cricket_live_load_session=.+/i.test(part));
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

function getStatus() {
  const cookie = getCookies();
  const msLeft = getCookieExpiryMs(cookie);
  const expiryTimestamp = getCookieExpiryTimestamp(cookie);
  const connected = isConnected();
  const hoursLeft = msLeft > 0 ? (msLeft / 3600000).toFixed(1) : msLeft === 0 ? '0' : 'Unknown';
  const sessionState = !cookie ? 'missing' : msLeft === 0 ? 'expired' : connected ? 'active' : 'rejected';
  const retryAt = _recovery?.retryAt > Date.now() ? _recovery.retryAt : null;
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
    lastLoginError: retryAt && _recovery?.rateLimited ? 'Upstream login rate limit (HTTP 429)' : _lastLoginError,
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
  getStatus,
};

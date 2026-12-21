const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

function stub(relPath, exports) {
  const id = require.resolve(relPath);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

test('scraper-tennisliveload/session getCookieExpiryMs calculates ms left accurately', () => {
  stub('../db/prisma', { siteSettings: {} });
  stub('../shared/redis', {
    getRedisClient: () => ({ set: async () => 'OK' }),
    acquireLock: async () => true,
    refreshLock: async () => true,
    releaseLock: async () => true,
  });
  const session = require('../services/scraper-tennisliveload/session');
  const futureExpiry = Date.now() + 10000000;
  const mockCookie = `cricket_live_load_session=Fe26.2*1*hash*iv*cipher*${futureExpiry}*sig~2`;
  const msLeft = session.getCookieExpiryMs(mockCookie);
  assert.ok(msLeft > 9900000 && msLeft <= 10000000, `Expected ~10000000 ms left, got ${msLeft}`);

  const expiredCookie = `cricket_live_load_session=Fe26.2*1*hash*iv*cipher*1600000000000*sig~2`;
  assert.equal(session.getCookieExpiryMs(expiredCookie), 0, 'Past cookie must return 0 msLeft');
});

test('scraper-tennisliveload/session syncs newer DB cookie before hitting auto-login on 401', async (t) => {
  const tmpFile = path.join(os.tmpdir(), `tll-cookie-${Date.now()}-1.json`);
  const prevEnv = process.env.TLL_COOKIES_FILE;
  process.env.TLL_COOKIES_FILE = tmpFile;
  t.after(() => {
    if (prevEnv === undefined) delete process.env.TLL_COOKIES_FILE;
    else process.env.TLL_COOKIES_FILE = prevEnv;
    try { fs.unlinkSync(tmpFile); } catch {}
  });

  const futureExpiry = Date.now() + 10_000_000;
  const oldCookie = `cricket_live_load_session=Fe26.2*1*old*iv*cipher*${futureExpiry}*sig`;
  const freshCookie = `cricket_live_load_session=Fe26.2*1*fresh*iv*cipher*${futureExpiry + 5000}*sig`;

  let dbCookie = oldCookie;
  let loginPostCount = 0;

  delete require.cache[require.resolve('../services/scraper-tennisliveload/session')];
  delete require.cache[require.resolve('../services/scraper-tennisliveload/adapter')];

  stub('../db/prisma', {
    siteSettings: {
      findUnique: async () => ({ value: { cookie: dbCookie, expiry: futureExpiry + 5000 } }),
      upsert: async () => ({}),
    },
  });
  stub('../shared/redis', {
    getRedisClient: () => ({ set: async () => 'OK' }),
    acquireLock: async () => true,
    refreshLock: async () => true,
    releaseLock: async () => true,
  });

  const session = require('../services/scraper-tennisliveload/session');
  const TennisLiveLoadAdapter = require('../services/scraper-tennisliveload/adapter');

  await session.loadSavedSession();
  assert.equal(session.getCookies(), oldCookie);
  assert.equal(session.getStatus().isConnected, true);

  // Another worker/admin saved a fresher cookie to MariaDB, invalidating oldCookie on TLL.
  dbCookie = freshCookie;

  const adapter = new TennisLiveLoadAdapter();
  const seenCookies = [];
  adapter.axiosInstance = {
    get: async (_url, cfg) => {
      const sent = cfg?.headers?.Cookie;
      seenCookies.push(sent);
      if (sent === oldCookie) {
        const err = new Error('HTTP 401');
        err.response = { status: 401, data: { error: 'Session expired or invalidated.' } };
        throw err;
      }
      return { status: 200, headers: {}, data: [] };
    },
    post: async () => {
      loginPostCount++;
      throw new Error('Should not hit /api/auth/login when DB already has fresh cookie');
    },
  };

  const result = await adapter._request('/api/cricket/matches');
  assert.deepEqual(result, []);
  assert.equal(loginPostCount, 0, 'Must sync fresh cookie from MariaDB without firing duplicate auto-login');
  assert.deepEqual(seenCookies, [oldCookie, freshCookie]);
  assert.equal(session.getStatus().isConnected, true);
});

test('scraper-tennisliveload/session marks status disconnected on upstream 401 until saveSession resets it', async (t) => {
  const tmpFile = path.join(os.tmpdir(), `tll-cookie-${Date.now()}-2.json`);
  const prevEnv = process.env.TLL_COOKIES_FILE;
  process.env.TLL_COOKIES_FILE = tmpFile;
  t.after(() => {
    if (prevEnv === undefined) delete process.env.TLL_COOKIES_FILE;
    else process.env.TLL_COOKIES_FILE = prevEnv;
    try { fs.unlinkSync(tmpFile); } catch {}
  });

  const futureExpiry = Date.now() + 10_000_000;
  const expiredUpstreamCookie = `cricket_live_load_session=Fe26.2*1*bad*iv*cipher*${futureExpiry}*sig`;
  const replacementCookie = `cricket_live_load_session=Fe26.2*1*good*iv*cipher*${futureExpiry + 10000}*sig`;

  delete require.cache[require.resolve('../services/scraper-tennisliveload/session')];
  stub('../db/prisma', {
    siteSettings: {
      findUnique: async () => ({ value: { cookie: expiredUpstreamCookie } }),
      upsert: async () => ({}),
    },
  });
  stub('../shared/redis', {
    getRedisClient: () => ({ set: async () => 'OK' }),
    acquireLock: async () => true,
    refreshLock: async () => true,
    releaseLock: async () => true,
  });

  const session = require('../services/scraper-tennisliveload/session');
  await session.loadSavedSession();
  assert.equal(session.getStatus().isConnected, true);

  session.record401Failure();
  const failedStatus = session.getStatus();
  assert.equal(failedStatus.source, 'MariaDB Database');
  assert.equal(failedStatus.isConnected, false, 'Consecutive 401s must flip isConnected false despite future expiry');
  assert.equal(failedStatus.sessionState, 'rejected');
  assert.ok(Number(failedStatus.hoursLeft) > 0, 'Reported TTL should remain visible after a 401');

  await session.saveSession(expiredUpstreamCookie);
  assert.equal(session.getStatus().sessionState, 'rejected', 'Saving the same rejected cookie does not revive it');

  await session.saveSession(replacementCookie);
  const healedStatus = session.getStatus();
  assert.equal(healedStatus.isConnected, true);
  assert.equal(healedStatus.consecutive401s, 0);
});

test('parallel recovery honors an upstream 429 across workers and accepts a replacement cookie during the wait', async (t) => {
  const expiry = Date.now() + 10_000_000;
  const oldCookie = `cricket_live_load_session=Fe26.2*1*old*iv*cipher*${expiry}*sig`;
  const freshCookie = `cricket_live_load_session=Fe26.2*1*new*iv*cipher*${expiry + 5000}*sig`;
  const cookieKey = 'TENNIS_SESSION_COOKIES';
  const rows = new Map([[cookieKey, { value: { cookie: oldCookie }, updatedAt: new Date() }]]);
  const settings = {
    async findUnique({ where: { key } }) { return rows.get(key) || null; },
    async create({ data }) {
      if (rows.has(data.key)) throw Object.assign(new Error('duplicate'), { code: 'P2002' });
      rows.set(data.key, data);
    },
    async updateMany({ where, data }) {
      const row = rows.get(where.key);
      if (row?.updatedAt.getTime() !== where.updatedAt.getTime()) return { count: 0 };
      rows.set(where.key, { ...row, ...data });
      return { count: 1 };
    },
  };
  stub('../db/prisma', { siteSettings: settings });
  const previousEmail = process.env.TENNIS_EMAIL;
  const previousPassword = process.env.TENNIS_PASSWORD;
  process.env.TENNIS_EMAIL = 'session-test@example.test';
  process.env.TENNIS_PASSWORD = 'mock-test-password';
  t.after(() => {
    if (previousEmail === undefined) delete process.env.TENNIS_EMAIL;
    else process.env.TENNIS_EMAIL = previousEmail;
    if (previousPassword === undefined) delete process.env.TENNIS_PASSWORD;
    else process.env.TENNIS_PASSWORD = previousPassword;
  });
  const freshModule = rel => {
    delete require.cache[require.resolve(rel)];
    return require(rel);
  };
  const session = freshModule('../services/scraper-tennisliveload/session');
  const Adapter = freshModule('../services/scraper-tennisliveload/adapter');
  const secondWorker = freshModule('../services/scraper-tennisliveload/session');
  const login = t.mock.method(require('axios'), 'post', async () => ({ status: 429, headers: {} }));
  await Promise.all([session.loadSavedSession(), secondWorker.loadSavedSession()]);

  const adapter = new Adapter();
  let requests = 0;
  adapter.axiosInstance = { async get(_url, { headers }) {
    requests++;
    if (headers.Cookie === freshCookie) return { data: [] };
    throw Object.assign(new Error('rejected'), { response: { status: 401 } });
  } };
  secondWorker.record401Failure(oldCookie);
  await Promise.all([
    adapter._request('/api/toss/matches'),
    adapter._request('/api/cricket/matches'),
    secondWorker.autoLogin({ failedCookie: oldCookie }),
  ]);
  assert.equal(login.mock.callCount(), 1, 'Only one worker can claim the upstream login');
  const requestsBeforeRetry = requests;
  await adapter._request('/api/tennis/matches');
  assert.equal(requests, requestsBeforeRetry, 'Do not send the rejected cookie again during cooldown');

  const restarted = freshModule('../services/scraper-tennisliveload/session');
  await restarted.loadSavedSession();
  restarted.record401Failure(oldCookie);
  assert.equal(await restarted.autoLogin({ failedCookie: oldCookie }), false);
  assert.equal(restarted.getStatus().loginRateLimited, true);
  assert.ok(restarted.getStatus().loginRetryAt - Date.now() > 23 * 3600000);
  assert.equal(login.mock.callCount(), 1, 'The stored 429 cooldown survives a restart');

  rows.set(cookieKey, { value: { cookie: freshCookie }, updatedAt: new Date() });
  const lateCookie = `cricket_live_load_session=Fe26.2*1*late*iv*cipher*${expiry + 10000}*sig`;
  await session.saveRefreshedCookies(`${lateCookie}; Path=/`, oldCookie);
  assert.equal(rows.get(cookieKey).value.cookie, freshCookie, 'A worker must not overwrite a replacement it has not synced yet');
  assert.equal(await session.syncSessionFromDb({ excludeCookie: oldCookie }), true);
  await session.saveRefreshedCookies(`${oldCookie}; Path=/`, oldCookie);
  assert.equal(session.getCookies(), freshCookie, 'An old in-flight response must not replace the new DB cookie');
  assert.deepEqual(await adapter._request('/api/session/matches'), []);
  assert.equal(login.mock.callCount(), 1);
});

test('upstream Retry-After seconds and dates are honored', () => {
  const { getRateLimitRetryAt } = require('../services/scraper-tennisliveload/loginRecovery');
  const now = Date.parse('2026-12-06T08:00:00Z');
  assert.equal(getRateLimitRetryAt('120', now), now + 120000);
  assert.equal(getRateLimitRetryAt('Sun, 06 Dec 2026 10:00:00 GMT', now), now + 7200000);
});

test('expired session waits for a replacement in MariaDB without login', async t => {
  let cookie = 'cricket_live_load_session=Fe26.2*1*hash*iv*cipher*1600000000000*sig';
  stub('../db/prisma', { siteSettings: { findUnique: async () => ({ value: { cookie } }) } });
  const post = t.mock.method(require('axios'), 'post', async () => { throw Error('unexpected login'); });
  const id = require.resolve('../services/scraper-tennisliveload/session');
  delete require.cache[id];
  const session = require(id);
  assert.equal(await session.loadSavedSession(), false);
  assert.equal(session.getStatus().sessionState, 'expired');
  assert.equal(await session.prepareRequest(), false);
  cookie = 'cricket_live_load_session=Fe26.2*1*hash*iv*cipher*' + (Date.now() + 60000) + '*sig';
  await session.syncFromDbIfStale(0);
  assert.equal(await session.prepareRequest(), true);
  assert.equal(post.mock.callCount(), 0);
});

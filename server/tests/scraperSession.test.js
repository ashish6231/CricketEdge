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
    getCacheRedisClient: () => ({ set: async () => 'OK' }),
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
    getCacheRedisClient: () => ({ set: async () => 'OK' }),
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
    getCacheRedisClient: () => ({ set: async () => 'OK' }),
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

const cookieKey = 'TENNIS_SESSION_COOKIES';
const makeCookie = (id, expiry = Date.now() + 10_000_000) =>
  `cricket_live_load_session=Fe26.2*1*${id}*iv*cipher*${expiry}*sig`;
const loginResponse = cookie => ({ status: 200, headers: { 'set-cookie': [`${cookie}; Path=/; HttpOnly`] } });

function freshModule(rel) {
  delete require.cache[require.resolve(rel)];
  return require(rel);
}

function recoveryFixture(t, oldCookie) {
  const rows = new Map();
  if (oldCookie) rows.set(cookieKey, { value: { cookie: oldCookie, expiry: Number(oldCookie.split('*')[5]) }, updatedAt: new Date() });
  const settings = {
    async findUnique({ where: { key } }) { return rows.get(key) || null; },
    async upsert({ where: { key }, create, update }) {
      const row = rows.has(key) ? { ...rows.get(key), ...update } : create;
      rows.set(key, { ...row, updatedAt: new Date() });
    },
    async create({ data }) {
      if (rows.has(data.key)) throw Object.assign(new Error('duplicate'), { code: 'P2002' });
      rows.set(data.key, data);
    },
    async updateMany({ where, data }) {
      const row = rows.get(where.key);
      if (row?.updatedAt.getTime() !== where.updatedAt.getTime()) return { count: 0 };
      if (where.value?.path === '$.cookie' && row.value.cookie !== where.value.equals) return { count: 0 };
      rows.set(where.key, { ...row, ...data });
      return { count: 1 };
    },
  };
  stub('../db/prisma', { siteSettings: settings });
  stub('../shared/redis', { getCacheRedisClient: () => ({ set: async () => 'OK' }) });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tll-recovery-'));
  const env = {
    TENNIS_EMAIL: 'session-test@example.test',
    TENNIS_PASSWORD: 'mock-test-password',
    TENNIS_BASE_URL: 'https://feed.example.test/',
    TLL_COOKIES_FILE: path.join(dir, 'cookies.json'),
  };
  const before = { ...process.env };
  Object.assign(process.env, env);
  t.after(() => {
    for (const key of Object.keys(env)) {
      if (before[key] === undefined) delete process.env[key];
      else process.env[key] = before[key];
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const session = freshModule('../services/scraper-tennisliveload/session');
  const Adapter = freshModule('../services/scraper-tennisliveload/adapter');
  return { session, adapter: new Adapter(), rows };
}

test('a DB outage can reuse a valid private session but never an expired or explicitly cleared one', async t => {
  const cookie = makeCookie('existing')
  const { session, rows } = recoveryFixture(t, cookie)
  assert.equal(await session.loadSavedSession(), true)
  const settings = require('../db/prisma').siteSettings
  const down = t.mock.method(settings, 'findUnique', async () => { throw Error('unavailable') })
  const restart = () => freshModule('../services/scraper-tennisliveload/session')
  assert.equal(await restart().loadSavedSession(), true)
  const file = process.env.TLL_COOKIES_FILE
  assert.equal(fs.statSync(file).mode & 0o077, 0)
  fs.writeFileSync(file, JSON.stringify({ cookies: makeCookie('expired', Date.now()-1000) }))
  assert.equal(await restart().loadSavedSession(), false)
  down.mock.restore()
  fs.writeFileSync(file, JSON.stringify({ cookies: cookie }))
  rows.delete(cookieKey)
  assert.equal(await restart().loadSavedSession(), false)
  assert.equal(JSON.parse(fs.readFileSync(file)).cookies, '')
})

test('an expired cookie is replaced once before parallel feed requests start', async t => {
  const { session, adapter, rows } = recoveryFixture(t, makeCookie('old', Date.now() + 30000));
  const fresh = makeCookie('fresh');
  const login = t.mock.method(require('axios'), 'post', async () => loginResponse(fresh));
  const sent = [];
  adapter.axiosInstance = { async get(url, { headers }) {
    sent.push(headers.Cookie);
    return { data: [] };
  } };
  assert.equal(await session.loadSavedSession(), true);
  assert.equal(login.mock.callCount(), 0);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 31000);
  assert.equal(session.getStatus().sessionState, 'expired');
  const results = await Promise.all([adapter.getMatches(), adapter.getTossMatches(), adapter.getTennisMatches(), adapter.getSessionMatches()]);
  assert.deepEqual(results, [[], [], [], []]);
  assert.equal(login.mock.callCount(), 1);
  const [url, body] = login.mock.calls[0].arguments;
  assert.equal(url, 'https://feed.example.test/api/auth/login');
  assert.deepEqual(body, { email: process.env.TENNIS_EMAIL, password: process.env.TENNIS_PASSWORD });
  assert.deepEqual(sent, [fresh, fresh, fresh, fresh]);
  assert.equal(rows.get(cookieKey).value.cookie, fresh);
  assert.equal(session.getStatus().sessionState, 'active');
  assert.equal(session.getStatus().providerHost, 'feed.example.test');
});

test('idle worker wakes at expiry and retries a failed save with no viewers or extra login', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  const old = makeCookie('original', Date.now() + 15000);
  const fresh = makeCookie('replacement');
  const { session, rows } = recoveryFixture(t, old);
  t.mock.method(session, 'acquireSingletonLock', async () => true);
  t.mock.method(session, 'isSingletonLeader', () => true);
  const login = t.mock.method(require('axios'), 'post', async () => loginResponse(fresh));
  const sent = [];
  t.mock.method(require('axios'), 'create', () => ({
    async get(url, { headers }) { sent.push(headers.Cookie); return { data: [] }; },
  }));
  const settings = require('../db/prisma').siteSettings;
  t.mock.method(settings, 'updateMany').mock.mockImplementationOnce(async () => { throw Error('busy'); });
  stub('../services/feedHealth', { recordResult() {}, async persist() {} });
  stub('../services/socketService', { getConnectedClientsCount: () => 0 });
  stub('../services/normalizer/queue', { getIngestQueue: () => ({ async add() {} }) });
  const worker = freshModule('../services/scraper-tennisliveload');
  t.after(worker.stop);
  const advance = async ms => {
    t.mock.timers.tick(ms);
    await new Promise(resolve => setImmediate(resolve));
  };
  await worker.start();
  await advance(0);
  await advance(14999);
  assert.deepEqual(sent, [old, old, old, old]);
  assert.equal(login.mock.callCount(), 0);
  await advance(1);
  assert.equal(login.mock.callCount(), 1);
  assert.equal(rows.get(cookieKey).value.cookie, old);
  await advance(5000);
  assert.equal(login.mock.callCount(), 1);
  assert.equal(rows.get(cookieKey).value.cookie, fresh);
  assert.deepEqual(sent.slice(4), [fresh, fresh, fresh, fresh]);
});

test('recovery waits through a failed cookie lookup and reuses another worker’s valid session', async t => {
  const { session, rows } = recoveryFixture(t, makeCookie('expired', 1600000000000));
  const login = t.mock.method(require('axios'), 'post', async () => loginResponse(makeCookie('unexpected')));
  await session.loadSavedSession();
  const lookup = t.mock.method(require('../db/prisma').siteSettings, 'findUnique');
  lookup.mock.mockImplementationOnce(async () => { throw new Error('database busy'); });
  assert.equal(await session.prepareRequest(), false);
  const replacement = makeCookie('replacement');
  rows.set(cookieKey, { value: { cookie: replacement } });
  assert.equal(await session.prepareRequest(), true);
  assert.equal(session.getCookies(), replacement);
  assert.equal(login.mock.callCount(), 0);
});

test('provider 401s share one login and retry each rejected request once', async t => {
  const old = makeCookie('rejected');
  const fresh = makeCookie('fresh');
  const { session, adapter } = recoveryFixture(t, old);
  const login = t.mock.method(require('axios'), 'post', async () => loginResponse(fresh));
  const refresh = t.mock.method(session, 'syncSessionFromDb');
  await session.loadSavedSession();
  const sent = [];
  adapter.axiosInstance = { async get(url, { headers, params }) {
    sent.push([params.matchId, headers.Cookie]);
    if (headers.Cookie === old) throw Object.assign(new Error('rejected'), { response: { status: 401 } });
    return { data: { id: params.matchId } };
  } };
  assert.deepEqual(await Promise.all([adapter.getSnapshot('a'), adapter.getSnapshot('b')]), [{ id: 'a' }, { id: 'b' }]);
  assert.equal(refresh.mock.callCount(), 1);
  assert.equal(login.mock.callCount(), 1);
  assert.deepEqual(sent, [['a', old], ['b', old], ['a', fresh], ['b', fresh]]);
  assert.equal(session.getStatus().consecutive401s, 0);
});

test('a login response containing the rejected cookie does not revive the session', async t => {
  const rejected = makeCookie('invalid');
  const { session } = recoveryFixture(t, rejected);
  t.mock.method(require('axios'), 'post', async () => loginResponse(rejected));
  await session.loadSavedSession();
  session.record401Failure(rejected);
  assert.equal(await session.prepareRequest(), false);
  assert.equal(session.getStatus().sessionState, 'rejected');
});

test('a second HTTP 401 stops the retry and further polls respect the cooldown', async t => {
  const { session, adapter } = recoveryFixture(t, makeCookie('old'));
  const login = t.mock.method(require('axios'), 'post', async () => loginResponse(makeCookie('new')));
  await session.loadSavedSession();
  let requests = 0;
  adapter.axiosInstance = { async get() {
    requests++;
    throw Object.assign(new Error('rejected'), { response: { status: 401 } });
  } };
  assert.equal((await adapter.getMatches()).upstreamStatus, 401);
  assert.equal((await adapter.getMatches()).upstreamStatus, 401);
  assert.equal(login.mock.callCount(), 1);
  assert.equal(requests, 2);
  assert.equal(session.getStatus().sessionState, 'rejected');
});

test('a missing session recovers automatically after the login Retry-After window', async t => {
  const { session } = recoveryFixture(t);
  const fresh = makeCookie('fresh');
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const login = t.mock.method(require('axios'), 'post', async () => loginResponse(fresh));
  login.mock.mockImplementationOnce(async () => ({ status: 429, headers: { 'retry-after': '120' } }));
  await session.loadSavedSession();
  assert.equal(await session.prepareRequest(), false);
  now += 119000;
  assert.equal(await session.prepareRequest(), false);
  assert.equal(login.mock.callCount(), 1);
  now += 1000;
  assert.equal(await session.prepareRequest(), true);
  assert.equal(login.mock.callCount(), 2);
  assert.equal(session.getCookies(), fresh);
});

test('parallel recovery honors an upstream 429 across workers and accepts a replacement cookie during the wait', async (t) => {
  const expiry = Date.now() + 10_000_000;
  const oldCookie = makeCookie('old', expiry);
  const freshCookie = makeCookie('new', expiry + 5000);
  const { session, adapter, rows } = recoveryFixture(t, oldCookie);
  const secondWorker = freshModule('../services/scraper-tennisliveload/session');
  const login = t.mock.method(require('axios'), 'post', async () => ({ status: 429, headers: {} }));
  await Promise.all([session.loadSavedSession(), secondWorker.loadSavedSession()]);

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

test('a provider reset time on HTTP 429 wakes recovery without an extra day of waiting', async t => {
  const { session } = recoveryFixture(t, makeCookie('expired', Date.now() - 1000));
  const { getLoginRetryAfter } = require('../services/scraper-tennisliveload/loginRecovery');
  let now = Math.floor(Date.now() / 1000) * 1000;
  t.mock.method(Date, 'now', () => now);
  assert.equal(getLoginRetryAfter({ 'ratelimit-reset': '240' }), 240);
  assert.equal(getLoginRetryAfter({ 'retry-after': '300', 'ratelimit-reset': '240' }), '300');
  const resetAt = now + 90000;
  const login = t.mock.method(require('axios'), 'post', async () => loginResponse(makeCookie('new')));
  login.mock.mockImplementationOnce(async () => ({
    status: 429, headers: { 'x-ratelimit-reset': String(resetAt / 1000) },
  }));
  await session.loadSavedSession();
  assert.equal(await session.prepareRequest(), false);
  assert.equal(session.getNextSessionCheckAt(), resetAt);
  now = resetAt - 1;
  assert.equal(await session.prepareRequest(), false);
  now++;
  assert.equal(await session.prepareRequest(), true);
  assert.equal(login.mock.callCount(), 2);
});

test('without credentials an expired session waits for a replacement in MariaDB', async t => {
  const { session, rows } = recoveryFixture(t, makeCookie('expired', 1600000000000));
  delete process.env.TENNIS_PASSWORD;
  const post = t.mock.method(require('axios'), 'post', async () => { throw Error('unexpected login'); });
  assert.equal(await session.loadSavedSession(), false);
  assert.equal(session.getStatus().sessionState, 'expired');
  assert.equal(await session.prepareRequest(), false);
  assert.equal(session.getStatus().hasCredentials, false);
  rows.set(cookieKey, { value: { cookie: makeCookie('manual') } });
  await session.syncFromDbIfStale(0);
  assert.equal(await session.prepareRequest(), true);
  assert.equal(post.mock.callCount(), 0);
});

test('a delayed login cannot replace a manual cookie saved by another worker', async t => {
  const { session, rows } = recoveryFixture(t, makeCookie('expired', Date.now() - 1));
  const manual = makeCookie('manual');
  const login = t.mock.method(require('axios'), 'post', async () => {
    rows.set(cookieKey, { value: { cookie: manual }, updatedAt: new Date(Date.now() + 1000) });
    return loginResponse(makeCookie('late'));
  });
  await session.loadSavedSession();
  assert.equal(await session.prepareRequest(), true);
  assert.equal(rows.get(cookieKey).value.cookie, manual);
  assert.equal(session.getCookies(), manual);
  assert.equal(login.mock.callCount(), 1);
});

test('a direct DB paste with unchanged updatedAt wins over a delayed login', async t => {
  const { session, rows } = recoveryFixture(t, makeCookie('expired', Date.now() - 1));
  const manual = makeCookie('manual');
  t.mock.method(require('axios'), 'post', async () => {
    const row = rows.get(cookieKey);
    rows.set(cookieKey, { ...row, value: { ...row.value, cookie: manual } });
    return loginResponse(makeCookie('late'));
  });
  await session.loadSavedSession();
  assert.equal(await session.prepareRequest(), true);
  assert.equal(rows.get(cookieKey).value.cookie, manual);
  assert.equal(rows.get(cookieKey).value.expiry, session.getCookieExpiryTimestamp(manual));
  assert.equal(session.getCookies(), manual);
});

test('a replacement saved while claiming the retry window avoids the login request entirely', async t => {
  const { session, rows } = recoveryFixture(t);
  const manual = makeCookie('manual');
  const login = t.mock.method(require('axios'), 'post', async () => { throw Error('unexpected login'); });
  const settings = require('../db/prisma').siteSettings;
  const create = settings.create;
  t.mock.method(settings, 'create', async args => {
    await create(args);
    rows.set(cookieKey, { value: { cookie: manual }, updatedAt: new Date() });
  });
  assert.equal(await session.prepareRequest(), true);
  assert.equal(session.getCookies(), manual);
  assert.equal(login.mock.callCount(), 0);
});

test('an idle worker never falls back to a stale file or environment cookie during recovery', async t => {
  const previous = process.env.TENNIS_SESSION_COOKIES;
  process.env.TENNIS_SESSION_COOKIES = makeCookie('old-env');
  t.after(() => {
    if (previous === undefined) delete process.env.TENNIS_SESSION_COOKIES;
    else process.env.TENNIS_SESSION_COOKIES = previous;
  });
  const { session, rows } = recoveryFixture(t, makeCookie('rejected'));
  await session.loadSavedSession();
  session.record401Failure();
  const sent = [];
  const feed = require('../services/cachedMarketFeed').createCachedMarketFeed({
    getCookie: () => session.isConnected() ? session.getCookies() : '',
    http: { async get(url, { headers }) { sent.push(headers.Cookie); return { data: [] }; } },
  });
  assert.ok((await feed.getCricketMatches()).error);
  assert.deepEqual(sent, []);
  const fresh = makeCookie('manual');
  rows.set(cookieKey, { value: { cookie: fresh }, updatedAt: new Date() });
  await session.syncFromDbIfStale(0);
  await feed.getCricketMatches();
  assert.deepEqual(sent, [fresh]);
});

test('a successful 204 login can set a fresh cookie after clearing an older one', async t => {
  const { session, rows } = recoveryFixture(t);
  const fresh = makeCookie('rotated');
  t.mock.method(require('axios'), 'post', async () => ({
    status: 204, headers: { 'set-cookie': [
      'cricket_live_load_session=; Max-Age=0', 'other=value; Path=/', fresh + '; Path=/; HttpOnly',
    ] },
  }));
  assert.equal(await session.prepareRequest(), true);
  assert.equal(session.getCookies(), fresh);
  assert.equal(rows.get(cookieKey).value.expiry, session.getCookieExpiryTimestamp(fresh));
  assert.equal(rows.get(cookieKey).isPublic, false);
});

test('a temporary write failure retries the issued cookie without spending another login', async t => {
  const expired = makeCookie('expired', Date.now() - 1000);
  const { session, rows } = recoveryFixture(t, expired);
  const fresh = makeCookie('issued');
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const login = t.mock.method(require('axios'), 'post', async () => loginResponse(fresh));
  const settings = require('../db/prisma').siteSettings;
  const update = settings.updateMany;
  let offline = true;
  t.mock.method(settings, 'updateMany', async args => {
    if (offline && args.where.key === cookieKey) throw Error('DB temporarily unavailable');
    return update(args);
  });
  await session.loadSavedSession();
  assert.equal(await session.prepareRequest(), false);
  assert.equal(session.isConnected(), false);
  assert.equal(rows.get(cookieKey).value.cookie, expired);
  assert.equal(JSON.stringify(session.getStatus()).includes(fresh), false);
  offline = false;
  now += 10000;
  assert.deepEqual(await Promise.all([session.prepareRequest(), session.prepareRequest()]), [true, true]);
  assert.equal(login.mock.callCount(), 1);
  assert.equal(rows.get(cookieKey).value.cookie, fresh);
  assert.equal(rows.get(cookieKey).value.expiry, session.getCookieExpiryTimestamp(fresh));
  assert.equal(JSON.parse(fs.readFileSync(process.env.TLL_COOKIES_FILE)).cookies, fresh);
  const restarted = freshModule('../services/scraper-tennisliveload/session');
  assert.equal(await restarted.loadSavedSession(), true);
  assert.equal(restarted.getCookies(), fresh);
});

test('login and feed use the same configured scraper proxy', async t => {
  const original = process.env.SCRAPER_PROXY;
  process.env.SCRAPER_PROXY = 'http://proxy.example.test:4321';
  freshModule('../services/scraper-tennisliveload/transport');
  t.after(() => {
    if (original === undefined) delete process.env.SCRAPER_PROXY;
    else process.env.SCRAPER_PROXY = original;
    delete require.cache[require.resolve('../services/scraper-tennisliveload/transport')];
  });
  const { session, adapter } = recoveryFixture(t);
  const login = t.mock.method(require('axios'), 'post', async () => loginResponse(makeCookie('proxy')));
  assert.equal(await session.prepareRequest(), true);
  const options = login.mock.calls[0].arguments[2];
  assert.ok(options.httpsAgent);
  assert.equal(options.httpsAgent, adapter.axiosInstance.defaults.httpsAgent);
  assert.equal(options.proxy, false);
});

test('a login redirect can carry a session cookie without forwarding credentials', async t => {
  const { session, rows } = recoveryFixture(t);
  const fresh = makeCookie('redirect');
  const post = t.mock.method(require('axios'), 'post', async () => ({
    status: 303, headers: { location: '/cricket',
      'set-cookie': 'other=a; Expires=Thu, 01 Jan 1970 00:00:00 GMT, ' + fresh + '; HttpOnly' },
  }));
  assert.equal(await session.prepareRequest(), true);
  assert.equal(post.mock.calls[0].arguments[2].maxRedirects, 0);
  assert.equal(rows.get(cookieKey).value.cookie, fresh);
});

test('a cookie deletion is never persisted as a successful login', async t => {
  const { session, rows } = recoveryFixture(t);
  t.mock.method(require('axios'), 'post', async () => ({
    status: 200, headers: { 'set-cookie': ['cricket_live_load_session=deleted; Path=/; Max-Age=0'] },
  }));
  assert.equal(await session.prepareRequest(), false);
  assert.equal(rows.has(cookieKey), false);
});

test('startup reconciles stale expiry metadata for the current DB cookie without signing in', async t => {
  const fresh = makeCookie('imported');
  const { session, rows } = recoveryFixture(t, fresh);
  const row = rows.get(cookieKey);
  row.value.expiry = Date.now() - 1000;
  const login = t.mock.method(require('axios'), 'post', async () => { throw Error('unexpected'); });
  assert.equal(await session.loadSavedSession(), true);
  assert.equal(rows.get(cookieKey).value.expiry, session.getCookieExpiryTimestamp(fresh));
  assert.equal(rows.get(cookieKey).value.cookie, fresh);
  assert.equal(login.mock.callCount(), 0);
});

test('another worker can report a login timeout without revealing raw errors or retrying', async t => {
  const { session, rows } = recoveryFixture(t);
  const login = t.mock.method(require('axios'), 'post', async () => {
    throw Object.assign(new Error('private-response'), { code: 'ECONNABORTED' });
  });
  assert.equal(await session.prepareRequest(), false);
  const second = freshModule('../services/scraper-tennisliveload/session');
  await second.syncLoginRecoveryStatus();
  assert.match(second.getStatus().lastLoginError, /timed out/i);
  assert.doesNotMatch(JSON.stringify(rows.get('TENNIS_LOGIN_RECOVERY')), /private-response/);
  assert.equal(await second.prepareRequest(), false);
  rows.set(cookieKey, { value: { cookie: makeCookie('manual') }, updatedAt: new Date() });
  await second.syncFromDbIfStale(0);
  assert.equal(await second.prepareRequest(), true);
  assert.equal(second.getStatus().lastLoginError, null);
  assert.equal(login.mock.callCount(), 1);
});

test('503 Retry-After also defers automatic login across workers', async t => {
  const { session } = recoveryFixture(t);
  const epoch = Date.now();
  let now = epoch;
  t.mock.method(Date, 'now', () => now);
  const login = t.mock.method(require('axios'), 'post', async () => loginResponse(makeCookie('fresh')));
  login.mock.mockImplementationOnce(async () => ({ status: 503, headers: { 'retry-after': '180' } }));
  assert.equal(await session.prepareRequest(), false);
  const second = freshModule('../services/scraper-tennisliveload/session');
  now += 91000;
  assert.equal(await second.prepareRequest(), false);
  assert.equal(second.getStatus().loginRetryAt, epoch + 180000);
  assert.equal(login.mock.callCount(), 1);
  now = epoch + 180000;
  assert.equal(await second.prepareRequest(), true);
  assert.equal(login.mock.callCount(), 2);
});

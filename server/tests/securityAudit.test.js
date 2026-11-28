const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

function stub(path, exports) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

function response() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; },
  };
}

test('resolveBearerUser enforces exact activeToken, rejects null/prefix tokens, and signs 30d HS256 JWTs', async () => {
  process.env.JWT_SECRET = 'test-secret-key-for-security-audit';
  let dbUser = null;
  stub('../db/prisma', {
    user: {
      findUnique: async () => dbUser,
      update: async () => dbUser,
    },
  });
  stub('../lib/subscriptionAccess', { hasProAccess: () => false, hasFeatureAccess: () => false });
  stub('../lib/siteSettings', { getSiteModeSync: () => 'paid' });
  delete require.cache[require.resolve('../middleware/auth')];
  const { generateToken, resolveBearerUser, clearAuthCache } = require('../middleware/auth');

  const user = { id: 42, email: 'user@gmail.com', role: 'user', subPlanSlug: 'pro' };
  const token = generateToken(user);
  const decoded = jwt.decode(token, { complete: true });
  assert.equal(decoded.header.alg, 'HS256');
  const ttlDays = (decoded.payload.exp - decoded.payload.iat) / 86400;
  assert.ok(ttlDays > 29 && ttlDays <= 31, `Expected ~30d JWT TTL, got ${ttlDays}`);

  // Exact activeToken succeeds
  clearAuthCache();
  dbUser = { id: 42, email: 'user@gmail.com', role: 'user', status: 'active', activeToken: token, subPlanSlug: 'pro', subStatus: 'active', subExpiresAt: null };
  const valid = await resolveBearerUser(token);
  assert.equal(valid.user.userId, 42);

  // Prefix of activeToken must be rejected (no startsWith bypass)
  clearAuthCache();
  dbUser = { ...dbUser, activeToken: token.slice(0, 20) };
  const prefixAttempt = await resolveBearerUser(token);
  assert.equal(prefixAttempt.errorStatus, 401);
  assert.equal(prefixAttempt.errorBody.code, 'SESSION_REPLACED');

  // Revoked session (activeToken: null after logout/ban/password reset) must be rejected
  clearAuthCache();
  dbUser = { ...dbUser, activeToken: null };
  const revokedAttempt = await resolveBearerUser(token);
  assert.equal(revokedAttempt.errorStatus, 401);
  assert.equal(revokedAttempt.errorBody.code, 'SESSION_REPLACED');
});

test('POST /telegram/initiate binds session strictly to authenticated req.user and ignores req.body.userId', () => {
  let capturedUserId = 'unset';
  stub('../services/telegramService', {
    GATE_ENABLED: true,
    CHAT_ID: '@cricedge_online',
    BOT_USERNAME: 'bot',
    createSession: (uid) => { capturedUserId = uid; return { token: 'v_abc' }; },
  });
  stub('../middleware/auth', { optionalAuth: (_req, _res, next) => next() });
  delete require.cache[require.resolve('../routes/telegram')];
  const telegramRouter = require('../routes/telegram');
  const initiateHandler = telegramRouter.stack.find(l => l.route?.path === '/initiate' && l.route.methods.post).route.stack.at(-1).handle;

  // Unauthenticated caller spoofing userId in body -> must bind null
  const resAnon = response();
  initiateHandler({ user: null, body: { userId: 999 } }, resAnon);
  assert.equal(capturedUserId, null);
  assert.equal(resAnon.body.userId, null);

  // Authenticated caller -> binds req.user.userId
  const resAuthed = response();
  initiateHandler({ user: { userId: 77 }, body: { userId: 999 } }, resAuthed);
  assert.equal(capturedUserId, 77);
  assert.equal(resAuthed.body.userId, 77);
});

test('GET /cricket/all-data and /cricket/full require admin middleware', () => {
  stub('../middleware/auth', {
    optionalAuth: (_req, _res, next) => next(),
    requireFeatureSubscription: () => (_req, _res, next) => next(),
    assertFeatureAccess: () => true,
    assertTelegramMembership: (_req, _res, next) => next(),
  });
  let adminMarkerUsed = false;
  const adminMw = (_req, res) => { adminMarkerUsed = true; return res.status(403).json({ success: false }); };
  stub('../middleware/admin', { requireAdmin: adminMw, requireSuperAdmin: adminMw });
  stub('../services/dataCache', {});
  stub('../services/providerTotalStore', { getDefaultProviderTotalStore: () => ({}) });
  stub('../services/savedTossStore', { getDefaultSavedTossStore: () => ({}) });
  stub('../utils/matchWinnerPredictor', { predictMatchWinner: () => null });
  stub('../services/crexService', {});
  stub('../services/matchPayloadService', {});
  delete require.cache[require.resolve('../routes/cricket')];
  const cricketRouter = require('../routes/cricket');

  const fullLayer = cricketRouter.stack.find(l => Array.isArray(l.route?.path) && l.route.path.includes('/cricket/all-data'));
  assert.ok(fullLayer, 'all-data route exists');
  const mws = fullLayer.route.stack.map(s => s.handle);
  assert.ok(mws.includes(adminMw), 'all-data route must use requireAdmin');
  const res = response();
  mws[0]({ user: { role: 'user' } }, res, () => {});
  assert.equal(adminMarkerUsed, true);
  assert.equal(res.statusCode, 403);
});

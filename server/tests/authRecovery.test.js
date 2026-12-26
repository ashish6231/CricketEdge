const test = require('node:test');
const assert = require('node:assert/strict');

function stub(path, exports) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

test('resolveBearerUser retries transient DB errors, falls back to stale cache, and isolates invalidation per user', async () => {
  process.env.JWT_SECRET = 'test-secret-key-for-auth-recovery';
  let user1Calls = 0;
  let user2Calls = 0;
  let blipUser1 = false;
  let failUser1 = false;
  const u1 = { id: 1, email: 'u1@gmail.com', role: 'user', status: 'active', activeToken: '', subPlanSlug: 'pro', subStatus: 'active', subExpiresAt: null };
  const u2 = { id: 2, email: 'u2@gmail.com', role: 'user', status: 'active', activeToken: '', subPlanSlug: 'pro', subStatus: 'active', subExpiresAt: null };

  stub('../db/prisma', {
    user: {
      findUnique: async ({ where }) => {
        if (where.id === 1) {
          user1Calls++;
          if (failUser1) throw new Error('pool timeout');
          if (blipUser1) {
            blipUser1 = false;
            throw new Error('ECONNRESET');
          }
          return u1;
        }
        user2Calls++;
        return u2;
      },
    },
  });
  stub('../lib/subscriptionAccess', { hasProAccess: () => true, hasFeatureAccess: () => true });
  stub('../lib/siteSettings', { getSiteModeSync: () => 'paid' });
  delete require.cache[require.resolve('../middleware/auth')];
  const { generateToken, resolveBearerUser, invalidateUserAuthCache, clearAuthCache } = require('../middleware/auth');

  clearAuthCache();
  const token1 = generateToken(u1);
  const token2 = generateToken(u2);
  u1.activeToken = token1;
  u2.activeToken = token2;

  assert.equal((await resolveBearerUser(token1)).user.userId, 1);
  assert.equal((await resolveBearerUser(token2)).user.userId, 2);

  // Invalidating user 1 must NOT evict user 2's cache
  invalidateUserAuthCache(1);
  const beforeU2Calls = user2Calls;
  assert.equal((await resolveBearerUser(token2)).user.userId, 2);
  assert.equal(user2Calls, beforeU2Calls);

  // Single-query transient DB blip recovers automatically via retry
  blipUser1 = true;
  const callsBeforeBlip = user1Calls;
  const afterBlip = await resolveBearerUser(token1);
  assert.equal(afterBlip.user.userId, 1);
  assert.equal(user1Calls, callsBeforeBlip + 2);

  // Persistent DB failure after cache invalidation returns 503 AUTH_UNAVAILABLE cleanly
  invalidateUserAuthCache(1);
  failUser1 = true;
  const unavailable = await resolveBearerUser(token1);
  assert.equal(unavailable.errorStatus, 503);
  assert.equal(unavailable.errorBody.code, 'AUTH_UNAVAILABLE');

  // Public feeds can still render as a guest. The same unavailable account
  // must not gain access to a protected endpoint.
  const { optionalAuth, verifyToken } = require('../middleware/auth');
  const request = { headers: { authorization: 'Bearer ' + token1 } };
  const response = { status(code) { this.code=code; return this; }, json() {} };
  let passed = false;
  await optionalAuth(request, response, () => { passed = true; });
  assert.equal(passed, true);
  assert.equal(request.user, undefined);
  await verifyToken(request, response, () => assert.fail('protected request should wait for authentication'));
  assert.equal(response.code, 503);
});

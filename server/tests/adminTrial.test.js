const test = require('node:test');
const assert = require('node:assert/strict');
const { grantAdminTrial } = require('../lib/adminTrial');
const { hasFeatureAccess, resolveTrialPlan } = require('../lib/subscriptionAccess');

const now = new Date('2026-12-23T12:00:00Z');
const request = { role: 'superadmin', userId: 1, now, body: { planSlug: 'lite', durationMinutes: 4320 } };

function fixture(size = 1) {
  const history = [];
  const db = {
    history,
    siteSettings: { findMany: async () => [{ key: 'trialEnabled', value: false }] },
    subscriptionPlan: { findUnique: async () => ({ id: 7, slug: 'lite' }) },
    user: {
      findMany: async ({ where }) => {
        db.filter = where;
        return Array.from({ length: size }, (_, i) => ({ id: i + 1 }));
      },
      updateMany: async ({ where, data }) => {
        db.update = data;
        return { count: where.id.in.length };
      },
    },
    userSubscription: {
      updateMany: async () => {},
      createMany: async ({ data }) => { history.push(...data); return { count: data.length }; },
    },
    $transaction: fn => fn(db),
  };
  return db;
}

test('superadmin can issue Lite with auto trials off, without charging or auto-renewing', async () => {
  const db = fixture();
  const result = await grantAdminTrial(db, request);
  assert.equal(db.filter.id, 1);
  assert.equal(result.expiresAt - now, 72 * 3600000);
  assert.equal(db.update.subPlanId, 7);
  assert.equal(db.update.subAutoRenew, false);
  assert.equal(db.history[0].planSlug, 'trial');
  assert.equal(db.history[0].amount, 0);
  const user = { ...db.update, trialPlanSlug: await resolveTrialPlan(db, db.update) };
  assert.equal(hasFeatureAccess(user, 'tennis', now), false);
  assert.equal(hasFeatureAccess(user, 'cricket', now), true);
});

test('bulk ignores expired history but excludes active subscriptions and queued plans', async () => {
  const db = fixture(501);
  const result = await grantAdminTrial(db, { ...request, userId: null });
  assert.equal(result.granted, 501);
  assert.equal(new Set(db.history.map(row => row.userId)).size, 501);
  assert.equal(db.filter.status, 'active');
  assert.equal(db.filter.role, 'user');
  assert.equal(db.filter.queuedPlanSlug, null);
  assert.deepEqual(db.filter.subscriptions.none, { status: 'active', expiresAt: { gt: now } });
  assert.equal((await grantAdminTrial(fixture(0), { ...request, userId: null })).granted, 0);
});

test('permission, target and input errors stop the grant before writes', async () => {
  const db = fixture();
  for (const change of [
    { role: 'admin' }, { role: 'admin', userId: null }, { userId: undefined },
    { body: { planSlug: 'free' } }, { body: { durationMinutes: 0 } },
    { body: { durationMinutes: 525601 } }, { body: { durationMinutes: 1.5 } },
  ]) await assert.rejects(grantAdminTrial(db, { ...request, ...change }), e => !!e.grantStatus);
  assert.equal(db.update, undefined);
});

test('a concurrent plan change aborts the transaction', async () => {
  const db = fixture();
  db.user.updateMany = async () => ({ count: 0 });
  await assert.rejects(grantAdminTrial(db, request), { grantStatus: 409 });
  assert.equal(db.history.length, 0);
});

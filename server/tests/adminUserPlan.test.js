const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveAdminPlanUpdate } = require('../lib/adminUserPlan');

test('resolveAdminPlanUpdate grants trial in minutes using pro subscription plan FK', () => {
  const now = new Date('2026-12-04T12:00:00.000Z');
  const res = resolveAdminPlanUpdate({
    planSlug: 'trial',
    durationMinutes: 90,
    before: { subPlanSlug: 'free', subExpiresAt: null },
    now,
  });

  assert.equal(res.ok, true);
  assert.equal(res.planSlug, 'trial');
  assert.equal(res.lookupPlanSlug, 'pro');
  assert.equal(res.billingCycle, 'trial');
  assert.equal(res.paymentMethod, 'trial');
  assert.equal(res.createSubscription, true);
  assert.equal(res.expiresAt.toISOString(), '2026-12-04T13:30:00.000Z');
});

test('resolveAdminPlanUpdate rejects out-of-range trial minutes and unknown plans', () => {
  assert.equal(resolveAdminPlanUpdate({ planSlug: 'trial', durationMinutes: 0 }).ok, false);
  assert.equal(resolveAdminPlanUpdate({ planSlug: 'trial', durationMinutes: 600000 }).ok, false);
  assert.equal(resolveAdminPlanUpdate({ planSlug: 'enterprise', durationMonths: 1 }).ok, false);
});

test('resolveAdminPlanUpdate extends active same paid plan and clears expiry for free', () => {
  const now = new Date('2026-01-10T00:00:00.000Z');
  const res = resolveAdminPlanUpdate({
    planSlug: 'lite',
    durationMonths: 2,
    before: { subPlanSlug: 'lite', subExpiresAt: '2026-02-10T00:00:00.000Z' },
    now,
  });

  assert.equal(res.ok, true);
  assert.equal(res.planSlug, 'lite');
  assert.equal(res.lookupPlanSlug, 'lite');
  assert.equal(res.billingCycle, 'monthly');
  assert.equal(res.expiresAt.toISOString(), '2026-04-10T00:00:00.000Z');

  const revoke = resolveAdminPlanUpdate({ planSlug: 'free', before: { subPlanSlug: 'trial' }, now });
  assert.equal(revoke.ok, true);
  assert.equal(revoke.expiresAt, null);
  assert.equal(revoke.createSubscription, false);
});

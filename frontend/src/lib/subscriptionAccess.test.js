import test from 'node:test'
import assert from 'node:assert/strict'
import { hasFeatureAccess, getExpiryReminder, getPlanPurchaseState, getMembershipTier } from './subscriptionAccess.js'

const user = (planSlug, expiresAt) => ({ role: 'user', subscription: { planSlug, status: 'active', expiresAt } })

test('expiry reminder appears only for active paid plans with three days or less', () => {
  const now = new Date('2026-11-02T12:00:00Z')
  assert.equal(getExpiryReminder(user('pro', '2026-11-05T12:00:00Z'), now).daysLeft, 3)
  assert.equal(getExpiryReminder(user('lite', '2026-11-03T06:00:00Z'), now).daysLeft, 1)
  assert.equal(getExpiryReminder(user('pro', '2026-11-05T12:00:01Z'), now), null)
  assert.equal(getExpiryReminder(user('free', '2026-11-03T12:00:00Z'), now), null)
  assert.equal(getExpiryReminder({ ...user('lite', '2026-11-03T12:00:00Z'), subscription: { ...user('lite', '2026-11-03T12:00:00Z').subscription, status: 'expired' } }, now), null)
})

test('active plan cannot be purchased twice and Pro includes a faded Lite card', () => {
  assert.deepEqual(getPlanPurchaseState({ currentSlug: 'pro', planSlug: 'pro', active: true }), { isCurrent: true, includedInPro: false, disabled: true })
  assert.deepEqual(getPlanPurchaseState({ currentSlug: 'pro', planSlug: 'lite', active: true }), { isCurrent: false, includedInPro: true, disabled: true })
  assert.deepEqual(getPlanPurchaseState({ currentSlug: 'lite', planSlug: 'lite', active: true }), { isCurrent: true, includedInPro: false, disabled: true })
  assert.deepEqual(getPlanPurchaseState({ currentSlug: 'lite', planSlug: 'pro', active: true }), { isCurrent: false, includedInPro: false, disabled: false })
})

test('membership badges use current Lite and Pro subscriptions in both account and admin formats', () => {
  const now = Date.parse('2026-12-15T12:00Z')
  for (const tier of ['lite', 'pro']) {
    const active = { subPlanSlug: tier, subStatus: 'active', subExpiresAt: now + 1 }
    assert.equal(getMembershipTier(active, now), tier)
    assert.equal(getMembershipTier(user(tier, new Date(now + 1).toISOString()), now), tier)
    assert.equal(getMembershipTier({ ...active, subExpiresAt: null }, now), tier)
    assert.equal(getMembershipTier(active, now + 1), null)
    assert.equal(getMembershipTier({ ...active, subStatus: 'cancelled' }, now), null)
    assert.equal(getMembershipTier(user(tier, 'invalid'), now), null)
  }
})

test('roles, trials, scheduled plans and old orders do not supply a badge', () => {
  for (const account of [null, { role: 'superadmin' }, { planSlug: 'pro', paymentStatus: 'completed' },
    { queuedPlanSlug: 'lite' }, user('free', null), user('trial', null), { ...user('free', null), role: 'admin' }]) {
    assert.equal(getMembershipTier(account), null)
  }
})

test('Lite trials exclude tennis while current and legacy Pro trials include it', () => {
  const trial = user('trial', '2099-01-01')
  for (const tier of ['lite', 'pro', undefined]) {
    trial.subscription.trialPlanSlug = tier
    assert.equal(hasFeatureAccess(trial, 'cricket'), true)
    assert.equal(hasFeatureAccess(trial, 'tennis'), tier !== 'lite')
  }
})

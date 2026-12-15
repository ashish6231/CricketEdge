import test from 'node:test'
import assert from 'node:assert/strict'
import { adminNavigation, sectionSearch } from './adminNavigation.js'

const rights = ['users', 'history', 'coupons', 'audit', 'reports', 'grants', 'moderate']
const ids = nav => nav.groups.flatMap(group => group.items.map(item => item.id))

test('all admin sections keep the same sidebar order and identify the active page', () => {
  const expected = ['dashboard', 'users', 'pro_users', 'lapsed_users', 'admins', 'payments', 'sub_logs', 'plans', 'coupons', 'settings', 'audit']
  for (const id of expected) {
    const nav = adminNavigation(true, rights, id)
    assert.deepEqual(ids(nav), expected)
    assert.equal(nav.active.id, id)
    assert.ok(nav.active.label && nav.active.description && nav.active.icon)
  }
})

test('the sidebar hides restricted links and empty groups and handles direct URLs', () => {
  const limited = adminNavigation(false, ['audit'], 'payments')
  assert.deepEqual(ids(limited), ['dashboard', 'audit'])
  assert.equal(limited.groups.length, 2)
  assert.equal(limited.active.id, 'dashboard')
  assert.deepEqual(ids(adminNavigation(false, [], 'unknown')), ['dashboard'])
  assert.deepEqual(ids(adminNavigation(false, rights, 'users')),
    ['dashboard', 'users', 'pro_users', 'lapsed_users', 'sub_logs', 'coupons', 'audit'])
})

test('monthly report links preserve the selected month only when requested', () => {
  const initial = new URLSearchParams('tab=settings&section=feed')
  const payment = sectionSearch(initial, 'sub_logs', '2026-11')
  assert.equal(payment, '?tab=sub_logs&paidMonth=2026-11')
  assert.equal(sectionSearch(payment, 'users'), '?tab=users')
  assert.equal(initial.get('section'), 'feed')
})

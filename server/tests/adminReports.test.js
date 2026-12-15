const test = require('node:test');
const assert = require('node:assert/strict');
const { salesReport, paymentDates } = require('../lib/adminSales');
const { validRights, effectiveRights } = require('../lib/adminPermissions');
const now = new Date('2026-12-15T12:00Z');
const payment = {
  id: 1, userId: 8, paymentStatus: 'completed', planSlug: 'lite', amount: 201.01,
  currency: 'INR', paidAt: new Date('2026-11-30T18:29:59Z'), status: 'expired',
};
const report = (rows, money = true) => salesReport(rows, now, money, ['lite', 'pro']);

test('counts first and repeat sales in IST, including expired purchases and missing paidAt', () => {
  const sales = report([
    { ...payment, id: 2, paidAt: new Date('2026-11-30T18:30Z'), planSlug: 'pro', amount: 799.99 },
    payment, { ...payment, id: 3, userId: 9, paidAt: null, createdAt: now, amount: 80 },
    { ...payment, amount: 0 }, { ...payment, amount: 0, planSlug: 'trial' },
    { ...payment, paymentStatus: 'pending' }, { ...payment, paymentStatus: 'rejected' },
    { ...payment, paymentStatus: 'refunded' }, { ...payment, currency: 'USD' },
    { ...payment, planSlug: 'free' }, { ...payment, paidAt: new Date('2027-01-01') },
  ]);
  assert.deepEqual(sales.months.map(m => [m.month, m.revenue, m.newBuyers, m.repeat]), [
    ['2026-11', 201.01, 1, 0], ['2026-12', 879.99, 1, 1],
  ]);
  assert.deepEqual(sales.total.plans.lite, { purchases: 2, revenue: 281.01 });
  assert.equal(sales.total.revenue, 1081);
  assert.equal(sales.total.purchases, 3);
  assert.equal(sales.total.grants, 1);
  assert.equal(sales.total.trials, 1);
  assert.equal(sales.otherCurrency, 1);
});

test('payment drill-down uses a half-open IST month and creation fallback', () => {
  const [paid, fallback] = paymentDates('2026-12', now);
  assert.equal(paid.paidAt.gte.toISOString(), '2026-11-30T18:30:00.000Z');
  assert.equal(paid.paidAt.lt.toISOString(), '2026-12-31T18:30:00.000Z');
  assert.deepEqual(fallback, { paidAt: null, createdAt: paid.paidAt });
  assert.equal(paymentDates('2026-13'), null);
  assert.equal(paymentDates(['2026-01']), null);
});

test('empty calendar, missing months and financial redaction', () => {
  assert.equal(report([]).months[0].month, '2026-12');
  const result = report([{ ...payment, paidAt: new Date('2026-08-10') }], false);
  assert.deepEqual(result.months.map(m => m.purchases), [1,0,0,0,0]);
  assert.doesNotMatch(JSON.stringify(result), /201\.01|paise|revenue|userId/);
});

test('delegation is allowlisted and malformed policies fail closed', () => {
  for (const value of [null, ['settings'], ['grants'], ['users','users'], ['superadmin']]) {
    assert.equal(validRights(value), false);
    assert.deepEqual(effectiveRights('admin', { value }), []);
  }
  assert.equal(validRights(['reports']), true);
  assert.equal(validRights(['users','grants']), true);
  assert.equal(effectiveRights('admin').includes('reports'), false);
  assert.equal(effectiveRights('superadmin').includes('reports'), true);
  assert.deepEqual(effectiveRights('user'), []);
});

test('admin routes enforce saved rights, protect settings and recheck roles after revocation', async t => {
  function stub(path, exports) {
    const id = require.resolve(path);
    require.cache[id] = { id, filename: id, loaded: true, exports };
  }
  let role = 'admin', dbRole = 'admin', stored = [], audit;
  const db = {
    user: {
      findUnique: async ({ where }) => where.id === 1
        ? { role: dbRole, status: 'active', activeToken: 'test' }
        : { role: where.id === 2 ? 'admin' : 'superadmin', email: 'test@example.invalid' },
      count: async () => 0,
      findMany: async () => [{ id: 100, name: 'Limited' }],
    },
    userSubscription: { findMany: async () => [{ ...payment, paidAt: new Date(0) }] },
    siteSettings: {
      findUnique: async () => ({ value: stored }),
      upsert: async ({ create }) => { assert.equal(create.isPublic, false); stored = create.value; },
    },
    adminAuditLog: { create: async ({ data }) => { audit = data; } },
    $transaction: async fn => fn(db),
  };
  stub('../db/prisma', db);
  stub('../services/socketService', {});
  stub('../middleware/auth', {
    verifyToken: (req, res, next) => { req.user = { role, userId: 1 }; return next(); },
  });
  const express = require('express');
  const app = express();
  app.use(express.json(), require('../routes/admin'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => server.close());
  const request = (url, method = 'GET', body) => fetch('http://127.0.0.1:' + server.address().port + url, {
    method, headers: { Authorization: 'Bearer test', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  for (const [path, method] of [
    ['/users'], ['/users/2'], ['/users/2/subscriptions'], ['/settings'], ['/subscription-logs'],
    ['/lapsed-users'], ['/audit-logs'], ['/coupons'], ['/plans'], ['/payment-requests'],
    ['/users/2/plan','PATCH'], ['/users/2/status','PATCH'], ['/grant-trial-all','POST'],
    ['/users/2/grant-trial','POST'], ['/admins/2/rights','PATCH'],
  ]) assert.equal((await request(path, method)).status, 403, path);
  const regularPolicy = await (await request('/permissions')).json();
  assert.equal(regularPolicy.data.role, 'admin');
  assert.deepEqual(regularPolicy.data.rights, []);
  const limited = await (await request('/dashboard')).json();
  assert.deepEqual(limited.data.recent.users, []);
  assert.equal(limited.data.sales.total.revenue, undefined);
  role = dbRole = 'superadmin';
  const permissions = await request('/permissions');
  assert.equal(permissions.status, 200);
  const { data: policy } = await permissions.json();
  assert.equal(policy.role, 'superadmin');
  assert.ok(policy.rights.includes('reports'));
  assert.deepEqual(policy.rights, policy.matrix.map(entry => entry.key));
  assert.deepEqual(policy.capabilities, policy.matrix.map(entry => entry.feature));
  for (const id of [1,3]) assert.equal((await request('/admins/'+id+'/rights','PATCH',{ rights: [] })).status,403);
  assert.equal((await request('/admins/2/rights','PATCH',{ rights: ['grants'] })).status,400);
  assert.equal((await request('/settings/adminRights.2','PATCH',{ value: [] })).status,403);
  assert.equal((await request('/admins/2/rights','PATCH',{ rights: ['reports','users'] })).status,200);
  assert.equal(audit.action, 'admin_rights_update');
  assert.deepEqual(audit.changesBefore.rights, []);
  assert.deepEqual(audit.changesAfter.rights, ['reports','users']);
  role = dbRole = 'admin';
  assert.equal((await request('/users?segment=lapsed')).status,403);
  const allowed = await (await request('/dashboard')).json();
  assert.equal(allowed.data.sales.total.revenue,201.01);
  assert.equal(allowed.data.recent.users.length,1);
  dbRole = 'user';
  assert.equal((await request('/dashboard')).status,403);
});

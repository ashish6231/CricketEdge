const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { once } = require('node:events');
const { tossTeams, readPrediction } = require('../lib/tossPrediction');

function stub(name, exports) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

const settings = new Map();
const logs = [];
const broadcasts = [];
const db = {
  user: { findUnique: async ({ where }) => ({
    role: where.id === 1 ? 'superadmin' : 'admin', status: 'active',
    activeToken: where.id === 1 ? 'superadmin' : 'admin',
  }) },
  siteSettings: {
    findUnique: async ({ where }) => settings.get(where.key) || null,
    upsert: async ({ where, create, update }) => {
      const row = settings.has(where.key) ? { ...settings.get(where.key), ...update } : { ...create, id: 42 };
      settings.set(where.key, row);
      return row;
    },
    delete: async ({ where }) => {
      const row = settings.get(where.key);
      settings.delete(where.key);
      return row;
    },
  },
  adminAuditLog: { create: async ({ data }) => logs.push(data) },
  $transaction: fn => fn(db),
};
const matches = [
  { matchId: 'one', marketId: 'alias', matchName: 'Alpha v Beta', status: 'upcoming' },
  { matchId: 'two', matchName: 'Alpha v Beta', status: 'ended' },
];
const snapshot = { teamNames: ['Alpha', 'Beta'], actualWinner: 'Beta' };
const pass = (_req, _res, next) => next();
function auth(req, res, next) {
  const role = req.headers.authorization?.slice(7);
  if (role) req.user = { userId: role === 'superadmin' ? 1 : 2, role, email: 'test@example.org' };
  next();
}

stub('../db/prisma', db);
stub('../middleware/auth', {
  verifyToken: (req, res, next) => auth(req, res, () => req.user ? next() : res.sendStatus(401)),
  optionalAuth: auth, assertTelegramMembership: pass, requireFeatureSubscription: () => pass,
  assertFeatureAccess: (req, res) => {
    if (req.user.role !== 'free') return true;
    res.sendStatus(403);
    return false;
  },
});
stub('../services/dataCache', {
  getTossMatches: () => matches, getCricketMatches: () => [],
  getTossSnapshot: async id => id === 'one' ? snapshot : null,
});
stub('../services/savedTossStore', { getDefaultSavedTossStore: () => ({
  getSummary: () => null, getSnapshot: id => id === 'two' ? snapshot : null,
}) });
stub('../services/crexService', {});
stub('../services/matchPayloadService', {});
stub('../socketInstance', { getIo: () => ({ emit: (...args) => broadcasts.push(args) }) });
const app = express().use(express.json()).use(require('../routes/cricket'));

test('manual prediction respects access, follows team identity and leaves the result unchanged', async t => {
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const request = (role, id, body) => fetch(
    'http://127.0.0.1:' + server.address().port + '/toss/match/' + id + '/prediction', {
      method: body ? 'PATCH' : 'GET',
      headers: { 'Content-Type': 'application/json', ...(role ? { authorization: 'Bearer ' + role } : {}) },
      body: JSON.stringify(body),
    });
  const choice = { winnerName: 'Alpha' };
  assert.equal((await request(null, 'one')).status, 401);
  assert.equal((await request('free', 'one')).status, 403);
  assert.equal((await request(null, 'one', choice)).status, 401);
  assert.equal((await request('user', 'one', choice)).status, 403);
  for (const body of [{}, { winnerName: 'Gamma' }, { winnerName: 1 }]) {
    assert.equal((await request('admin', 'one', body)).status, 400);
  }
  assert.equal((await request('admin', 'missing', choice)).status, 409);
  assert.equal(settings.size, 0);
  assert.equal((await request('admin', 'one', choice)).status, 200);
  assert.equal(snapshot.actualWinner, 'Beta');
  assert.deepEqual(broadcasts, [['toss:prediction-changed', { matchId: 'one' }]]);
  const result = await request('user', 'alias');
  assert.match(result.headers.get('cache-control'), /no-store/);
  assert.deepEqual(await result.json(), { matchId: 'one', teams: ['Alpha', 'Beta'], winnerName: 'Alpha' });
  assert.equal((await readPrediction(db, 'one', ['Beta', 'Alpha'])).winnerName, 'Alpha');
  assert.equal((await readPrediction(db, 'one', ['Alpha', 'Delta'])).winnerName, null);
  assert.equal((await (await request(null, 'two')).json()).winnerName, null);
  assert.equal((await request('superadmin', 'two', choice)).status, 200);
  assert.equal((await (await request(null, 'two')).json()).winnerName, 'Alpha');
  assert.equal((await request('superadmin', 'one', { winnerName: 'Beta' })).status, 200);
  assert.equal((await (await request('user', 'one')).json()).winnerName, 'Beta');
  assert.equal((await request('admin', 'one', { winnerName: null })).status, 200);
  assert.equal((await (await request('user', 'one')).json()).winnerName, null);
  assert.deepEqual(logs.map(l => [l.targetIdentifier, l.adminId, l.changesBefore.winnerName, l.changesAfter.winnerName]),
    [['one', 2, null, 'Alpha'], ['two', 1, null, 'Alpha'], ['one', 1, 'Alpha', 'Beta'], ['one', 2, 'Beta', null]]);
});

test('upcoming tosses support a real fixture pair before the ladder arrives', () => {
  assert.deepEqual(tossTeams(null, matches[0]), ['Alpha', 'Beta']);
  assert.deepEqual(tossTeams(null, { team1: 'Team 1', team2: 'Team 2' }), []);
  assert.deepEqual(tossTeams({ teamNames: ['Alpha', 'Alpha'] }), []);
});

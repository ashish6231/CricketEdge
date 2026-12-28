const test = require('node:test');
const assert = require('node:assert/strict');
const { captureCricketPick } = require('../shared/leaguePnlRules.mjs');

function stub(path, exports) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

const matches = [
  { matchId: 'one', competitionName: 'D3 Trophy T20', status: 'live' },
  { matchId: 'two', competitionName: 'Vijay Hazare Trophy', status: 'ended' },
  { matchId: 'three', competitionName: 'BBL', status: 'live' },
];
const snapshots = new Map(matches.map(match => {
  const raw = { ...match, teamNames: ['A', 'B'], preMatchPnl: { team1: -5, team2: 8 },
    inPlayPnl: { team1: 15, team2: -30 }, marketSignals: { riskTeam: 'A', bookieFavouriteOutcome: 'B' },
    sentimentScore: { teamA: { sentimentScore: match.matchId === 'one' ? -6 : 8 }, teamB: { sentimentScore: 0 } },
    syntheticSupport: { strongerTeam: 'B' }, trueMarketLoad: { heavierSide: 'A' },
    bookmakerExposure: { team1: { netExposure: 123 } } };
  const saved = captureCricketPick({ ...raw, status: 'live' });
  return [match.matchId, { ...raw, firstCricketPrediction: saved, aiPrediction: saved,
    leagueFormula: { id: saved.formulaId, winner: saved.winner, locked: true } }];
}));
stub('../services/dataCache', {
  getTennisMatches: () => matches.map(m => ({ ...m, snapshot:snapshots.get(m.matchId) })),
  getTennisSnapshot: async id => snapshots.get(id),
  getCricketMatches: () => matches, getCricketSnapshot: async id => snapshots.get(id),
  getCrexOverview: () => [], getCrexDetail: () => ({ scorecard: {} }),
  getTossMatches: () => [], getTossSnapshot: async () => null, getSessionTrades: async () => ({ trades: [] }),
});
stub('../services/crexService', { getCrexOverview: async () => [] });
const providerStore = { attach: async value => value };
stub('../services/providerTotalStore', { getDefaultProviderTotalStore: () => providerStore });
stub('../services/savedTossStore', { getDefaultSavedTossStore: () => ({ getSummary: () => null, getSnapshot: () => null, getTossResult: () => ({}) }) });
let reads = 0;
stub('../services/cricketResearch', { createResearchStore: (_db, sport) => ({
  async history(id, start) { reads++; return { rows: [{ stage: 'T1', sport, id, start }] }; },
}) });
stub('../db/prisma', {
  user: { findUnique: async ({ where }) => ({ role: where.id, status: 'active', activeToken: where.id }) },
  siteSettings: { findUnique: async () => null },
});
stub('../middleware/auth', {
  optionalAuth: (req, res, next) => next(),
  verifyToken: (req, res, next) => req.user ? next() : res.status(401).json({}),
  assertFeatureAccess: () => true, requireFeatureSubscription: () => (req, res, next) => next(),
  assertTelegramMembership: (req, res, next) => next(),
});
const router = require('../routes/cricket');
const { getMatchBundlePayload } = require('../services/matchPayloadService');

test('an archived match avoids live refresh and excludes a next-day toss with the same ID', async t => {
  const cache = require('../services/dataCache');
  const match = { ...matches[1], startTime: 1798268700000 };
  const later = { ...match, startTime: match.startTime + 86400000, status: 'upcoming' };
  t.mock.method(cache, 'getCricketMatches', () => [match]);
  t.mock.method(cache, 'getTossMatches', () => [later]);
  t.mock.method(cache, 'getTossSnapshot', async (_id, refresh) => {
    assert.equal(refresh, null);
    return later;
  });
  cache.getSessionMatches = () => [match];
  t.after(() => { delete cache.getSessionMatches; });
  const sessions = t.mock.method(cache, 'getSessionTrades', async () => ({ trades: [] }));
  const result = await getMatchBundlePayload('two', null, 'cricket', { http: true });
  assert.ok(result.cricket);
  assert.equal(result.toss, null);
  assert.equal(sessions.mock.calls[0].arguments[1], null);
});
const viewer = role => role && ({ role, userId: role, subPlanSlug: 'pro', subStatus: 'active', subExpiresAt: '2099-01-01' });
function request(id, path, role, sport = 'cricket') {
  const req = { method: 'GET', url: '/' + sport + '/match/' + id + path, user: viewer(role),
    query: Object.fromEntries(new URL(path || '/', 'http://localhost').searchParams),
    headers: { authorization: 'Bearer ' + role } };
  return new Promise((resolve, reject) => {
    const res = {
      locals: {}, statusCode: 200, status(code) { this.statusCode = code; return this; },
      set(name, value) { this[name] = value; return this; },
      json(body) { resolve({ status: this.statusCode, body, cache: this['Cache-Control'] }); },
    };
    router.handle(req, res, error => reject(error || new Error('Missing match detail route')));
  });
}

for (const sport of ['tennis', 'cricket', 'toss']) test(sport + ' research history requires a verified admin or superadmin even for completed matches', async () => {
  for (const id of ['one', 'two']) {
    const before = reads;
    assert.equal((await request(id, '/research', null, sport)).status, 401);
    assert.equal((await request(id, '/research', 'user', sport)).status, 403);
    assert.equal(reads, before);
    for (const role of ['admin', 'superadmin']) {
      const response = await request(id, '/research', role, sport);
      assert.equal(response.status, 200);
      assert.equal(response.body.rows[0].stage, 'T1');
      assert.equal(response.body.rows[0].sport, sport);
      assert.match(response.cache, /no-store/);
    }
  }
});

test('toss history uses the selected fixture time even when its ID is reused', async t => {
  const cache = require('../services/dataCache');
  t.mock.method(cache, 'getTossMatches', () => [{matchId:'one', marketId:'alias', startTime:1800000000000}]);
  const archived = await request('alias', '/research?startMs=1799999900000', 'admin', 'toss');
  assert.equal(archived.body.rows[0].id, 'one');
  assert.equal(archived.body.rows[0].start, 1799999900000);
  const current = await request('alias', '/research', 'admin', 'toss');
  assert.equal(current.body.rows[0].start, 1800000000000);
});

test('tennis signals stay private on lists, HTTP details and socket updates', async () => {
  const list = await require('../services/matchPayloadService').getTennisMatchesPayload();
  assert.equal(list.matches[0].snapshot.marketSignals, undefined);
  for (const role of ['user', 'admin', null, 'superadmin']) {
    const id = role ? 'one' : 'two';
    const direct = await request(id, '', role, 'tennis');
    const bundle = await getMatchBundlePayload(id, viewer(role), 'tennis');
    assert.equal(direct.status, 200);
    assert.match(direct.cache, /no-store/);
    for (const snapshot of [direct.body, bundle.cricket]) {
      assert.equal(snapshot.sport, 'tennis');
      assert.equal(snapshot.bookmakerExposure.team1.netExposure, 123);
      for (const key of ['marketSignals', 'trueMarketLoad', 'syntheticSupport']) {
        assert.equal(Object.hasOwn(snapshot, key), role === 'admin' || role === 'superadmin', key);
      }
    }
  }
});

test('HTTP and socket bundles discard retired toss forecasts and keep research admin-only', async t => {
  const cache = require('../services/dataCache');
  const toss = { teamNames:['A','B'], tossFlow: { forecast: { winner:'B' } },
    marketSignals: { riskTeam:'B' }, trueMarketLoad: {}, syntheticSupport: {} };
  t.mock.method(cache, 'getTossMatches', () => matches);
  t.mock.method(cache, 'getTossSnapshot', async () => toss);
  t.mock.method(providerStore, 'attach', async (value, { market }) => market === 'cricket'
      ? { ...value, preMatchFlow: { five:[1,2] }, preMatchFlowClosed: true }
      : value);
  for (const role of ['user', null, 'admin', 'superadmin']) {
    const allowed = role === 'admin' || role === 'superadmin';
    const direct = await request('two', '', role);
    const standalone = await request('two', '', role, 'toss');
    const bundle = await request('two', '/bundle', role);
    const socket = await getMatchBundlePayload('two', viewer(role), 'toss');
    for (const row of [direct.body, bundle.body.cricket, socket.cricket]) {
      assert.deepEqual(row.teamNames, ['A', 'B']);
      assert.equal(Object.hasOwn(row, 'preMatchFlow'), allowed);
      assert.equal(Object.hasOwn(row, 'preMatchFlowClosed'), allowed);
    }
    for (const row of [standalone.body, bundle.body.toss, socket.toss]) {
      assert.deepEqual(row.teamNames, ['A', 'B']);
      assert.equal(Object.hasOwn(row, 'tossFlow'), false);
      for (const key of ['marketSignals','trueMarketLoad','syntheticSupport']) assert.equal(Object.hasOwn(row, key), allowed);
    }
  }
  assert.equal(toss.tossFlow.forecast.winner, 'B');
});

test('detail, bundle and socket reads restrict market signals while retaining predictions and regular metrics', async () => {
  const { cricketPredictionView } = await import('../../frontend/src/utils/matchStartPredictor.js');
  for (const [id, winner] of [['one', 'B'], ['two', 'A'], ['three', 'A']]) {
    for (const role of ['admin', 'user', 'superadmin', ...(id === 'two' ? [null] : [])]) {
      const direct = await request(id, '', role);
      const bundle = await request(id, '/bundle', role);
      const socket = await getMatchBundlePayload(id, viewer(role));
      assert.equal(direct.status, 200);
      assert.equal(bundle.status, 200);
      assert.match(direct.cache, /no-store/);
      assert.match(bundle.cache, /no-store/);
      for (const snapshot of [direct.body, bundle.body.cricket, socket.cricket]) {
        assert.deepEqual(snapshot.teamNames, ['A', 'B']);
        assert.equal(snapshot.leagueFormula.winner, winner);
        assert.equal(snapshot.aiPrediction.winner, winner);
        assert.equal(snapshot.firstCricketPrediction.winner, winner);
        assert.equal(snapshot.leagueFormula.locked, true);
        assert.equal(snapshot.aiPrediction.formulaId, snapshot.firstCricketPrediction.formulaId);
        assert.equal(snapshot.marketSignals?.bookieFavouriteOutcome, ['admin','superadmin'].includes(role) ? 'B' : undefined);
        assert.equal(cricketPredictionView(snapshot).prediction.winnerName, winner);
        assert.equal(snapshot.bookmakerExposure.team1.netExposure, 123);
        for (const key of ['marketSignals', 'trueMarketLoad', 'syntheticSupport']) {
          assert.equal(Object.hasOwn(snapshot, key), role === 'admin' || role === 'superadmin', key);
        }
      }
    }
    assert.equal(snapshots.get(id).marketSignals.riskTeam, 'A');
  }
});

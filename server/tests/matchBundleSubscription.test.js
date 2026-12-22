const test = require('node:test');
const assert = require('node:assert/strict');
function stub(path, exports) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}
let cricketStatus = 'live', tossStatus = 'live', tennisStatus = 'live';
const info = status => ({ matchId: 'access-test', matchName: 'A v B', status });
const snapshot = () => ({ teamNames: ['A', 'B'], teams: {} });
stub('../services/dataCache', {
  getCricketMatches: () => [info(cricketStatus)],
  getTossMatches: () => [info(tossStatus)],
  getTennisMatches: () => [info(tennisStatus)],
  getCricketSnapshot: async () => snapshot(),
  getTossSnapshot: async () => snapshot(),
  getTennisSnapshot: async () => snapshot(),
  getSessionTrades: async () => ({ trades: [] }),
  getCrexDetail: () => ({ scorecard: {} }),
});
stub('../services/providerTotalStore', { getDefaultProviderTotalStore: () => ({ attach: async value => value }) });
stub('../services/crexService', {});
const { getMatchBundlePayload, attachMatchMeta } = require('../services/matchPayloadService');
const user = plan => ({ role: 'user', subPlanSlug: plan, subStatus: 'active', subExpiresAt: '2099-01-01' });

test('live bundles enforce Lite and Pro permissions', async () => {
  for (const sport of ['cricket', 'toss', 'session']) {
    assert.equal((await getMatchBundlePayload('access-test', user('free'), sport)).code, 'SUBSCRIPTION_REQUIRED');
    assert.ok((await getMatchBundlePayload('access-test', user('lite'), sport)).cricket);
  }
  assert.equal((await getMatchBundlePayload('access-test', user('lite'), 'tennis')).code, 'SUBSCRIPTION_REQUIRED');
  assert.ok((await getMatchBundlePayload('access-test', user('pro'), 'tennis')).cricket);
});

test('a completed toss does not unlock a live cricket match or its session data', async () => {
  tossStatus = 'completed';
  assert.equal((await getMatchBundlePayload('access-test', user('free'), 'cricket')).code, 'SUBSCRIPTION_REQUIRED');
  assert.equal((await getMatchBundlePayload('access-test', null, 'cricket')).error, 'login_required');
  const toss = await getMatchBundlePayload('access-test', null, 'toss');
  assert.ok(toss.toss);
  assert.equal(toss.cricket, null);
  assert.equal(toss.session, null);
  assert.equal(toss.crex, null);
});

test('completed cricket and tennis details stay available to guests and non-subscribers', async () => {
  cricketStatus = tennisStatus = 'completed';
  for (const viewer of [null, user('free'), user('lite')]) {
    assert.ok((await getMatchBundlePayload('access-test', viewer, 'cricket')).cricket);
    assert.ok((await getMatchBundlePayload('access-test', viewer, 'tennis')).cricket);
  }
});

test('match payload replaces stale picks with the current cricket rule and respects scorecard closure', () => {
  const raw = {
    ...snapshot(),
    preMatchPnl: { team1: -500, team2: 300 },
    inPlayPnl: { team1: 200, team2: -100 },
    aiPrediction: { winner: 'A' },
    leagueFormula: { id: 'high-stake', winner: 'A', locked: true },
  };
  const payload = (competitionName, crex) =>
    attachMatchMeta(raw, { ...info('live'), competitionName, inPlay: true }, false, crex);
  assert.equal(payload('WBBL').aiPrediction.winner, 'B');
  assert.equal(payload('BBL').aiPrediction.winner, 'A');
  assert.equal(payload('ILT20').leagueFormula.id, 'pnl-negative-to-positive');
  assert.equal(payload('South Africa T20 Challenge').aiPrediction.winner, 'A');
  assert.equal(payload('South Africa T20 Challenge').leagueFormula.id, 'pnl-positive-difference');
  assert.equal(payload('New Challenger').aiPrediction, undefined);
  const closed = payload('WBBL', { status: 'completed', statusText:'A won by 3 runs' });
  assert.equal(closed.aiPrediction.winner, 'B');
  assert.equal(closed.aiPrediction.inputTiming, 'saved-period-pnl');
  assert.equal(closed.leagueFormula.locked, false);
  assert.equal(raw.aiPrediction.winner, 'A');
  assert.equal(raw.leagueFormula.id, 'high-stake');
});

test('a recorded rule pick survives match closure and a conflicting scorecard in the API', () => {
  const { captureCricketPick } = require('../shared/leaguePnlRules.mjs');
  const opening = { ...info('live'), ...snapshot(), competitionName: 'BBL', preMatchPnl:{team1:-4,team2:3}, inPlayPnl: { team1:45, team2:20 } };
  const firstCricketPrediction = captureCricketPick(opening);
  const payload = attachMatchMeta({ ...opening, firstCricketPrediction, inPlayPnl: { team1:-450, team2:-20 } },
    info('completed'), false, { statusText:'B won by 5 wickets' });
  assert.equal(payload.aiPrediction.winner, 'A');
  assert.equal(payload.aiPrediction.lockedAt, firstCricketPrediction.lockedAt);
  assert.equal(payload.leagueFormula.locked, true);
  assert.equal(payload.leagueFormula.winner, 'A');
});

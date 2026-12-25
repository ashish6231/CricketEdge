const test = require('node:test');
const assert = require('node:assert/strict');
const { createFirstCricketPredictionStore } = require('../services/firstCricketPrediction');
const { evaluateLeaguePnl, leaguePnlRules, recordedCricketPick } = require('../shared/leaguePnlRules.mjs');
const { needsOpeningPoll } = require('../utils/snapshotPolling');

const live = {
  status: 'live', inPlay: true, competitionName: 'International Twenty20 Matches',
  teamNames: ['India', 'Sri Lanka'],
  preMatchPnl: { team1: -500, team2: 300 }, inPlayPnl: { team1: 200, team2: -100 },
};
const flipped = { ...live, inPlayPnl: { team1: -650, team2: 550 } };
// India has negative pre-match P&L and positive in-play P&L in this fixture.
function expectedWinner(rule) {
  if (rule.preMatchOnly) return rule.direction === 'profit' ? 'Sri Lanka' : 'India';
  return rule.direction === 'profit' ? 'India' : 'Sri Lanka';
}
const info = { matchId: '123', now: 1797906600000 };
function storage() {
  const rows = new Map();
  return {
    rows,
    async createMany({ data:[row], skipDuplicates }) {
      assert.equal(skipDuplicates, true);
      if (rows.has(row.key)) return { count:0 };
      rows.set(row.key, structuredClone(row));
      return { count:1 };
    },
    async findUnique({ where }) { return rows.get(where.key) || null; },
  };
}

test('all configured directions freeze their first valid signal through changes and closure', async () => {
  const db = storage();
  const store = createFirstCricketPredictionStore(db);
  for (const rule of leaguePnlRules) {
    const fixture = { ...live, competitionName: rule.league, inPlayPnl: rule.preMatchOnly ? null : live.inPlayPnl };
    const options = { ...info, matchId: rule.key };
    const opening = await store.attach(fixture, options);
    const first = opening.firstCricketPrediction;
    if (!rule.direction) {
      assert.equal(first, null, rule.league);
      continue;
    }
    assert.equal(first.winner, expectedWinner(rule), rule.league);
    const changed = { ...fixture, preMatchPnl: live.inPlayPnl, inPlayPnl: live.preMatchPnl };
    assert.notEqual(evaluateLeaguePnl(changed).prediction.winner, first.winner);
    const later = await store.attach(changed, { ...options, now: info.now + 1000 });
    assert.deepEqual(later.firstCricketPrediction, first);
    const final = await createFirstCricketPredictionStore(db).attach({
      ...changed, status: 'verified', actualWinner: 'Sri Lanka', aiPrediction: { winner: 'Sri Lanka' },
    }, options);
    assert.deepEqual(evaluateLeaguePnl(final).prediction, first);
  }
  assert.equal(db.rows.size, leaguePnlRules.filter(rule => rule.direction).length);
  assert.ok([...db.rows.values()].every(row => row.isPublic === false));
});

test('wait for valid live readings and recover the same pick after reconnect and team swap', async () => {
  const db = storage();
  const store = createFirstCricketPredictionStore(db);
  for (const fields of [{ status:'upcoming' }, { _seeded:true }, { preMatchPnl:null }, { inPlayPnl:null },
    { inPlayPnl:{team1:1,team2:1} }, { sport:'tennis' }]) {
    assert.equal((await store.attach({ ...live, ...fields }, info)).firstCricketPrediction, null);
  }
  assert.equal(db.rows.size, 0);
  const [first, second] = await Promise.all([store.attach(live, info), store.attach(flipped, info)]);
  const lock = first.firstCricketPrediction;
  assert.equal(lock.winner, 'India');
  assert.equal(lock.lockedAt, info.now);
  assert.deepEqual(second.firstCricketPrediction, lock);
  const restart = createFirstCricketPredictionStore(db);
  const collision = await restart.attach(flipped, info);
  assert.deepEqual(collision.firstCricketPrediction, lock);
  const swapped = await restart.attach({ ...live, teamNames:['Sri Lanka','The Draw','India'], inPlayPnl:null }, info);
  assert.equal(swapped.firstCricketPrediction.winnerIdx, 2);
  assert.equal(swapped.firstCricketPrediction.winner, 'India');
  for (const fields of [{ matchId:'other' }, { teamNames:['India','England'] }, { competitionName:'WBBL' }]) {
    assert.equal(recordedCricketPick({ ...first, ...fields }), null);
  }
});

test('final data cannot create a prediction even if a market still says live', async () => {
  const db = storage();
  for (const extra of [
    { crex: { statusText:'India won by 5 wickets' } }, { crex:{ scorecard:{ statusEquation:'IND Won by 5 wickets' } } },
    { crex:{ runningBall:{ outcomeText:'Match Ended' } } }, { matchInfo:{status:'verified'} },
    { raw:{status:'pending'} }, { matchInfo:{crex:{status:'completed'}}, crex:{status:'live'} },
  ]) {
    const store = createFirstCricketPredictionStore(db);
    const result = await store.attach(live, { ...info, ...extra });
    assert.equal(evaluateLeaguePnl(result).prediction, null);
    assert.equal((await store.attach(live, info)).firstCricketPrediction, null);
  }
  assert.equal(db.rows.size, 0);
});

test('failed write retains the original live observation for a later retry', async t => {
  const db = storage();
  t.mock.method(console, 'warn', () => {});
  const store = createFirstCricketPredictionStore(db);
  const create = db.createMany;
  db.createMany = async () => { throw new Error('offline'); };
  const first = await store.attach(live, info);
  db.createMany = create;
  const final = await store.attach({ ...flipped, status:'completed' }, { ...info, now: info.now + 20000 });
  assert.equal(db.rows.size, 1);
  assert.deepEqual(first.firstCricketPrediction, final.firstCricketPrediction);
  assert.equal(final.firstCricketPrediction.winner, 'India');
});

test('opening polls run without viewers, stop after a lock and skip finished or inactive leagues', () => {
  const upcoming = { status:'upcoming', competitionName:'BBL', startTime:info.now };
  assert.equal(needsOpeningPoll(upcoming, null, info.now - 100000), true);
  assert.equal(needsOpeningPoll(upcoming, null, info.now - 500000), false);
  assert.equal(needsOpeningPoll(live, upcoming), true);
  assert.equal(needsOpeningPoll(live, { firstCricketPrediction:{} }), false);
  assert.equal(needsOpeningPoll({ ...live, crex:{statusText:'India won by 5 wickets'} }), false);
  assert.equal(needsOpeningPoll({ ...live, competitionName:'Unknown' }), false);
});

test('a late worker picks immediately on complete live data and restores that pick after restart', async () => {
  const db = storage();
  const match = { ...live, startTime:info.now };
  const later = { ...info, now: info.now + 3600000 };
  const store = createFirstCricketPredictionStore(db);
  const waiting = await store.attach({ ...match, preMatchPnl: null, inPlayPnl: { team1: 30, team2: 20 } }, later);
  assert.equal(waiting.firstCricketPrediction, null);
  const initial = await store.attach(match, later);
  assert.equal(initial.firstCricketPrediction.winner, 'India');
  assert.equal(initial.firstCricketPrediction.lockedAt, later.now);
  const restart = createFirstCricketPredictionStore(db);
  const after = await restart.attach({ ...flipped, startTime:info.now }, { ...later, now:later.now + 10000 });
  assert.deepEqual(after.firstCricketPrediction, initial.firstCricketPrediction);
});

test('each active league can display its saved periods without creating a live lock or using a result', async () => {
  const db = storage();
  const store = createFirstCricketPredictionStore(db);
  for (const rule of leaguePnlRules) {
    const expected = expectedWinner(rule);
    const fixture = { ...live, competitionName:rule.league, status:'completed', inPlay:false,
      actualWinner: expected === 'India' ? 'Sri Lanka' : 'India', missedPredictionStart:true };
    const snapshot = await store.attach(fixture, { matchId:rule.key });
    assert.equal(snapshot.firstCricketPrediction, null);
    const view = evaluateLeaguePnl(snapshot, { forCard:true });
    if (!rule.direction) {
      assert.equal(view.prediction, null);
      continue;
    }
    assert.equal(view.prediction.winner, expected, rule.league);
    assert.equal(view.prediction.inputTiming, 'saved-period-pnl');
    assert.equal(view.prediction.lockedAt, undefined);
    assert.equal(evaluateLeaguePnl({ ...snapshot, preMatchPnl:null }, { forCard:true }).prediction, null);
    const preOnly = evaluateLeaguePnl({ ...snapshot, inPlayPnl:null }, { forCard:true });
    assert.equal(preOnly.prediction?.winner, rule.preMatchOnly ? expected : undefined, rule.league);
  }
  assert.equal(db.rows.size, 0);
});

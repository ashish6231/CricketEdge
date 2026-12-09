const test = require('node:test');
const assert = require('node:assert/strict');
const { parseMatch } = require('../studio/scoring');
const { getFilters, filterHistory, playerStats, venueStats } = require('../studio/analytics');
const { historyPreset, refreshDue } = require('../studio/jobs');
const { studioAvailable } = require('../studio/config');
const { cachedFixtureInfo } = require('../studio/fixtures');
const { venueLocation } = require('../studio/venues');
const { forecastForTime } = require('../studio/weather');
const { createExpertAnalysis } = require('../studio/expertAnalysis');
const { predictWinner } = require('../studio/winnerPrediction');
const { matchFromSchedule, squadsFromMatch, refreshCricbuzzFixture } = require('../studio/cricbuzz');

const a = 'a1', b = 'b2', c = 'c3';
const delivery = (runs, extras = {}, wickets) => ({
  batter: 'A', non_striker: 'B', bowler: 'C',
  runs: { batter: runs, total: runs + Object.values(extras).reduce((n, x) => n + x, 0) },
  extras, ...(wickets ? { wickets } : {}),
});

function sampleMatch() {
  return parseMatch('10001', Buffer.from(JSON.stringify({
    meta: { revision: 1, data_version: '1.3.0' },
    info: {
      match_type: 'T20', team_type: 'international', gender: 'female', balls_per_over: 6, overs: 20,
      teams: ['First', 'Second'], dates: ['2025-06-20'], players: { First: ['A', 'B', 'D'], Second: ['C'] },
      registry: { people: { A: a, B: b, C: c, D: 'd4' } },
      outcome: { winner: 'Second', method: 'D/L' },
    },
    innings: [
      { team: 'First', overs: [{ over: 0, deliveries: [
        delivery(0, { wides: 1 }),
        delivery(4, { noballs: 1 }),
        delivery(0, { legbyes: 1 }, [{ player_out: 'B', kind: 'run out', fielders: [{ substitute: true }] }]),
        delivery(0, {}, [{ player_out: 'A', kind: 'bowled' }]),
      ] }] },
      { team: 'Second', target: { overs: 8 }, overs: [] },
      { team: 'First', super_over: true, overs: [{ over: 0, deliveries: [delivery(6)] }] },
    ],
  })));
}

test('Studio scores wides, no-balls, leg byes, run-outs, unknown fielders and super overs', () => {
  const { match, parsed } = sampleMatch();
  assert.equal(match.format, 'T20I');
  assert.equal(parsed[0].deliveries[2].wickets[0].fielders[0].player, null);
  const innings = match.summary.innings[0];
  assert.equal(innings.runs, 7);
  assert.equal(innings.legalBalls, 2);
  assert.equal(innings.batting[a].balls, 3);
  assert.equal(innings.batting[b].dismissal, 'run out');
  assert.equal(innings.batting.d4, undefined);
  assert.equal(innings.bowling[c].balls, 2);
  assert.equal(innings.bowling[c].runs, 6);
  assert.equal(innings.bowling[c].wickets, 1);
  assert.equal(innings.pairs[0].outs, 1);
  assert.equal(playerStats([match], { key: a }).batting.runs, 4);
  assert.equal(playerStats([match], { key: 'd4' }).batting, null);
  assert.equal(venueStats([match]).averageFirst, null);
  assert.equal(venueStats([match]).shortened, 1);
});

test('Studio does not mix format and gender or use historical results on the fixture date', () => {
  const date = new Date('2026-12-08T16:00:00Z');
  const query = filterHistory({ startAt: date, format: 'T20I', gender: 'male' }, getFilters({ to: '2026-12-09' }));
  assert.equal(query.format, 'T20I');
  assert.equal(query.gender, 'male');
  assert.equal(query.playedOn.lt.toISOString(), '2026-12-08T00:00:00.000Z');
  assert.equal(filterHistory({ startAt: date, format: 'T20I' }, getFilters()), null);
  assert.throws(() => getFilters({ from: '2026-02-30' }), { status: 400 });
  assert.throws(() => getFilters({ limit: 60 }), { status: 400 });
});

test('History sync and fixture refresh use scheduled times without rebuilding the same versions', () => {
  const previous = { successAt: new Date('2026-12-06T23:35:00Z') };
  assert.equal(historyPreset(new Date('2026-12-07T12:00:00Z'), previous, true), null);
  assert.equal(historyPreset(new Date('2026-12-07T23:35:00Z'), previous, true), 'daily');
  const fixture = { startAt: new Date('2026-12-10T15:00:00Z'), status: 'scheduled', inputRevision: 1 };
  const report = { generatedAt: new Date('2026-12-09T18:00:00Z'), inputRevision: 1 };
  assert.equal(refreshDue(fixture, report, +new Date('2026-12-10T10:00:00Z')), false);
  assert.equal(refreshDue(fixture, report, +new Date('2026-12-10T12:05:00Z')), true);
  assert.equal(refreshDue({ ...fixture, inputRevision: 2 }, report, +new Date('2026-12-10T10:00:00Z')), true);
});

test('Studio defaults to loopback databases and remote databases require explicit enablement', () => {
  assert.equal(studioAvailable({ DATABASE_URL: 'mysql://127.0.0.1/studio' }), true);
  assert.equal(studioAvailable({ DATABASE_URL: 'mysql://database.example/studio' }), false);
  assert.equal(studioAvailable({ DATABASE_URL: 'mysql://database.example/studio', STUDIO_ENABLED: 'true' }), true);
});

test('Studio uses the venue of the matched fixture and rejects an earlier meeting', () => {
  const startAt = new Date('2026-12-08T14:30:00Z');
  const venue = 'Dubai International Cricket Stadium, Dubai';
  assert.equal(cachedFixtureInfo({ venue, matched: true, startTime: +startAt / 1000 }, startAt).venue, venue);
  assert.equal(cachedFixtureInfo({ venue, matched: true, startTime: +startAt - 86_400_000 }, startAt), null);
  assert.equal(cachedFixtureInfo({ venue, matched: false, startTime: +startAt }, startAt), null);
  assert.equal(venueLocation(venue).latitude, 25.04667);
  assert.equal(venueLocation('Windsor Park'), null);
});

test('Forecast selection allows a nearby new forecast slot and rejects a distant one', () => {
  const time = Date.parse('2026-12-09T00:00:00Z');
  const entry = { time: new Date(time).toISOString(), data: { instant: { details: {} }, next_1_hours: {} } };
  assert.equal(forecastForTime([entry], time - 30 * 60_000).at, entry);
  assert.equal(forecastForTime([entry], time + 20 * 60_000).at, entry);
  assert.equal(forecastForTime([entry], time + 60 * 60_000), null);
  assert.equal(forecastForTime([entry], time - 3_600_001), null);
});

test('Expert Analysis combines available factors and keeps unsupported evidence explicit', () => {
  const report = {
    match: { teamA: 'First', teamB: 'Second', venue: 'Ground' },
    venueAnalysis: { averageFirst: 160, eligible: 20, sample: { count: 20 }, chaseWins: 13, decisive: 20, chaseRate: 65, toss: { field: 15, bat: 5 } },
    weather: { time: new Date().toISOString(), status: 'available', temperature: 26, humidity: 80, precipitation: 2, periodHours: 1, dewPossibility: true },
    teamAnalysis: [ { team: 'First', recent: [{ result: 'win' }] }, { team: 'Second', recent: [{ result: 'loss' }] } ],
    lineups: { status: 'confirmed', teamA: [{ name: 'A' }], teamB: [{ name: 'B' }] },
    matchups: [{ batter: 'A', bowler: 'B', sample: { runs: 25, balls: 22, outs: 1 } }],
  };
  const analysis = createExpertAnalysis(report);
  assert.equal(analysis.factors.length, 6);
  assert.match(analysis.headline, /rain/i);
  assert.match(analysis.factors.find(f => f.id === 'players').text, /25 runs off 22 balls/);
  assert.equal(analysis.factors.find(f => f.id === 'head').grade, 'missing');
  assert.equal(analysis.factors.find(f => f.id === 'form').grade, 'limited');
});

test('Winner pick combines results, ground scoring and roles, and adjusts confidence for rain', () => {
  const recent = result => Array.from({ length: 5 }, () => ({ result }));
  const report = {
    match: { teamA: 'First', teamB: 'Second', format: 'T20', gender: 'female', status: 'scheduled' },
    teamAnalysis: [
      { recent: recent('win'), battingInnings: 5, bowlingInnings: 5, runRate: 9, concededRate: 7,
        venueWins: 4, venueDecisive: 5, chaseWins: 5, chaseMatches: 6, defendingWins: 4, defendingMatches: 5 },
      { recent: recent('loss'), battingInnings: 5, bowlingInnings: 5, runRate: 7, concededRate: 9,
        venueWins: 1, venueDecisive: 5, chaseWins: 2, chaseMatches: 6, defendingWins: 1, defendingMatches: 5 },
    ],
    venueAnalysis: { averageFirst: 155, eligible: 20, decisive: 20, chaseWins: 14 },
    overview: { h2h: { winA: 4, winB: 1 } },
  };
  const pick = predictWinner(report);
  assert.equal(pick.winner, 'First');
  assert.equal(pick.confidence, 'High');
  assert.ok(pick.reasons.includes('Scoring and venue record'));
  const wet = predictWinner({ ...report, weather: { status: 'available', precipitation: 3.2 } });
  assert.equal(wet.winner, 'First');
  assert.equal(wet.confidence, 'Moderate');
  const reversed = predictWinner({ ...report, match: { ...report.match, teamA: 'Second', teamB: 'First' },
    teamAnalysis: [...report.teamAnalysis].reverse(), overview: { h2h: { winA: 1, winB: 4 } } });
  assert.deepEqual(reversed, pick);
});

test('Winner pick can use verified lineups and leaves balanced or insufficient reports unpicked', () => {
  const match = { teamA: 'First', teamB: 'Second', format: 'T20I', gender: 'male', status: 'live' };
  const report = { match, teamAnalysis: [{}, {}] };
  assert.equal(predictWinner(report).winner, null);
  const balanced = { ...report, overview: { h2h: { winA: 2, winB: 2 } } };
  assert.match(predictWinner(balanced).reason, /balanced/);
  const samples = [
    { batterSide: 'teamA', sample: { balls: 50, runs: 70, outs: 0 } },
    { batterSide: 'teamB', sample: { balls: 60, runs: 40, outs: 2 } },
  ];
  const lineup = { ...balanced, lineups: { status: 'confirmed' }, matchups: samples };
  assert.equal(predictWinner(lineup).winner, 'First');
  assert.deepEqual(predictWinner(lineup).reasons, ['Lineups and matchups']);
  assert.equal(predictWinner({ ...lineup, lineups: { status: 'probable' } }).winner, null);
  assert.equal(predictWinner({ ...lineup, match: { ...match, format: 'ODI' } }).winner, null);
});

test('Cricbuzz fallback matches both teams and start time and keeps squad and XI status separate', () => {
  const startAt = new Date('2026-12-09T14:30:00Z');
  const fixture = { teamA: 'Sharjah Warriors', teamB: 'Abu Dhabi Knight Riders', gender: 'male', format: 'T20', startAt };
  const matchInfo = {
    matchId: 41881, matchFormat: 'T20', startDate: String(+startAt),
    team1: { teamName: 'Abu Dhabi Knight Riders' }, team2: { teamName: 'Sharjah Warriorz' },
  };
  const schedule = (...rows) => ({ typeMatches: [{ matchType: 'League', seriesMatches: [{
    seriesAdWrapper: { seriesName: 'ILT20', matches: rows.map(item => ({ matchInfo: item })) },
  }] }] });
  const match = matchFromSchedule(schedule(matchInfo), fixture);
  assert.equal(match.matchId, 41881);
  assert.equal(matchFromSchedule(schedule(matchInfo, { ...matchInfo, matchId: 41882 }), fixture), null);
  assert.equal(matchFromSchedule(schedule({ ...matchInfo, matchFormat: 'ODI' }), fixture), null);
  assert.equal(matchFromSchedule(schedule({ ...matchInfo, startDate: String(+startAt + 12 * 3600_000) }), fixture), null);

  const group = (category, prefix, count = 11) => ({ category, player: Array.from({ length: count }, (_, i) => ({ name: prefix + (i + 1) })) });
  const team1 = { players: [group('playing XI', 'Abu Dhabi '), group('bench', 'Reserve ', 2)] };
  const team2 = { players: [group('Playing XI', 'Sharjah ')] };
  const xi = squadsFromMatch({ team1, team2 }, match, fixture);
  assert.equal(xi.status, 'confirmed');
  assert.equal(xi.teamA[0].name, 'Sharjah 1');
  assert.equal(xi.teamB.length, 11);
  const squad = squadsFromMatch({ team1, team2: { players: [group('Squad', 'Sharjah ')] } }, match, fixture);
  assert.equal(squad.status, 'probable');
  assert.equal(squad.teamB.length, 13);
});

test('Cricbuzz series fallback imports season squads and fills missing venue from the matched fixture', async t => {
  const key = process.env.CRICBUZZ_RAPIDAPI_KEY;
  process.env.CRICBUZZ_RAPIDAPI_KEY = 'test-key';
  t.after(() => {
    if (key === undefined) delete process.env.CRICBUZZ_RAPIDAPI_KEY;
    else process.env.CRICBUZZ_RAPIDAPI_KEY = key;
  });
  const fixture = {
    id: 'fixture', provider: 'cricedge', inputRevision: 1, status: 'scheduled', teamA: 'West Indies W', teamB: 'Pakistan W',
    startAt: new Date(Date.now() + 60 * 60_000), gender: 'female', format: 'T20I',
  };
  const match = { matchId: 654, seriesId: 321, startDate: +fixture.startAt, matchFormat: 'T20',
    team1: { teamId: 1, teamName: 'West Indies Women' }, team2: { teamId: 2, teamName: 'Pakistan Women' },
    venueInfo: { ground: 'Windsor Park', city: 'Roseau' },
  };
  const payloads = new Map([
    ['/matches/v1/upcoming', { typeMatches: [{ matchType: 'Women', seriesMatches: [{ seriesAdWrapper: { matches: [{ matchInfo: match }] } }] }] }],
    ['/series/v1/321/squads', { squads: [{ isHeader: true, squadType: 'ODI' }, { teamId: 2, squadId: 88 },
      { isHeader: true, squadType: 'T20I' }, { teamId: 1, squadId: 90 }, { teamId: 2, squadId: 91 }] }],
    ['/series/v1/321/squads/90', { player: [{ name: 'BATTERS', isHeader: true }, { name: 'West Indies Player' }] }],
    ['/series/v1/321/squads/91', { player: [{ name: 'Pakistan Player' }] }],
  ]);
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.headers['x-rapidapi-key'], 'test-key');
    const path = new URL(url).pathname;
    return path === '/mcenter/v1/654/teams' ? new Response(null, { status: 204 }) : Response.json(payloads.get(path));
  });
  let updated;
  const prisma = { studioFixture: {
    updateMany: async ({ where, data }) => { assert.equal(where.inputRevision, 1); updated = data; },
    findUnique: async () => ({ ...fixture, ...updated }),
  } };
  const enriched = await refreshCricbuzzFixture(prisma, fixture);
  assert.equal(enriched.venue, 'Windsor Park, Roseau');
  assert.equal(enriched.lineups.scope, 'series');
  assert.equal(enriched.lineups.status, 'probable');
  assert.deepEqual(enriched.lineups.teamA, [{ name: 'West Indies Player' }]);
  assert.deepEqual(enriched.lineups.teamB, [{ name: 'Pakistan Player' }]);
});

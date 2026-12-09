const { createHash } = require('node:crypto');

const credited = new Set(['bowled', 'caught', 'caught and bowled', 'lbw', 'stumped', 'hit wicket']);
const notDismissed = new Set(['retired hurt', 'retired not out', 'absent hurt']);
const phases = ['powerplay', 'middle', 'death'];

function labelKey(label) {
  return String(label || '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
}

function venueKey(venue, city) {
  return venue ? 'name:' + createHash('sha256').update(labelKey(venue) + '\n' + labelKey(city)).digest('hex') : null;
}

function deliveryPhase(over, ball, powers, standard) {
  const position = over * 10 + ball;
  if (powers.some(power => power.type === 'mandatory' &&
    position >= Math.round(power.from * 10) && position <= Math.round(power.to * 10))) return 'powerplay';
  if (!standard) return null;
  if (over >= 15) return 'death';
  return !powers.length && over < 6 ? 'powerplay' : 'middle';
}

function blankBatting(name, position) {
  return { name, position, runs: 0, balls: 0, dots: 0, fours: 0, sixes: 0, dismissal: null, phases: {} };
}

function blankBowling(name) {
  return { name, balls: 0, runs: 0, wickets: 0, dots: 0, boundaries: 0, wides: 0, noBalls: 0, phases: {} };
}

function summarizeInnings(deliveries, names, penaltyRuns, team, superOver) {
  const bat = new Map();
  const bowl = new Map();
  const pairs = new Map();
  const phaseStats = {};
  let runs = penaltyRuns;
  let legalBalls = 0;
  let wickets = 0;
  const batter = key => {
    if (!bat.has(key)) bat.set(key, blankBatting(names.get(key), bat.size + 1));
    return bat.get(key);
  };
  for (const d of deliveries) {
    const striker = batter(d.batter);
    batter(d.nonStriker);
    if (!bowl.has(d.bowler)) bowl.set(d.bowler, blankBowling(names.get(d.bowler)));
    const bowler = bowl.get(d.bowler);
    const charged = d.runs + d.wides + d.noBalls;
    const dot = Number(d.legal && d.total === 0);
    const pairKey = d.batter + '/' + d.bowler;
    if (!pairs.has(pairKey)) {
      pairs.set(pairKey, { batter: d.batter, bowler: d.bowler, runs: 0, balls: 0, outs: 0, boundaries: 0, dots: 0 });
    }
    const pair = pairs.get(pairKey);
    runs += d.total;
    legalBalls += Number(d.legal);
    striker.runs += d.runs;
    striker.balls += Number(d.faced);
    striker.dots += Number(d.faced && d.runs === 0);
    striker.fours += Number(d.boundary && d.runs === 4);
    striker.sixes += Number(d.boundary && d.runs === 6);
    bowler.balls += Number(d.legal);
    bowler.runs += charged;
    bowler.wides += d.wides;
    bowler.noBalls += d.noBalls;
    bowler.dots += dot;
    bowler.boundaries += Number(d.boundary);
    pair.runs += d.runs;
    pair.balls += Number(d.faced);
    pair.boundaries += Number(d.boundary);
    pair.dots += Number(d.faced && d.runs === 0);
    const dismissed = d.wickets.filter(w => w.dismissal);
    const creditedWickets = d.wickets.filter(w => w.credited);
    for (const w of dismissed) batter(w.player).dismissal = w.kind;
    for (const w of creditedWickets) if (w.player === d.batter) pair.outs++;
    wickets += dismissed.length;
    bowler.wickets += creditedWickets.length;
    if (d.phase) {
      const phase = phaseStats[d.phase] ??= { runs: 0, balls: 0, wickets: 0, dots: 0, boundaries: 0 };
      phase.runs += d.total;
      phase.balls += Number(d.legal);
      phase.wickets += dismissed.length;
      phase.dots += dot;
      phase.boundaries += Number(d.boundary && d.legal);
      const bp = striker.phases[d.phase] ??= { runs: 0, balls: 0, outs: 0 };
      bp.runs += d.runs;
      bp.balls += Number(d.faced);
      for (const w of dismissed) {
        const wp = batter(w.player).phases[d.phase] ??= { runs: 0, balls: 0, outs: 0 };
        wp.outs++;
      }
      const bw = bowler.phases[d.phase] ??= { runs: 0, balls: 0, wickets: 0 };
      bw.runs += charged;
      bw.balls += Number(d.legal);
      bw.wickets += creditedWickets.length;
    }
  }
  return {
    team, superOver, runs, legalBalls, wickets, phases: phaseStats,
    batting: Object.fromEntries(bat), bowling: Object.fromEntries(bowl), pairs: [...pairs.values()],
  };
}

function parseMatch(id, bytes) {
  const { meta, info, innings } = JSON.parse(bytes);
  if (!info || !meta || !Array.isArray(innings) || !Array.isArray(info.teams) || info.teams.length !== 2) {
    throw new Error('Invalid Cricsheet match');
  }
  if (!['T20', 'T20I'].includes(info.match_type)) return null;
  if (!['male', 'female'].includes(info.gender) || info.balls_per_over !== 6) return null;
  const format = info.match_type === 'T20I' || info.team_type === 'international' ? 'T20I' : 'T20';
  const playedOn = new Date(info.dates?.[0] + 'T00:00:00.000Z');
  if (Number.isNaN(+playedOn)) throw new Error('Invalid match date');
  const playerKeys = info.registry?.people || {};
  const names = new Map();
  function playerKey(name) {
    if (typeof name !== 'string' || !name) throw new Error('Missing player name');
    // Without a registry ID, this name can only identify a player within this match.
    const key = playerKeys[name] || 'local:' + id + ':' + createHash('sha256').update(name).digest('hex').slice(0, 25);
    names.set(key, name);
    return key;
  }
  const appearances = new Map();
  for (const team of info.teams) {
    for (const name of info.players?.[team] || []) {
      const key = playerKey(name);
      appearances.set(key, { playerKey: key, name, team });
    }
  }
  const stats = [];
  const overLimit = Number(info.overs);
  const outcome = info.outcome || {};
  const parsed = innings.map((item, index) => {
    if (!info.teams.includes(item.team) || !Array.isArray(item.overs)) throw new Error('Invalid innings');
    const powers = item.powerplays || [];
    const superOver = Boolean(item.super_over);
    const standard = !superOver && overLimit === 20 && (!item.target?.overs || item.target.overs === 20);
    const penaltyRuns = (item.penalty_runs?.pre || 0) + (item.penalty_runs?.post || 0);
    let sequence = 0;
    const deliveries = item.overs.flatMap(over => over.deliveries.map((d, ballIndex) => {
      const batter = playerKey(d.batter);
      const bowler = playerKey(d.bowler);
      const nonStriker = playerKey(d.non_striker);
      const bowlingTeam = info.teams.find(team => team !== item.team);
      for (const [key, team] of [[batter, item.team], [nonStriker, item.team], [bowler, bowlingTeam]]) {
        if (!appearances.has(key)) appearances.set(key, { playerKey: key, name: names.get(key), team });
      }
      const extras = d.extras || {};
      const { batter: runs, total, non_boundary: nonBoundary } = d.runs;
      const wides = extras.wides || 0;
      const noBalls = extras.noballs || 0;
      const byes = extras.byes || 0;
      const legByes = extras.legbyes || 0;
      const penalties = extras.penalty || 0;
      if (![runs, total, wides, noBalls, byes, legByes, penalties].every(n => Number.isInteger(n) && n >= 0)
        || runs + wides + noBalls + byes + legByes + penalties !== total) throw new Error('Delivery runs do not reconcile');
      const wickets = (d.wickets || []).map(w => ({
        player: playerKey(w.player_out), kind: w.kind, dismissal: !notDismissed.has(w.kind),
        credited: credited.has(w.kind),
        fielders: (w.fielders || []).map(f => ({ player: f.name ? playerKey(f.name) : null, substitute: Boolean(f.substitute) })),
      }));
      return {
        sequence: ++sequence, over: over.over, ball: ballIndex + 1, batter, bowler, nonStriker,
        runs, total, wides, noBalls, byes, legByes, penalties, legal: !wides && !noBalls, faced: !wides,
        phase: deliveryPhase(over.over, ballIndex + 1, powers, standard),
        boundary: !nonBoundary && (runs === 4 || runs === 6), wickets,
      };
    }));
    stats.push(summarizeInnings(deliveries, names, penaltyRuns, item.team, superOver));
    return { number: index + 1, team: item.team, superOver, penaltyRuns, powers, deliveries };
  });
  const venue = info.venue || null;
  return {
    match: {
      id, revision: Number(meta.revision) || 1, dataVersion: meta.data_version || 'unknown',
      fileHash: createHash('sha256').update(bytes).digest('hex'), playedOn, format, gender: info.gender,
      competition: info.event?.name || null, season: info.season == null ? null : String(info.season),
      venue, venueKey: info.registry?.venues?.[venue] || venueKey(venue, info.city),
      teamAKey: labelKey(info.teams[0]), teamBKey: labelKey(info.teams[1]),
      summary: {
        teams: info.teams, city: info.city || null, toss: info.toss || null, outcome,
        shortened: Boolean(overLimit !== 20 || outcome.method || innings.some(i => !i.super_over && i.target?.overs && i.target.overs < 20)),
        innings: stats,
      },
    },
    parsed,
    appearances: [...appearances.values()],
  };
}

module.exports = { parseMatch, phases, labelKey, venueKey, summarizeInnings, deliveryPhase };

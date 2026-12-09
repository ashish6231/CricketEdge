const { labelKey, phases } = require('./scoring');

const windows = new Set([5, 10, 20, 50]);
const formats = new Set(['T20', 'T20I']);
const genders = new Set(['male', 'female']);
const historyOrder = [{ playedOn: 'desc' }, { id: 'desc' }];

function ratio(numerator, denominator, scale = 1) {
  return denominator ? Number((numerator * scale / denominator).toFixed(2)) : null;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length ? (sorted[middle] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2 : null;
}

function day(value) {
  return value?.toISOString().slice(0, 10) || null;
}

function sample(rows) {
  const dates = rows.map(row => day(row.playedOn)).sort();
  return { count: rows.length, from: dates[0] || null, through: dates.at(-1) || null };
}

function getFilters(input = {}) {
  const limit = input.limit == null ? 20 : Number(input.limit);
  if (!windows.has(limit)) throw Object.assign(new Error('Use a sample of 5, 10, 20 or 50 matches.'), { status: 400 });
  function dateField(value) {
    if (value == null || value === '') return undefined;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw Object.assign(new Error('Use dates in YYYY-MM-DD format.'), { status: 400 });
    const date = new Date(value + 'T00:00:00Z');
    if (!Number.isFinite(+date) || day(date) !== value) throw Object.assign(new Error('Invalid date filter.'), { status: 400 });
    return date;
  }
  const from = dateField(input.from);
  const to = dateField(input.to);
  if (from && to && from > to) throw Object.assign(new Error('The start date must precede the end date.'), { status: 400 });
  for (const [name, allowed] of [['format', formats], ['gender', genders]]) {
    if (input[name] && !allowed.has(input[name])) throw Object.assign(new Error('Invalid ' + name + '.'), { status: 400 });
  }
  for (const key of ['competition', 'season']) {
    if (input[key] != null && (typeof input[key] !== 'string' || input[key].length > (key === 'season' ? 32 : 180))) {
      throw Object.assign(new Error('Invalid ' + key + '.'), { status: 400 });
    }
  }
  return { limit, from, to, format: input.format || undefined, gender: input.gender || undefined, competition: input.competition || undefined, season: input.season || undefined };
}

function filterHistory(fixture, filters) {
  const format = filters.format || fixture.format;
  const gender = filters.gender || fixture.gender;
  if (!formats.has(format) || !genders.has(gender)) return null;
  // Cricsheet records a match day. Exclude the target day because earlier start times are unknown.
  const cutoff = new Date(day(fixture.startAt) + 'T00:00:00Z');
  const lastDay = filters.to && new Date(+filters.to + 86_400_000);
  return {
    format, gender,
    playedOn: { lt: lastDay && lastDay < cutoff ? lastDay : cutoff, ...(filters.from ? { gte: filters.from } : {}) },
    ...(filters.competition ? { competition: filters.competition } : {}),
    ...(filters.season ? { season: filters.season } : {}),
  };
}

function regulation(row) {
  return row.summary.innings.filter(i => !i.superOver);
}

function resultOf(row, team) {
  const { outcome } = row.summary;
  if (outcome.result === 'tie') return 'tie';
  if (outcome.winner) return labelKey(outcome.winner) === labelKey(team) ? 'win' : 'loss';
  return 'no result';
}

function resultRow(row, team) {
  const { teams, outcome, shortened } = row.summary;
  return {
    id: row.id, date: day(row.playedOn), teams, venue: row.venue, competition: row.competition,
    scores: regulation(row).map(i => ({ team: i.team, runs: i.runs, wickets: i.wickets, balls: i.legalBalls })),
    result: team ? resultOf(row, team) : outcome.result || (outcome.winner ? 'decided' : 'no result'),
    winner: outcome.winner || outcome.eliminator || null, method: outcome.method || null, shortened,
  };
}

function summarizePhases(innings) {
  return phases.flatMap(phase => {
    const entries = innings.flatMap(i => i.phases[phase] ? [i.phases[phase]] : []);
    if (!entries.length) return [];
    const total = key => entries.reduce((sum, entry) => sum + (entry[key] || 0), 0);
    const balls = total('balls');
    return [{
      phase, innings: entries.length, balls, runs: total('runs'), wickets: total('wickets'), dots: total('dots'),
      boundaries: total('boundaries'), rate: ratio(total('runs'), balls, 6), boundaryRate: ratio(total('boundaries'), balls, 100),
    }];
  });
}

function venueStats(rows, styles = new Map()) {
  const eligible = rows.filter(row => !row.summary.shortened && regulation(row).length === 2);
  const first = eligible.map(row => regulation(row)[0].runs);
  const second = eligible.map(row => regulation(row)[1].runs);
  const decided = eligible.filter(row => row.summary.outcome.winner && row.summary.outcome.result !== 'tie');
  const chases = decided.filter(row => regulation(row)[1].team === row.summary.outcome.winner);
  const defended = decided.filter(row => regulation(row)[0].team === row.summary.outcome.winner);
  const bins = new Map();
  for (const runs of first) {
    const bucket = Math.floor(runs / 25) * 25;
    bins.set(bucket, (bins.get(bucket) || 0) + 1);
  }
  const bowlTypes = new Map();
  for (const row of eligible) {
    for (const innings of regulation(row)) {
      for (const [key, bowler] of Object.entries(innings.bowling)) {
        const type = styles.get(key)?.bowlingType || 'unknown';
        if (!bowlTypes.has(type)) bowlTypes.set(type, { type, balls: 0, runs: 0, wickets: 0 });
        const total = bowlTypes.get(type);
        total.balls += bowler.balls;
        total.runs += bowler.runs;
        total.wickets += bowler.wickets;
      }
    }
  }
  return {
    sample: sample(rows), eligible: eligible.length,
    averageFirst: ratio(first.reduce((a, b) => a + b, 0), first.length), medianFirst: median(first),
    averageSecond: ratio(second.reduce((a, b) => a + b, 0), second.length),
    highest: first.length ? Math.max(...first) : null, lowest: first.length ? Math.min(...first) : null,
    decisive: decided.length, chaseWins: chases.length, defendingWins: defended.length,
    highestChase: chases.length ? Math.max(...chases.map(row => regulation(row)[1].runs)) : null,
    lowestDefended: defended.length ? Math.min(...defended.map(row => regulation(row)[0].runs)) : null,
    chaseRate: ratio(chases.length, decided.length, 100),
    ties: rows.filter(row => row.summary.outcome.result === 'tie').length,
    noResults: rows.filter(row => !row.summary.outcome.winner && row.summary.outcome.result !== 'tie').length,
    shortened: rows.filter(row => row.summary.shortened).length,
    toss: Object.fromEntries(['bat', 'field'].map(action => [action, rows.filter(row => row.summary.toss?.decision === action).length])),
    phases: summarizePhases(eligible.flatMap(regulation)),
    bowling: [...bowlTypes.values()].map(b => ({ ...b, economy: ratio(b.runs, b.balls, 6), strikeRate: ratio(b.balls, b.wickets) })),
    distribution: [...bins].sort(([a], [b]) => a - b).map(([start, count]) => ({ range: start + '–' + (start + 24), count })),
    recent: rows.slice(0, 10).map(row => resultRow(row)),
  };
}

function teamStats(rows, team, venueId) {
  const totals = { win: 0, loss: 0, tie: 0, 'no result': 0 };
  for (const row of rows) totals[resultOf(row, team)]++;
  const isTeam = i => labelKey(i.team) === labelKey(team);
  const completed = rows.filter(row => !row.summary.shortened && regulation(row).length === 2);
  const all = completed.flatMap(regulation);
  const batting = all.filter(isTeam);
  const bowling = all.filter(i => !isTeam(i));
  const inningsRate = list => ratio(list.reduce((n, i) => n + i.runs, 0), list.reduce((n, i) => n + i.legalBalls, 0), 6);
  const hasResult = row => ['win', 'loss'].includes(resultOf(row, team));
  const venueDecisive = venueId ? rows.filter(row => row.venueKey === venueId && hasResult(row)) : [];
  const completedWithResult = completed.filter(hasResult);
  const chase = completedWithResult.filter(row => isTeam(regulation(row)[1]));
  const defend = completedWithResult.filter(row => isTeam(regulation(row)[0]));
  return {
    team, sample: sample(rows), totals, battingInnings: batting.length, bowlingInnings: bowling.length,
    averageTotal: ratio(batting.reduce((n, i) => n + i.runs, 0), batting.length),
    averageWicketsLost: ratio(batting.reduce((n, i) => n + i.wickets, 0), batting.length),
    runRate: inningsRate(batting), concededRate: inningsRate(bowling),
    bowlingEconomy: ratio(bowling.reduce((n, i) => n + Object.values(i.bowling).reduce((sum, b) => sum + b.runs, 0), 0), bowling.reduce((n, i) => n + i.legalBalls, 0), 6),
    venueSample: venueId ? rows.filter(row => row.venueKey === venueId).length : null,
    venueWins: venueId ? venueDecisive.filter(row => resultOf(row, team) === 'win').length : null,
    venueDecisive: venueId ? venueDecisive.length : null,
    defendingWins: defend.filter(row => resultOf(row, team) === 'win').length,
    defendingMatches: defend.length,
    chaseWins: chase.filter(row => resultOf(row, team) === 'win').length,
    chaseMatches: chase.length,
    battingPhases: summarizePhases(batting), bowlingPhases: summarizePhases(bowling),
    recent: rows.map(row => resultRow(row, team)),
  };
}

function playerStats(rows, player, fixture = {}, styles = new Map(), scopedRows = rows) {
  const scoped = new Set(scopedRows.map(row => row.id));
  const inContext = {
    venue: fixture.venueKey ? new Set(rows.filter(row => row.venueKey === fixture.venueKey).map(row => row.id)) : null,
    opposition: new Set(rows.filter(row => row.summary.teams.some(team => labelKey(team) !== labelKey(player.team) &&
      [fixture.teamA, fixture.teamB].some(other => labelKey(team) === labelKey(other)))).map(row => row.id)),
  };
  const batting = [], bowling = [];
  const matchupByType = new Map(), bowlingByHand = new Map();
  for (const row of rows) {
    if (!player.key) break;
    for (const i of regulation(row)) {
      const item = { id: row.id, date: day(row.playedOn), venue: row.venue, teams: row.summary.teams };
      if (i.batting[player.key]) batting.push({ ...item, ...i.batting[player.key] });
      if (i.bowling[player.key]) bowling.push({ ...item, ...i.bowling[player.key] });
      if (!scoped.has(row.id)) continue;
      for (const pair of i.pairs) {
        if (pair.batter === player.key) {
          const style = styles.get(pair.bowler);
          const group = style?.bowlingType ? [style.bowlingType, style.bowlingArm].filter(Boolean).join(' · ') : 'unknown';
          mergePair(matchupByType, group, pair);
        }
        if (pair.bowler === player.key) mergePair(bowlingByHand, styles.get(pair.batter)?.battingHand || 'unknown', pair);
      }
    }
  }
  const summarize = (list, isBatting) => {
    if (!list.length) return null;
    const total = key => list.reduce((sum, i) => sum + (i[key] || 0), 0);
    const balls = total('balls'), runs = total('runs');
    if (!isBatting) {
      const wickets = total('wickets');
      const best = list.reduce((a, b) => b.wickets > a.wickets || (b.wickets === a.wickets && b.runs < a.runs) ? b : a);
      return { innings: list.length, runs, balls, wickets, economy: ratio(runs, balls, 6), average: ratio(runs, wickets),
        strikeRate: ratio(balls, wickets), best: [best.wickets, best.runs], dots: total('dots'), wides: total('wides'),
        noBalls: total('noBalls'), boundaries: total('boundaries'), wicketless: list.filter(i => !i.wickets).length };
    }
    const outs = list.filter(i => i.dismissal).length;
    const dismissals = {};
    list.forEach(i => { if (i.dismissal) dismissals[i.dismissal] = (dismissals[i.dismissal] || 0) + 1; });
    return { innings: list.length, runs, balls, outs, notOuts: list.length - outs, average: ratio(runs, outs),
      strikeRate: ratio(runs, balls, 100), highest: Math.max(...list.map(i => i.runs)), fifties: list.filter(i => i.runs >= 50 && i.runs < 100).length,
      hundreds: list.filter(i => i.runs >= 100).length, ducks: list.filter(i => !i.runs && i.dismissal).length,
      dots: total('dots'), fours: total('fours'), sixes: total('sixes'), dismissals };
  };
  const activeBat = batting.filter(row => scoped.has(row.id));
  const activeBowl = bowling.filter(row => scoped.has(row.id));
  const sections = {};
  for (const [key, ids] of Object.entries(inContext)) {
    sections[key] = ids ? { batting: summarize(batting.filter(item => ids.has(item.id)), true),
      bowling: summarize(bowling.filter(item => ids.has(item.id)), false) } : null;
  }
  return {
    ...player, sample: sample(scopedRows),
    batting: summarize(activeBat, true), bowling: summarize(activeBowl, false),
    recentBatting: activeBat, recentBowling: activeBowl,
    byVenue: sections.venue, byOpposition: sections.opposition,
    splits: { batting: [...matchupByType.values()].map(pairRates), bowling: [...bowlingByHand.values()].map(pairRates) },
  };
}

function mergePair(totals, key, pair, date) {
  const item = totals.get(key) || { key, runs: 0, balls: 0, outs: 0, boundaries: 0, dots: 0, from: null, through: null };
  for (const field of ['runs', 'balls', 'outs', 'boundaries', 'dots']) item[field] += pair[field];
  if (date && (!item.from || date < item.from)) item.from = date;
  if (date && (!item.through || date > item.through)) item.through = date;
  totals.set(key, item);
}

function pairRates(pair) {
  return { ...pair, average: ratio(pair.runs, pair.outs), strikeRate: ratio(pair.runs, pair.balls, 100) };
}

function squadMatchups(rows, players) {
  const a = players.filter(p => p.side === 'teamA' && p.key);
  const b = players.filter(p => p.side === 'teamB' && p.key);
  const leftKeys = new Set(a.map(p => p.key)), rightKeys = new Set(b.map(p => p.key));
  const totals = new Map();
  for (const row of rows) {
    for (const i of regulation(row)) {
      for (const p of i.pairs) {
        if ((leftKeys.has(p.batter) && rightKeys.has(p.bowler)) || (rightKeys.has(p.batter) && leftKeys.has(p.bowler))) {
          mergePair(totals, p.batter + '/' + p.bowler, p, day(row.playedOn));
        }
      }
    }
  }
  return [...a.flatMap(batter => b.map(bowler => [batter, bowler])), ...b.flatMap(batter => a.map(bowler => [batter, bowler]))]
    .map(([batter, bowler]) => {
      const pair = totals.get(batter.key + '/' + bowler.key);
      return { batter: batter.name, bowler: bowler.name, batterSide: batter.side, sample: pair ? pairRates(pair) : null };
    }).sort((l, r) => (r.sample?.balls || 0) - (l.sample?.balls || 0));
}

module.exports = {
  formats, genders, historyOrder, getFilters, filterHistory, sample, ratio,
  venueStats, teamStats, resultRow, playerStats, squadMatchups,
};

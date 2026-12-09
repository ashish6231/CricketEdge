const { formats, genders } = require('./analytics');

const scope = 'T20 match preview';
const titles = {
  form: 'Recent form',
  head: 'Head-to-head',
  pitch: 'Scoring and venue record',
  toss: 'Chase and defend record',
  players: 'Lineups and matchups',
};

const clamp = value => Math.max(-1, Math.min(1, value));
const difference = (a, b) => a == null || b == null ? null : a - b;
const winRate = (wins, matches, minimum) =>
  Number.isFinite(wins) && matches >= minimum ? (wins + 2) / (matches + 4) : null;

function formRate(team) {
  const results = (team.recent || []).filter(row => ['win', 'loss'].includes(row.result)).slice(0, 5);
  return winRate(results.filter(row => row.result === 'win').length, results.length, 3);
}

function netScoring(team) {
  return team.battingInnings >= 3 && team.bowlingInnings >= 3 &&
    Number.isFinite(team.runRate) && Number.isFinite(team.concededRate)
    ? team.runRate - team.concededRate : null;
}

function compareAtGround(teams, venue) {
  const scoring = difference(...teams.map(netScoring));
  const records = difference(...teams.map(team => winRate(team.venueWins, team.venueDecisive, 3)));
  if (scoring == null && records == null) return null;
  const pace = venue.averageFirst > 0 && venue.eligible >= 10 ? venue.averageFirst / 20 : 8;
  return (scoring == null ? 0 : 0.13 * clamp(scoring / (pace * 0.2))) + 0.10 * (records ?? 0);
}

function compareRoles(teams, venue, weather) {
  const chase = difference(...teams.map(team => winRate(team.chaseWins, team.chaseMatches, 2)));
  const defend = difference(...teams.map(team => winRate(team.defendingWins, team.defendingMatches, 2)));
  if (chase == null && defend == null) return null;

  const groundChaseRate = venue.decisive >= 5 && Number.isFinite(venue.chaseWins)
    ? (venue.chaseWins + 5) / (venue.decisive + 10) : 0.5;
  const dewAdjustment = weather?.status === 'available' && weather.dewPossibility ? 0.06 : 0;
  const chaseWeight = Math.min(0.8, groundChaseRate + dewAdjustment);
  return 0.18 * (chaseWeight * (chase ?? 0) + (1 - chaseWeight) * (defend ?? 0));
}

function lineupRate(players, kind, side) {
  const stats = players.filter(player => player.side === side)
    .map(player => player[kind]).filter(record => record?.balls >= 30 && Number.isFinite(record.runs));
  if (stats.length < 3) return null;
  // Average each player's rate so one long historical sample can't outweigh a whole lineup.
  return stats.reduce((total, record) => total + record.runs / record.balls, 0) / stats.length;
}

function matchupRate(matchups, side) {
  const samples = matchups.filter(pair => pair.batterSide === side && pair.sample?.balls >= 20).map(pair => pair.sample);
  const total = field => samples.reduce((sum, item) => sum + item[field], 0);
  const balls = total('balls');
  return balls >= 40 ? (total('runs') - 6 * total('outs')) / balls : null;
}

function comparePlayers(lineups, players, matchups) {
  if (lineups.status === 'recent') return null;
  const sides = ['teamA', 'teamB'];
  const batting = difference(...sides.map(side => lineupRate(players, 'batting', side)));
  const bowling = difference(...sides.map(side => lineupRate(players, 'bowling', side)));
  const direct = difference(...sides.map(side => matchupRate(matchups, side)));
  if (batting == null && bowling == null && direct == null) return null;

  const reliability = ['confirmed', 'recorded'].includes(lineups.status) ? 1 : 0.6;
  return reliability * (0.08 * clamp((batting ?? 0) / 0.4) -
    0.07 * clamp((bowling ?? 0) / 0.4) + 0.08 * clamp((direct ?? 0) / 0.6));
}

function predictWinner(report) {
  const { match, teamAnalysis: teams = [], venueAnalysis: venue = {}, overview, weather,
    lineups = {}, playerAnalysis = [], matchups = [] } = report;
  const unavailable = reason => ({ winner: null, confidence: null, reasons: [], reason, scope });
  if (match.status === 'cancelled' || match.status === 'postponed') {
    return unavailable('A pick will be available when this fixture is scheduled to play.');
  }
  if (!formats.has(match.format) || !genders.has(match.gender)) {
    return unavailable('Comparable T20 records need a supported format and confirmed match category.');
  }
  if (teams.length !== 2) return unavailable('Comparable team history is unavailable.');

  const head = overview?.h2h;
  const headMatches = (head?.winA || 0) + (head?.winB || 0);
  const form = difference(...teams.map(formRate));
  const evidence = [
    ['form', form == null ? null : 0.45 * form],
    ['head', headMatches >= 3 ? 0.24 * (head.winA - head.winB) / (headMatches + 6) : null],
    ['pitch', compareAtGround(teams, venue)],
    ['toss', compareRoles(teams, venue, weather)],
    ['players', comparePlayers(lineups, playerAnalysis, matchups)],
  ].filter(([, margin]) => Number.isFinite(margin));

  if (!evidence.length) return unavailable('There isn’t enough comparable match data for a pick yet.');
  const margin = evidence.reduce((sum, [, value]) => sum + value, 0);
  if (Math.abs(margin) < 0.05) return unavailable('The available factors are too evenly balanced for a clear pick.');

  const direction = Math.sign(margin);
  const supporting = evidence.filter(([, value]) => direction * value >= 0.01).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  // These confidence bands describe the strength and agreement of evidence, not win odds.
  let confidence = Math.abs(margin) >= 0.25 && supporting.length >= 3 ? 'High'
    : Math.abs(margin) >= 0.12 && supporting.length >= 2 ? 'Moderate' : 'Low';
  const uncertainConditions = weather?.status === 'stale' ||
    (weather?.status === 'available' && weather.precipitation > 0);
  if (uncertainConditions) confidence = confidence === 'High' ? 'Moderate' : 'Low';

  const reasons = supporting.slice(0, 3).map(([key]) => titles[key]);
  if (uncertainConditions) reasons.push('Weather uncertainty lowers confidence');
  return { winner: direction > 0 ? match.teamA : match.teamB, confidence, reasons, reason: null, scope };
}

module.exports = { predictWinner };

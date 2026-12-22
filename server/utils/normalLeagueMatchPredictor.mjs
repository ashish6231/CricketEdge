import { evaluateLeaguePnl, getLeaguePnlRule, leaguePnlRules, PNL_VERSION } from '../shared/leaguePnlRules.mjs';
export { hasMatchInPlayState } from '../shared/leaguePnlRules.mjs';
import { splitMatchOutcomes } from './bookiePl.mjs';
import { leagueInfo, matchTeams } from '../shared/leagueFormulas.mjs';
import { getCricketOverviewPnl, getSelectionBackersPnl } from './backersPnl.mjs';
import {
  isWomensMatch,
  createWomensProviderTotalProfile,
  createMensProviderTotalProfile,
} from './providerTotalMatchPredictor.mjs';

export const PREDICTOR_VERSION = PNL_VERSION;
export const DEFAULT_MATCH_MODE = 'rules';
const normalize = name => String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const slugId = league => `match-${league.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-independent-v1`;

export function isSyedMushtaqAliTrophy(name) {
  const key = normalize(name).replace(/20\d{2}$/, '');
  return /^(?:syed(?:mushtaq|mustaq|mustak)ali(?:trophy|league)?|smat)(?:elite)?$/.test(key);
}

export const LEAGUE_MATCH_ALGORITHMS = Object.freeze(leaguePnlRules.map(rule => {
  const { key, league, id } = rule;
  const profile = Object.freeze({
    league, algorithmId: 'cricket-' + key + '-' + (id || 'no-pick'),
    profileVersion: PNL_VERSION, strategy: id, trainingSamples: rule.manual ? 0 : rule.samples,
    parameters: Object.freeze({ formulaId: id, direction: rule.direction }),
    predict: snapshot => evaluateLeaguePnl({ ...snapshot, competitionName: league }).prediction,
  });
  return Object.freeze({ ...profile, profile });
}));
const registry = new Map(LEAGUE_MATCH_ALGORITHMS.map(entry => [entry.league, entry]));
export function getLeagueMatchAlgorithm(name) {
  const rule = getLeaguePnlRule({ competitionName: name });
  return rule ? registry.get(rule.league) : null;
}

export function predictNormalLeagueMatch(input) {
  if (!isTennisMatchInput(input)) return evaluateLeaguePnl(input).prediction;
  const name = input.competitionName;
  const laPaz = isLaPazChallenger(name);
  const prediction = laPaz ? predictLaPazChallenger(input)
    : isWomensMatch(input)
      ? createWomensProviderTotalProfile(name || 'Womens Matches', slugId(name || 'Womens Matches')).predict(input)
      : createMensProviderTotalProfile(name || 'Mens Matches', 'match-unregistered-league-fallback').predict(input);
  return prediction ? {
    ...prediction, predictorVersion: PREDICTOR_VERSION,
    leagueRegistered: laPaz || isWomensMatch(input), modelScope: 'rules', mode: DEFAULT_MATCH_MODE
  } : null;
}

export function isILT20MatchLeague(name) {
  const comp = String(name || '').trim().toLowerCase();
  if (!comp || comp.includes('development')) return false;
  return comp.includes('international league t20') || /\bilt20\b/.test(comp);
}

function readPnlValues(input, getPairValues) {
  if (!input || input.error || input._seeded) return null;
  const rawNames = input.teamNames;
  if (!Array.isArray(rawNames) || rawNames.length < 2) return null;
  const { t1, t2 } = splitMatchOutcomes(rawNames);
  if (!t1 || !t2 || t1.toLowerCase() === t2.toLowerCase()) return null;
  const status = String(input.status || '').trim().toLowerCase().replace(/[\s_]+/g, '-');
  if (/^(cancelled|canceled|abandoned)$/.test(status)) return null;
  const readPnl = value => value == null || String(value).trim() === '' ? null : Number(value);
  const idx1 = rawNames.indexOf(t1);
  const idx2 = rawNames.indexOf(t2);
  const key1 = idx1 >= 0 ? `team${idx1 + 1}` : 'team1';
  const key2 = idx2 >= 0 ? `team${idx2 + 1}` : 'team2';
  const rawPair = getPairValues(input, { t1, t2, key1, key2 });
  if (!rawPair) return null;
  const p1 = readPnl(rawPair[0]);
  const p2 = readPnl(rawPair[1]);
  if (!Number.isFinite(p1) || !Number.isFinite(p2) || (p1 === 0 && p2 === 0) || p1 === p2) return null;
  return { rawNames, t1, t2, p1, p2, status };
}

function readInPlayPnlPair(input) {
  if (!input?.inPlayPnl) return null;
  return readPnlValues(input, (snap, { key1, key2 }) => [snap.inPlayPnl[key1], snap.inPlayPnl[key2]]);
}

function readTossBackersPnlPair(input) {
  return readPnlValues(input, (snap, { t1, t2 }) => {
    const pnl = getCricketOverviewPnl(snap);
    return [getSelectionBackersPnl(pnl, t1), getSelectionBackersPnl(pnl, t2)];
  });
}

function predictPnlPairRule(pair, input, config) {
  if (!pair) return null;
  const { rawNames, t1, t2, p1, p2 } = pair;

  const isProfit = config.direction === 'profit';
  const t1Selected = isProfit ? p1 > p2 : p1 < p2;
  const winner = t1Selected ? t1 : t2;
  const winnerIdx = rawNames.indexOf(winner);
  const resolvedIdx = winnerIdx >= 0 ? winnerIdx : (t1Selected ? 0 : 1);
  return {
    winner,
    winnerIdx: resolvedIdx,
    ruleDirection: isProfit ? 'profit' : 'loss',
    tier: config.tier,
    ruleFamily: config.ruleFamily,
    reason: config.formatReason(winner, p1, p2),
    [config.evidenceKey]: { team1: p1, team2: p2, winnerIdx: resolvedIdx, signalCount: 1, direction: config.direction },
    confidence: config.confidence,
    confidenceCalibrated: false,
    validation: config.validation || 'rule-based',
    trainingSamples: 0,
    inputTiming: config.inputTiming || 'in-play-pnl',
    algorithmId: config.algorithmId,
    algorithmLeague: input?.competitionName || config.defaultLeague,
    profileVersion: config.profileVersion,
    algorithmStrategy: config.algorithmStrategy,
  };
}

function isTennisMatchInput(input) {
  if (String(input?.sport || '').trim().toLowerCase() === 'tennis') return true;
  if (String(input?.sport || '').trim().toLowerCase() === 'cricket') return false;
  const comp = String(input?.competitionName || '').trim().toLowerCase();
  if (!comp) return false;
  return /\b(atp|wta|itf)\b/.test(comp)
    || /\b(wimbledon|roland garros|davis cup|laver cup|united cup|billie jean king|australian open|french open|us open|grand slam)\b/.test(comp)
    || /\bchallenger\b/.test(comp);
}

export function isLaPazChallenger(name) {
  return /^(?:atp)?lapazchallenger(?:2026)?$/.test(normalize(name));
}

function predictLaPazChallenger(input) {
  return predictPnlPairRule(readInPlayPnlPair(input), input, {
    direction: 'loss',
    tier: 'LA_PAZ_LOWER_INPLAY_PNL',
    ruleFamily: 'la-paz-lower-inplay-pnl',
    evidenceKey: 'inPlayPnlEvidence',
    confidence: 'La Paz Challenger Lower In-play P/L',
    inputTiming: 'in-play-pnl',
    algorithmId: 'tennis-la-paz-lower-inplay-pnl-v3',
    defaultLeague: 'La Paz Challenger 2026',
    profileVersion: 'la-paz-lower-inplay-pnl-v3',
    algorithmStrategy: 'lower-in-play-pnl',
    formatReason: (winner, p1, p2) =>
      `${winner} selected by lower In-play P/L (${p1.toFixed(2)} vs ${p2.toFixed(2)}).`,
  });
}

export function getMatchRuleDirection(input) {
  if (isTennisMatchInput(input)) return isLaPazChallenger(input.competitionName) ? 'loss' : null;
  return getLeaguePnlRule(input)?.direction ?? null;
}

export function getTossMarketRule(input) {
  if (!input || isTennisMatchInput(input)) return null;
  const status = String(input.status || '').trim().toLowerCase();
  if (/^(cancelled|canceled|abandoned)$/.test(status)) return null;
  const league = leagueInfo(input.competitionName, input).name;
  if (league === 'Twenty20 Big Bash') {
    return { key: 'HIGHER_MATCHED', mode: 'matched', direction: 'higher', ruleDirection: null, description: 'Higher matched volume' };
  }
  if (league === 'Womens One Day Internationals') {
    return { key: 'LOWER_MATCHED', mode: 'matched', direction: 'lower', ruleDirection: null,
      description: 'Lower matched volume', higherAbovePercent: 75 };
  }
  return { key: 'PROFIT_PL', mode: 'pl', direction: 'higher', ruleDirection: 'profit', description: 'Positive Backers P/L' };
}

export function getTossPlRuleDirection(input) {
  return getTossMarketRule(input)?.ruleDirection ?? null;
}

export function predictTossByPl(input) {
  const rule = getTossMarketRule(input);
  if (rule?.mode !== 'pl' || !matchTeams(input)) return null;
  const direction = rule.ruleDirection;
  const pair = readTossBackersPnlPair(input);
  if (!pair || Math.max(pair.p1, pair.p2) <= 0) return null;
  const prediction = predictPnlPairRule(pair, input, {
    direction,
    tier: 'TOSS_HIGHER_TOTAL_PL',
    ruleFamily: 'toss-higher-total-pl',
    evidenceKey: 'totalPlEvidence',
    confidence: 'Positive toss Backers P/L',
    inputTiming: 'toss-backers-pnl',
    algorithmId: 'toss-positive-pl-v3',
    defaultLeague: 'All leagues',
    profileVersion: 'toss-positive-pl-v3',
    algorithmStrategy: 'positive-backers-pl',
    formatReason: (winner, p1, p2) => `${winner} selected by positive Backers P/L (${p1.toFixed(2)} vs ${p2.toFixed(2)}).`,
  });
  return { ...prediction, winnerName: prediction.winner, direction, ruleLabel: rule.description };
}

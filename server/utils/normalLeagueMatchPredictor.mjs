import { splitMatchOutcomes } from './bookiePl.mjs';
import { calculateBackersPnl, getSelectionBackersPnl } from './backersPnl.mjs';
import {
  resolveInternationalMatchLeague,
  isWomensCompetition,
  isWomensMatch,
  createProviderTotalMatchProfile,
  createPreMatchTotalVolumeMatchProfile,
  createInternationalProviderTotalProfile,
  createWomensProviderTotalProfile,
  createMensProviderTotalProfile,
} from './providerTotalMatchPredictor.mjs';

export const PREDICTOR_VERSION = 'match-v20-cricket-inplay-only';
export const DEFAULT_MATCH_MODE = 'rules';
const normalize = name => String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const slugId = league => `match-${league.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-independent-v1`;

const WOMENS_SPRING_LEAGUE = "Women's T20 Spring Challenge";
const WNCL_LEAGUE = "Women's National Cricket League";
const EMIRATES_D10_LEAGUE = 'Emirates D10 League';
const WORLD_LEGENDS_LEAGUE = 'World Championship of Legends T20';

function isWomensSpringT20(compName = '') {
  const name = String(compName).toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  return /^t20 spring challenge(?: \d{4})?$/.test(name)
    || (/\bwomens?\b/.test(name) && /\bspring\b/.test(name) && /\b(t20|twenty20)\b/.test(name));
}
function isEmiratesD10League(name) {
  const key = normalize(name).replace(/20\d{2}$/, '');
  return /^(?:emiratesd10(?:league|tournament)?|dafanewsd10|uaeemiratesd10|d10)$/.test(key);
}
function isWNCLLeague(name) {
  const key = normalize(name).replace(/20\d{2}(?:20\d{2}|\d{2})?$/, '');
  return key === 'wncl' || key === 'womensnationalcricketleague' || key === 'womennationalcricketleague';
}
function isWorldLegendsLeague(name = '') {
  const comp = String(name).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return /\bworld championship of legends\b/.test(comp) || /^wcl(?: t20)?(?: 20\d{2})?$/.test(comp);
}

const INTERNATIONAL_LEAGUES = new Set([
  'International Twenty20 Matches',
  'Test Matches',
  'Unofficial International Matches',
  'Womens International Twenty20 Matches',
  'Womens One Day Internationals',
]);

const REGISTERED_LEAGUE_NAMES = [
  EMIRATES_D10_LEAGUE,
  WNCL_LEAGUE,
  WOMENS_SPRING_LEAGUE,
  "ACC Men's Premier Cup",
  'Asian Games Men',
  'Asian Games T20',
  'Asian Games Women',
  'Australia One Day Cup',
  'CSA Womens Pro50',
  'CSA One-Day Challenge Div 2',
  'Canada Super 60',
  'Canada Super 60 Women',
  'Caribbean Premier League',
  'Delhi Premier League',
  'European T20 Premier League',
  'European Cricket Series',
  'First Class Matches',
  'ILT20 Development Tournament',
  'International Twenty20 Matches',
  'Kerala Cricket League',
  'Metro Bank One Day Cup',
  'Metro Bank Womens One Day Cup',
  'Netherlands Topklasse T20',
  'One Day Internationals',
  'One Day Matches',
  'Sher E Punjab T20 League',
  'South Africa T20 Challenge',
  'T20 African Continental Cup',
  'T20 Matches',
  'Tamil Nadu Premier League',
  'Test Matches',
  'The Hundred',
  'The Hundred - Womens',
  'Unofficial International Matches',
  'Uttar Pradesh Premier League',
  'Uttarakhand Premier League',
  "Women's Asia Cup T20",
  "Women's Caribbean Premier League",
  "Women's One Day Matches",
  "Women's T20 County Cup",
  'Womens International Twenty20 Matches',
  'Womens One Day Internationals',
  WORLD_LEGENDS_LEAGUE,
];

function buildLeagueProfile(league) {
  if (league === 'One Day Internationals') {
    return createProviderTotalMatchProfile(league, 'match-one-day-internationals-independent-lower-v2', {
      selection: 'lower',
      scope: 'international',
    });
  }
  const id = slugId(league);
  if (INTERNATIONAL_LEAGUES.has(league)) return createInternationalProviderTotalProfile(league, id);
  if (isWomensCompetition(league) || league === WNCL_LEAGUE || league === WOMENS_SPRING_LEAGUE) {
    return createWomensProviderTotalProfile(league, id);
  }
  return createMensProviderTotalProfile(league, id);
}

export const LEAGUE_MATCH_ALGORITHMS = Object.freeze(REGISTERED_LEAGUE_NAMES.map(league => {
  const profile = buildLeagueProfile(league);
  return Object.freeze({
    league,
    algorithmId: profile.algorithmId,
    parameters: profile.parameters,
    profile,
    predict: profile.predict,
  });
}));
const registry = new Map(LEAGUE_MATCH_ALGORITHMS.map(entry => [normalize(entry.league), entry]));
const emiratesD20Profile = createProviderTotalMatchProfile(
  'Emirates D20 League',
  'match-emirates-d20-league-inverse-v1',
  { selection: 'lower', scope: 'emirates-d20-inverted' },
);
const EMIRATES_D20_ALGORITHM = Object.freeze({ ...emiratesD20Profile, profile: emiratesD20Profile });
function isEmiratesD20League(name) {
  const key = normalize(name).replace(/20\d{2}$/, '');
  return key === 'emiratesd20' || key === 'emiratesd20league';
}
const syedMushtaqAliProfile = createPreMatchTotalVolumeMatchProfile(
  'Syed Mushtaq Ali Trophy',
  'match-syed-mushtaq-ali-trophy-total-vol-v1',
  { selection: 'higher', scope: 'smat' },
);
const SYED_MUSHTAQ_ALI_ALGORITHM = Object.freeze({ ...syedMushtaqAliProfile, profile: syedMushtaqAliProfile });
export function isSyedMushtaqAliTrophy(name) {
  const key = normalize(name).replace(/20\d{2}$/, '');
  return /^(?:syed(?:mushtaq|mustaq|mustak)ali(?:trophy|league)?|smat)(?:elite)?$/.test(key);
}
const aliases = {
  t20i: 'International Twenty20 Matches',
  'internationalt20matches': 'International Twenty20 Matches',
  cpl: 'Caribbean Premier League', wcpl: "Women's Caribbean Premier League",
  tnpl: 'Tamil Nadu Premier League', upt20: 'Uttar Pradesh Premier League',
  dpl: 'Delhi Premier League',
};
const womensAlgorithms = new Map();
function womensAlgorithm(name, base = null) {
  if (base?.profile.strategy === 'lower-prematch-provider-total') return base;
  const league = base && !isWomensCompetition(base.league) ? `Womens ${base.league}` : String(name || 'Womens Matches').trim();
  const key = normalize(league);
  if (!womensAlgorithms.has(key)) {
    const profile = createWomensProviderTotalProfile(league, slugId(league));
    womensAlgorithms.set(key, Object.freeze({
      league, algorithmId: profile.algorithmId,
      parameters: profile.parameters, profile, predict: profile.predict
    }));
  }
  return womensAlgorithms.get(key);
}

export function getLeagueMatchAlgorithm(name) {
  if (isEmiratesD20League(name)) return EMIRATES_D20_ALGORITHM;
  if (!isWomensCompetition(name) && isSyedMushtaqAliTrophy(name)) return SYED_MUSHTAQ_ALI_ALGORITHM;
  const international = resolveInternationalMatchLeague(name);
  let algorithm = international ? registry.get(normalize(international)) : null;
  if (!algorithm && isWorldLegendsLeague(name)) algorithm = registry.get(normalize(WORLD_LEGENDS_LEAGUE));
  if (!algorithm && isWomensSpringT20(name)) algorithm = registry.get(normalize(WOMENS_SPRING_LEAGUE));
  if (!algorithm && isWNCLLeague(name)) algorithm = registry.get(normalize(WNCL_LEAGUE));
  if (!algorithm && isEmiratesD10League(name)) algorithm = registry.get(normalize(EMIRATES_D10_LEAGUE));
  const key = normalize(name);
  algorithm ||= registry.get(key) || registry.get(normalize(aliases[key])) || null;
  return isWomensCompetition(name) ? womensAlgorithm(name, algorithm) : algorithm;
}

const unregisteredMensAlgorithms = new Map();
function getInputMatchAlgorithm(input) {
  const algorithm = getLeagueMatchAlgorithm(input?.competitionName);
  if (isWomensMatch(input)) return womensAlgorithm(input?.competitionName, algorithm);
  if (algorithm) return algorithm;
  const league = String(input?.competitionName || 'Mens Matches').trim();
  const key = normalize(league);
  if (!unregisteredMensAlgorithms.has(key)) {
    const profile = createMensProviderTotalProfile(league, 'match-unregistered-league-fallback');
    unregisteredMensAlgorithms.set(key, Object.freeze({
      league, algorithmId: profile.algorithmId,
      profile, predict: profile.predict, leagueRegistered: false
    }));
  }
  return unregisteredMensAlgorithms.get(key);
}

export function predictNormalLeagueMatch(input) {
  return predictProviderTotalMatch(input);
}

export function isILT20MatchLeague(name) {
  const comp = String(name || '').trim().toLowerCase();
  if (!comp || comp.includes('development')) return false;
  return comp.includes('international league t20') || /\bilt20\b/.test(comp);
}

function isWBBLMatchLeague(name, input = null) {
  const comp = String(name || '').trim().toLowerCase();
  if (!comp) return false;
  return /\bwbbl\b/.test(comp)
    || comp.includes("women's big bash")
    || comp.includes('womens big bash')
    || ((comp.includes('big bash') || /\bbbl\b/.test(comp)) && (/wom[ae]n|\bw\b/.test(comp) || (input && isWomensMatch(input))));
}

export function isMensBigBashLeague(name, input = null) {
  const comp = String(name || '').trim().toLowerCase();
  if (!comp || isWBBLMatchLeague(comp, input)) return false;
  if (input ? isWomensMatch(input) : isWomensCompetition(name)) return false;
  return comp.includes('big bash') || /\bbbl\b/.test(comp);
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
    const pnl = calculateBackersPnl(snap);
    return [getSelectionBackersPnl(pnl, t1), getSelectionBackersPnl(pnl, t2)];
  });
}

/** Active or historical in-play state, independent of the scheduled start time. */
export function hasMatchInPlayState(input, { allowEnded = false } = {}) {
  if (!input) return false;
  const status = String(input.status || '').trim().toLowerCase().replace(/[\s_]+/g, '-');
  const crexStatus = String(input.crex?.status || input.crex?.scorecard?.status || '').trim().toLowerCase();
  if ([status, crexStatus].some(value => /^(cancelled|canceled|abandoned)$/.test(value))) return false;
  if ([status, crexStatus].some(value => /^(ended|verified|pending|completed|closed|finished|result)$/.test(value))) return allowEnded;
  return input.inPlay === true || input.inplay === true
    || /^(live|in-play|inplay)$/.test(status)
    || /^(live|in-play|inplay)$/.test(crexStatus);
}

function predictPnlPairRule(pair, input, config) {
  if (!pair) return null;
  const { rawNames, t1, t2, p1, p2 } = pair;
  if (config.requireInPlayState) {
    if (!(hasMatchInPlayState(input, { allowEnded: true }) || input?.useInPlayPnl === true)) return null;
  }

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

function predictInPlayPnlRule(input, config) {
  return predictPnlPairRule(readInPlayPnlPair(input), input, config);
}

function predictILT20PositivePlMatch(input) {
  if (!isILT20MatchLeague(input?.competitionName)) return null;
  return predictInPlayPnlRule(input, {
    direction: 'profit',
    requireInPlayState: false,
    tier: 'ILT20_HIGHER_POSITIVE_BOOKIE_PL',
    ruleFamily: 'ilt20-higher-inplay-pnl',
    evidenceKey: 'ilt20PlEvidence',
    confidence: 'ILT20 Higher In-play P/L (Profit rule)',
    algorithmId: 'match-ilt20-higher-inplay-pnl-v2',
    defaultLeague: 'International League T20',
    profileVersion: 'ilt20-higher-inplay-pnl-v2',
    algorithmStrategy: 'higher-inplay-pnl-profit',
    formatReason: (winner, p1, p2) => `${winner} selected by higher In-play P/L (${p1.toFixed(2)} vs ${p2.toFixed(2)}).`,
  });
}

function predictWBBLMostLossMatch(input) {
  if (!isWBBLMatchLeague(input?.competitionName, input)) return null;
  return predictInPlayPnlRule(input, {
    direction: 'loss',
    requireInPlayState: false,
    tier: 'WBBL_GREATER_BOOKIE_LOSS',
    ruleFamily: 'wbbl-lower-inplay-pnl',
    evidenceKey: 'wbblPlEvidence',
    confidence: 'WBBL Lower In-play P/L (Loss rule)',
    algorithmId: 'match-wbbl-lower-inplay-pnl-v2',
    defaultLeague: "Women's Big Bash League",
    profileVersion: 'wbbl-lower-inplay-pnl-v2',
    algorithmStrategy: 'lower-inplay-pnl-loss',
    formatReason: (winner, p1, p2) => `${winner} selected by lower In-play P/L (${p1.toFixed(2)} vs ${p2.toFixed(2)}).`,
  });
}

function isTennisMatchInput(input) {
  if (String(input?.sport || '').trim().toLowerCase() === 'tennis') return true;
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
    requireInPlayState: false,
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

function predictProviderTotalMatch(input) {
  if (isILT20MatchLeague(input?.competitionName)) {
    const ilt20Pick = predictILT20PositivePlMatch(input);
    return ilt20Pick ? {
      ...ilt20Pick, predictorVersion: PREDICTOR_VERSION,
      leagueRegistered: true, modelScope: 'rules', mode: DEFAULT_MATCH_MODE
    } : null;
  }
  if (isWBBLMatchLeague(input?.competitionName, input)) {
    const wbblPick = predictWBBLMostLossMatch(input);
    return wbblPick ? {
      ...wbblPick, predictorVersion: PREDICTOR_VERSION,
      leagueRegistered: true, modelScope: 'rules', mode: DEFAULT_MATCH_MODE
    } : null;
  }
  const isTennis = isTennisMatchInput(input);
  if (isTennis) {
    if (isLaPazChallenger(input?.competitionName)) {
      const prediction = predictLaPazChallenger(input);
      return prediction ? {
        ...prediction, predictorVersion: PREDICTOR_VERSION,
        leagueRegistered: true, modelScope: 'rules', mode: DEFAULT_MATCH_MODE
      } : null;
    }
    const algorithm = getInputMatchAlgorithm(input);
    const prediction = algorithm?.predict(input);
    return prediction ? {
      ...prediction, predictorVersion: PREDICTOR_VERSION,
      leagueRegistered: algorithm.leagueRegistered !== false,
      modelScope: 'rules', mode: DEFAULT_MATCH_MODE
    } : null;
  }
  const livePick = predictInPlayPnl(input);
  const leagueAlgo = livePick ? getLeagueMatchAlgorithm(input?.competitionName) : null;
  return livePick ? {
    ...livePick, predictorVersion: PREDICTOR_VERSION,
    leagueRegistered: Boolean(leagueAlgo && leagueAlgo.leagueRegistered !== false),
    modelScope: 'rules', mode: DEFAULT_MATCH_MODE
  } : null;
}

const PROFIT_INPLAY_INTERNATIONAL_LEAGUES = new Set([
  'International Twenty20 Matches',
  'One Day Internationals',
  'Unofficial International Matches',
]);

function isOmanD20MatchLeague(name) {
  const key = normalize(name).replace(/20\d{2}$/, '');
  return key === 'omand20' || key === 'omand20league';
}

function isProfitInPlayMatchLeague(name, input = null) {
  const internationalLeague = resolveInternationalMatchLeague(name);
  if (internationalLeague === 'Unofficial International Matches') return true;
  if (input ? isWomensMatch(input) : isWomensCompetition(name)) return false;
  return isOmanD20MatchLeague(name)
    || isSyedMushtaqAliTrophy(name)
    || isMensBigBashLeague(name, input)
    || PROFIT_INPLAY_INTERNATIONAL_LEAGUES.has(internationalLeague);
}

export function getMatchRuleDirection(input) {
  if (!input) return null;
  if (isTennisMatchInput(input)) return isLaPazChallenger(input.competitionName) ? 'loss' : null;
  if (isILT20MatchLeague(input?.competitionName) || isProfitInPlayMatchLeague(input?.competitionName, input)) {
    return 'profit';
  }
  return 'loss';
}

function predictInPlayPnl(input) {
  const isProfit = isProfitInPlayMatchLeague(input?.competitionName, input);
  return predictInPlayPnlRule(input, {
    direction: isProfit ? 'profit' : 'loss',
    requireInPlayState: true,
    tier: isProfit ? 'IN_PLAY_HIGHER_PNL' : 'IN_PLAY_LOWER_PNL',
    ruleFamily: isProfit ? 'in-play-higher-pnl' : 'in-play-lower-pnl',
    evidenceKey: 'inPlayPnlEvidence',
    confidence: isProfit ? 'In-play P/L Profit rule; accuracy unvalidated' : 'In-play P/L Loss rule; accuracy unvalidated',
    validation: undefined,
    algorithmId: isProfit ? 'match-inplay-higher-pnl-v2' : 'match-inplay-lower-pnl-v2',
    defaultLeague: 'All leagues',
    profileVersion: isProfit ? 'in-play-higher-pnl-v2' : 'in-play-lower-pnl-v2',
    algorithmStrategy: isProfit ? 'higher-in-play-pnl' : 'lower-in-play-pnl',
    formatReason: (winner, p1, p2) => `${winner} selected by ${isProfit ? 'higher' : 'lower'} In-play P/L (${p1.toFixed(2)} vs ${p2.toFixed(2)}).`,
  });
}

export function isHigherLoadTossLeague(input) {
  if (!input || isTennisMatchInput(input)) return false;
  const name = input?.competitionName;
  if (isWBBLMatchLeague(name, input)) return true;
  if (input ? isWomensMatch(input) : isWomensCompetition(name)) return false;
  return resolveInternationalMatchLeague(name) === 'International Twenty20 Matches';
}

export function getTossPlRuleDirection(input) {
  if (!input || isTennisMatchInput(input) || isHigherLoadTossLeague(input) || isILT20MatchLeague(input?.competitionName) || isMensBigBashLeague(input?.competitionName, input)) return null;
  if (isWomensMatch(input)) return 'loss';
  if (isOmanD20MatchLeague(input.competitionName) || isSyedMushtaqAliTrophy(input.competitionName)) return 'loss';
  return getMatchRuleDirection(input);
}

/**
 * Predict toss winner using league Profit/Loss rules over matched Backers P/L.
 */
export function predictTossByPl(input) {
  const direction = getTossPlRuleDirection(input);
  if (!direction) return null;
  const isProfit = direction === 'profit';
  const prediction = predictPnlPairRule(readTossBackersPnlPair(input), input, {
    direction,
    requireInPlayState: false,
    tier: isProfit ? 'TOSS_HIGHER_TOTAL_PL' : 'TOSS_LOWER_TOTAL_PL',
    ruleFamily: isProfit ? 'toss-higher-total-pl' : 'toss-lower-total-pl',
    evidenceKey: 'totalPlEvidence',
    confidence: isProfit ? 'Toss Backers P/L Profit rule' : 'Toss Backers P/L Loss rule',
    validation: 'rule-based',
    inputTiming: 'matched-toss-trades',
    algorithmId: isProfit ? 'toss-higher-total-pl-v2' : 'toss-lower-total-pl-v2',
    defaultLeague: 'All leagues',
    profileVersion: 'toss-total-pl-v2',
    algorithmStrategy: isProfit ? 'higher-total-pl-profit' : 'lower-total-pl-loss',
    formatReason: (winner, p1, p2) => `${winner} selected by ${isProfit ? 'higher' : 'lower'} Backers P/L (${p1.toFixed(2)} vs ${p2.toFixed(2)}).`,
  });
  return prediction ? { ...prediction, winnerName: prediction.winner, direction: prediction.ruleDirection } : null;
}

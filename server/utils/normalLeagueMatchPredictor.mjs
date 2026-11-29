import { isWomensSpringT20, WOMENS_SPRING_LEAGUE } from './womensSpringMatchPredictor.mjs';
import { EMIRATES_D10_ALGORITHM, isEmiratesD10League } from './emiratesD10MatchPredictor.mjs';
import { checkPreMatchDataQuality } from './preMatchDataQuality.mjs';
import { WNCL_ALGORITHM, isWNCLLeague } from './wnclMatchPredictor.mjs';
import { INDEPENDENT_LEAGUE_PROFILES } from './matchLeagueProfiles/index.mjs';
import { isWorldLegendsLeague, WORLD_LEGENDS_LEAGUE } from './worldLegendsActivity.mjs';
import { getPreMatchCounterpartyBookieScenarios, splitMatchOutcomes } from './bookiePl.mjs';
import { resolveInternationalMatchLeague, isWomensCompetition, isWomensMatch, createProviderTotalMatchProfile, createPreMatchTotalVolumeMatchProfile, createWomensProviderTotalProfile, createMensProviderTotalProfile } from './providerTotalMatchPredictor.mjs';

export const PREDICTOR_VERSION = 'match-v16-prematch-bookie-exposure';
export const DEFAULT_MATCH_MODE = 'rules';
const normalize = name => String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const profiles = new Map(INDEPENDENT_LEAGUE_PROFILES.map(profile => [normalize(profile.league), profile]));

// Separate league entries and parameter objects permit independent changes.
// Rule direction comes from each league's profile and may vary by competition.
export const LEAGUE_MATCH_ALGORITHMS = Object.freeze([
  EMIRATES_D10_ALGORITHM,
  WNCL_ALGORITHM,
  { league: WOMENS_SPRING_LEAGUE },
  { league: "ACC Men's Premier Cup", algorithmId: "match-acc-men-s-premier-cup-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4 } },
  { league: "Asian Games Men", algorithmId: "match-asian-games-men-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4 } },
  { league: "Asian Games T20", algorithmId: "match-asian-games-t20-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4 } },
  { league: "Asian Games Women", algorithmId: "match-asian-games-women-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4, womenFlowRatio: 1.25 } },
  { league: "Australia One Day Cup", algorithmId: "match-australia-one-day-cup-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4 } },
  { league: "CSA Womens Pro50", algorithmId: "match-csa-womens-pro50-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4, womenFlowRatio: 1.25 } },
  { league: "CSA One-Day Challenge Div 2", algorithmId: "match-csa-one-day-challenge-div-2-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4 } },
  { league: "Canada Super 60", algorithmId: "match-canada-super-60-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4 } },
  { league: "Canada Super 60 Women", algorithmId: "match-canada-super-60-women-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4, womenFlowRatio: 1.25 } },
  { league: "Caribbean Premier League", algorithmId: "match-caribbean-premier-league-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4 } },
  { league: "Delhi Premier League", algorithmId: "match-delhi-premier-league-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4 } },
  { league: "European T20 Premier League", algorithmId: "match-european-t20-premier-league-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4 } },
  { league: "European Cricket Series", algorithmId: "match-european-cricket-series-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4 } },
  { league: "First Class Matches", algorithmId: "match-first-class-matches-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4 } },
  { league: "ILT20 Development Tournament", algorithmId: "match-ilt20-development-tournament-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4 } },
  { league: "International Twenty20 Matches", algorithmId: "match-international-twenty20-matches-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4 } },
  { league: "Kerala Cricket League", algorithmId: "match-kerala-cricket-league-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4 } },
  { league: "Metro Bank One Day Cup", algorithmId: "match-metro-bank-one-day-cup-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4 } },
  { league: "Metro Bank Womens One Day Cup", algorithmId: "match-metro-bank-womens-one-day-cup-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4, womenFlowRatio: 1.25 } },
  { league: "Netherlands Topklasse T20", algorithmId: "match-netherlands-topklasse-t20-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4 } },
  { league: "One Day Internationals", algorithmId: "match-one-day-internationals-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4 } },
  { league: "One Day Matches", algorithmId: "match-one-day-matches-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4 } },
  { league: "Sher E Punjab T20 League", algorithmId: "match-sher-e-punjab-t20-league-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4 } },
  { league: "South Africa T20 Challenge", algorithmId: "match-south-africa-t20-challenge-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4 } },
  { league: "T20 African Continental Cup", algorithmId: "match-t20-african-continental-cup-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4 } },
  { league: "T20 Matches", algorithmId: "match-t20-matches-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4 } },
  { league: "Tamil Nadu Premier League", algorithmId: "match-tamil-nadu-premier-league-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4 } },
  { league: "Test Matches", algorithmId: "match-test-matches-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4 } },
  { league: "The Hundred", algorithmId: "match-the-hundred-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4 } },
  { league: "The Hundred - Womens", algorithmId: "match-the-hundred-womens-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4, womenFlowRatio: 1.25 } },
  { league: "Unofficial International Matches", algorithmId: "match-unofficial-international-matches-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4 } },
  { league: "Uttar Pradesh Premier League", algorithmId: "match-uttar-pradesh-premier-league-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4 } },
  { league: "Uttarakhand Premier League", algorithmId: "match-uttarakhand-premier-league-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4 } },
  { league: "Women's Asia Cup T20", algorithmId: "match-women-s-asia-cup-t20-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4, womenFlowRatio: 1.25 } },
  { league: "Women's Caribbean Premier League", algorithmId: "match-women-s-caribbean-premier-league-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4, womenFlowRatio: 1.25 } },
  { league: "Women's One Day Matches", algorithmId: "match-women-s-one-day-matches-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4, womenFlowRatio: 1.25 } },
  { league: "Women's T20 County Cup", algorithmId: "match-women-s-t20-county-cup-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4, womenFlowRatio: 1.25 } },
  { league: "Womens International Twenty20 Matches", algorithmId: "match-womens-international-twenty20-matches-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4, womenFlowRatio: 1.25 } },
  { league: "Womens One Day Internationals", algorithmId: "match-womens-one-day-internationals-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4, womenFlowRatio: 1.25 } },
  { league: "World Championship of Legends T20", algorithmId: "match-world-championship-of-legends-t20-rules-v2", parameters: { totalRatio: 1.5, backRatio: 1.4 } },
].map(entry => {
  const profile = profiles.get(normalize(entry.league));
  if (!profile) throw new Error(`Missing independent league profile: ${entry.league}`);
  return Object.freeze({
    ...entry, algorithmId: profile.algorithmId,
    parameters: profile.parameters, profile, predict: profile.predict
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
  return key === 'syedmushtaqalitrophy' || key === 'syedmustaqalitrophy' || key === 'smat';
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
    const profile = createWomensProviderTotalProfile(league, `match-${league.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-independent-v1`);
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
  if (!algorithm && isWNCLLeague(name)) algorithm = registry.get(normalize(WNCL_ALGORITHM.league));
  if (!algorithm && isEmiratesD10League(name)) algorithm = registry.get(normalize(EMIRATES_D10_ALGORITHM.league));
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

const nonnegative = value => typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0;
const finite = value => typeof value === 'number' && Number.isFinite(value) ? value : null;

export function normalizeFrozenMatchInput(snap) {
  if (!Array.isArray(snap?.teamNames) || snap.teamNames.length < 2) return null;
  const teamNames = snap.teamNames.slice(0, 2);
  if (!teamNames.every(name => typeof name === 'string' && name.trim()) || teamNames[0] === teamNames[1]) return null;
  const volumes = ['team1', 'team2'].map(key => {
    const back = nonnegative(snap.preMatchVolume?.[key]?.back), lay = nonnegative(snap.preMatchVolume?.[key]?.lay);
    return { back, lay, total: back + lay };
  });
  if (volumes[0].total + volumes[1].total === 0) return null;
  const pnl = ['team1', 'team2'].map((key, i) => finite(snap.preMatchPnl?.[key]) ?? volumes[i].lay - volumes[i].back + volumes[1 - i].back - volumes[1 - i].lay);
  const bets = ['team1', 'team2'].map(key => nonnegative(snap.preMatchTotalBets?.[key]));
  if (volumes[0].back === volumes[1].back && volumes[0].lay === volumes[1].lay && pnl[0] === pnl[1] && bets[0] === bets[1]) return null;
  return {
    teamNames, competitionName: snap.competitionName || '',
    preMatchVolume: { team1: volumes[0], team2: volumes[1] },
    preMatchPnl: { team1: pnl[0], team2: pnl[1] },
    preMatchTotalBets: { team1: bets[0], team2: bets[1] },
  };
}

// All active entry points use the same single provider-total rule. Retained
// offline callers cannot reintroduce a volume, P/L or fitted-tree override.
export function predictFrozenLeagueBase(input) {
  return predictProviderTotalMatch(input);
}

export function predictFrozenLeagueRules(input) {
  return predictProviderTotalMatch(input);
}

export function predictNormalLeagueMatch(input) {
  return predictProviderTotalMatch(input);
}

function isILT20MatchLeague(name) {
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
    || (comp.includes('big bash') && (/wom[ae]n|\bw\b/.test(comp) || (input && isWomensMatch(input))));
}

function extractCounterpartyFallbackQuotes(input, outcomes) {
  const quotes = {};
  const runners = Array.isArray(input?.runners) ? input.runners : [];
  const norm = s => String(s || '').trim().toLowerCase();
  for (const name of outcomes) {
    const live = Object.entries(input?.liveOdds?.odds || {}).find(([k]) => norm(k) === norm(name))?.[1]?.back;
    const runner = runners.find(r => norm(r?.runnerName || r?.name || r?.team) === norm(name));
    const q = live ?? runner?.back ?? runner?.backPrice ?? runner?.ex?.availableToBack?.[0]?.price ?? runner?.price ?? null;
    const num = Number(q);
    if (Number.isFinite(num) && num > 1) quotes[name] = num;
  }
  return quotes;
}

function predictCounterpartyPlMatch(input, config) {
  if (!input || input.error || input._seeded) return null;
  const rawNames = input.teamNames;
  if (!Array.isArray(rawNames) || rawNames.length < 2) return null;
  const { t1, t2, outcomes } = splitMatchOutcomes(rawNames);
  if (!t1 || !t2 || t1.toLowerCase() === t2.toLowerCase()) return null;

  let p1 = null;
  let p2 = null;
  let mode = null;
  const fallbackQuotes = extractCounterpartyFallbackQuotes(input, outcomes);
  const scenarios = getPreMatchCounterpartyBookieScenarios(input, outcomes, fallbackQuotes, {
    preMatchPeriod: input.preMatchPeriod,
    startTime: input.startTime,
  });
  if (scenarios.rows.length >= 2) {
    const r1 = scenarios.rows.find(r => r.winner === t1);
    const r2 = scenarios.rows.find(r => r.winner === t2);
    if (r1 && r2) {
      p1 = r1.bookie;
      p2 = r2.bookie;
      mode = scenarios.mode;
    }
  }
  if (!Number.isFinite(p1) || !Number.isFinite(p2) || p1 === p2) return null;

  const isLossMode = config.direction === 'loss';
  if (!isLossMode && !(p1 > 0 || p2 > 0)) return null;

  const t1Selected = isLossMode ? p1 < p2 : p1 > p2;
  const winner = t1Selected ? t1 : t2;
  const winnerIdx = rawNames.indexOf(winner);
  const resolvedIdx = winnerIdx >= 0 ? winnerIdx : (t1Selected ? 0 : 1);
  return {
    winner,
    winnerIdx: resolvedIdx,
    tier: config.tier,
    ruleFamily: config.ruleFamily,
    reason: config.formatReason(winner, p1, p2),
    [config.evidenceKey]: { team1: p1, team2: p2, winnerIdx: resolvedIdx, mode },
    confidence: config.confidence,
    confidenceCalibrated: false,
    validation: 'rule-based',
    trainingSamples: 0,
    inputTiming: 'prematch-counterparty-bookie-pl',
    algorithmId: config.algorithmId,
    algorithmLeague: input?.competitionName || config.defaultLeague,
    profileVersion: config.profileVersion,
    algorithmStrategy: config.algorithmStrategy,
  };
}

function predictILT20PositivePlMatch(input) {
  if (!isILT20MatchLeague(input?.competitionName)) return null;
  return predictCounterpartyPlMatch(input, {
    direction: 'positive',
    tier: 'ILT20_HIGHER_POSITIVE_BOOKIE_PL',
    ruleFamily: 'ilt20-higher-positive-bookie-pl',
    evidenceKey: 'ilt20PlEvidence',
    confidence: 'ILT20 Higher Positive Bookie P/L',
    algorithmId: 'match-ilt20-higher-positive-bookie-pl-v1',
    defaultLeague: 'International League T20',
    profileVersion: 'ilt20-higher-positive-bookie-pl-v1',
    algorithmStrategy: 'higher-positive-bookie-pl',
    formatReason: (winner, p1, p2) => `${winner} selected by higher positive Pre-match Bookie Exposure (${p1.toFixed(2)} vs ${p2.toFixed(2)}).`,
  });
}

function predictWBBLMostLossMatch(input) {
  if (!isWBBLMatchLeague(input?.competitionName, input)) return null;
  return predictCounterpartyPlMatch(input, {
    direction: 'loss',
    tier: 'WBBL_GREATER_BOOKIE_LOSS',
    ruleFamily: 'wbbl-greater-bookie-loss',
    evidenceKey: 'wbblPlEvidence',
    confidence: 'WBBL Greater Bookie Exposure Loss',
    algorithmId: 'match-wbbl-greater-bookie-loss-v1',
    defaultLeague: "Women's Big Bash League",
    profileVersion: 'wbbl-greater-bookie-loss-v1',
    algorithmStrategy: 'greater-bookie-exposure-loss',
    formatReason: (winner, p1, p2) => `${winner} selected by greater Pre-match Bookie Exposure loss (${p1.toFixed(2)} vs ${p2.toFixed(2)}).`,
  });
}

function predictMatchDetailPreMatchExposure(input) {
  if (input?.preferPreMatchBookieExposure !== true || isTennisMatchInput(input)) return null;
  return predictCounterpartyPlMatch(input, {
    direction: 'loss',
    tier: 'PREMATCH_BOOKIE_EXPOSURE_LOWER',
    ruleFamily: 'prematch-bookie-exposure-lower',
    evidenceKey: 'preMatchBookieExposureEvidence',
    confidence: 'Pre-match Bookie Exposure; uncalibrated',
    algorithmId: 'match-detail-prematch-bookie-exposure-v1',
    defaultLeague: 'Cricket matches',
    profileVersion: 'match-detail-prematch-bookie-exposure-v1',
    algorithmStrategy: 'lower-prematch-bookie-exposure',
    formatReason: (winner, p1, p2) => `${winner} selected by lower Pre-match Bookie Exposure (${p1.toFixed(2)} vs ${p2.toFixed(2)}).`,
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
  const matchDetailPick = predictMatchDetailPreMatchExposure(input);
  if (matchDetailPick) return {
    ...matchDetailPick, predictorVersion: PREDICTOR_VERSION,
    leagueRegistered: getLeagueMatchAlgorithm(input?.competitionName)?.leagueRegistered !== false,
    modelScope: 'rules', mode: DEFAULT_MATCH_MODE
  };
  const algorithm = getInputMatchAlgorithm(input);
  const bypassInPlayPnl = algorithm?.profile?.strategy === 'higher-prematch-total-vol' || isTennisMatchInput(input);
  const livePick = bypassInPlayPnl ? null : predictInPlayPnl(input);
  if (livePick) return {
    ...livePick, predictorVersion: PREDICTOR_VERSION,
    leagueRegistered: getLeagueMatchAlgorithm(input?.competitionName)?.leagueRegistered !== false,
    modelScope: 'rules', mode: DEFAULT_MATCH_MODE
  };
  const prediction = algorithm?.predict(input);
  return prediction ? {
    ...prediction, predictorVersion: PREDICTOR_VERSION,
    leagueRegistered: algorithm.leagueRegistered !== false,
    modelScope: 'rules', mode: DEFAULT_MATCH_MODE
  } : null;
}

function predictInPlayPnl(input) {
  const names = input?.teamNames;
  const status = String(input?.status || '').trim().toLowerCase().replace(/[\s_]+/g, '-');
  const pnl = input?.inPlayPnl;
  if (!Array.isArray(names) || names.length < 2
    || names.slice(0, 2).some(name => typeof name !== 'string' || !name.trim()) || !pnl) return null;
  const readPnl = value => value == null || String(value).trim() === '' ? null : Number(value);
  const team1 = readPnl(pnl.team1);
  const team2 = readPnl(pnl.team2);
  const abandoned = /^(cancelled|canceled|abandoned)$/.test(status);
  const hasInPlayValues = Number.isFinite(team1) && Number.isFinite(team2) && (team1 !== 0 || team2 !== 0);
  const liveStatus = /^(live|in-play|inplay)$/.test(status);
  const endedWithLivePnl = /^(ended|verified|pending|completed|closed|result)$/.test(status) && hasInPlayValues;
  const inPlay = !abandoned && (input?.inPlay === true || liveStatus || endedWithLivePnl || (input?.useInPlayPnl === true && hasInPlayValues));
  if (!inPlay) return null;
  if (!Number.isFinite(team1) || !Number.isFinite(team2) || team1 === team2) return null;
  const winnerIdx = team1 > team2 ? 0 : 1;
  return {
    winner: names[winnerIdx], winnerIdx,
    tier: 'IN_PLAY_HIGHER_PNL',
    ruleFamily: 'in-play-higher-pnl',
    reason: `${names[winnerIdx]} selected by higher in-play P/L (${team1.toFixed(2)} vs ${team2.toFixed(2)}).`,
    inPlayPnlEvidence: { team1, team2, winnerIdx, signalCount: 1 },
    confidence: 'In-play P/L rule; accuracy unvalidated',
    confidenceCalibrated: false, inputTiming: 'in-play-pnl',
    algorithmId: 'match-inplay-higher-pnl-v1',
    algorithmLeague: input?.competitionName || 'All leagues',
    profileVersion: 'in-play-higher-pnl-v1', algorithmStrategy: 'higher-in-play-pnl',
  };
}

export function predictLeagueTrainingFit(input) {
  if (!checkPreMatchDataQuality(input).valid) return null;
  const algorithm = getLeagueMatchAlgorithm(input?.competitionName);
  return algorithm?.profile.predictTrainingFit(input) || null;
}

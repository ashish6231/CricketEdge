import { splitMatchOutcomes } from './bookiePl.mjs';
import { getTossPlRuleDirection, isHigherLoadTossLeague, predictTossByPl } from './normalLeagueMatchPredictor.mjs';
import { getCurrentProviderTotals, providerTotalPair } from './providerTotals.mjs';

function cleanCompetition(value) {
  const s = String(value || '').trim();
  return !s || s.toLowerCase() === 'other' ? '' : s;
}

function extractCompetitionName(snapshot, competition) {
  if (typeof competition === 'string') {
    const direct = cleanCompetition(competition);
    if (direct) return direct;
  } else if (competition && typeof competition === 'object') {
    const nested = cleanCompetition(competition.competitionName || competition.seriesName || competition.league);
    if (nested) return nested;
  }
  return cleanCompetition(snapshot?.competitionName || snapshot?.seriesName || '');
}

function normalizeTossInput(snapshot, competition = '') {
  if (!snapshot || typeof snapshot !== 'object') return snapshot;
  const resolvedCompetition = extractCompetitionName(snapshot, competition);
  const currentComp = cleanCompetition(snapshot.competitionName);
  const needsComp = !currentComp && resolvedCompetition;
  const needsSport = !snapshot.sport;
  if (!needsComp && !needsSport) return snapshot;
  return {
    ...snapshot,
    ...(needsSport ? { sport: 'cricket' } : {}),
    ...(needsComp ? { competitionName: resolvedCompetition } : {}),
  };
}

function isCancelledStatus(snapshot) {
  const status = String(snapshot?.status || '').trim().toLowerCase().replace(/[\s_]+/g, '-');
  return /^(cancelled|canceled|abandoned)$/.test(status);
}

export function getTossTotalBetsPair(snapshot) {
  if (!snapshot || snapshot.error) return null;
  const fromTotals = (
    getCurrentProviderTotals(snapshot)
    || providerTotalPair(snapshot.preMatchProviderTotals)
    || providerTotalPair(snapshot.preMatchTotalBets)
    || providerTotalPair(snapshot.inPlayTotalBets)
  );
  if (fromTotals) return fromTotals;
  const names = snapshot.teamNames;
  if (Array.isArray(names) && names.length >= 2 && snapshot.teams) {
    const { t1, t2 } = splitMatchOutcomes(names);
    if (t1 && t2) {
      return providerTotalPair({
        team1: snapshot.teams[t1]?.totalBet,
        team2: snapshot.teams[t2]?.totalBet,
      });
    }
  }
  return null;
}

function predictTossByHigherLoad(snapshot) {
  if (!snapshot || snapshot.error || snapshot._seeded || isCancelledStatus(snapshot)) return null;
  const rawNames = snapshot.teamNames;
  if (!Array.isArray(rawNames) || rawNames.length < 2) return null;
  const { t1, t2 } = splitMatchOutcomes(rawNames);
  if (!t1 || !t2 || t1.toLowerCase() === t2.toLowerCase()) return null;

  const bets = getTossTotalBetsPair(snapshot);
  if (!bets || bets[0] == null || bets[1] == null) return null;
  const [b1, b2] = bets;
  if (!Number.isFinite(b1) || !Number.isFinite(b2) || b1 === b2) return null;

  const winnerIdx = b1 > b2 ? 0 : 1;
  const winnerName = winnerIdx === 0 ? t1 : t2;
  const resolvedIdx = rawNames.indexOf(winnerName);
  const finalIdx = resolvedIdx >= 0 ? resolvedIdx : winnerIdx;
  return {
    winner: winnerName,
    winnerName,
    winnerIdx: finalIdx,
    ruleDirection: null,
    direction: 'higher',
    tier: 'TOSS_HIGHER_LOAD',
    ruleFamily: 'toss-higher-load',
    loadEvidence: { team1: b1, team2: b2, winnerIdx: finalIdx, signalCount: 1, direction: 'higher' },
    bets: [b1, b2],
    confidence: 'Toss Higher Load rule',
    confidenceCalibrated: false,
    validation: 'rule-based',
    inputTiming: 'toss-load',
    algorithmId: 'toss-higher-load-v1',
    algorithmLeague: snapshot.competitionName || 'Toss Load',
    profileVersion: 'toss-higher-load-v1',
    algorithmStrategy: 'higher-toss-load',
    reason: `${winnerName} selected by higher Toss Load (${b1.toFixed(2)} vs ${b2.toFixed(2)}).`,
  };
}

export function getTossRuleDirection(snapshot, competition = '') {
  if (isCancelledStatus(snapshot)) return null;
  return getTossPlRuleDirection(normalizeTossInput(snapshot, competition));
}

export function getTossBetsRule(snapshot, competition = '') {
  if (isCancelledStatus(snapshot)) return null;
  const normalized = normalizeTossInput(snapshot, competition);
  const resolvedCompetition = extractCompetitionName(snapshot, competition) || 'All leagues';
  if (isHigherLoadTossLeague(normalized)) {
    return {
      key: 'HIGHER_LOAD',
      label: resolvedCompetition,
      direction: 'higher',
      mode: 'load',
      ruleDirection: null,
    };
  }
  const ruleDirection = getTossRuleDirection(normalized, competition);
  if (!ruleDirection) return null;
  return {
    key: ruleDirection === 'profit' ? 'PROFIT_PL' : 'LOSS_PL',
    label: resolvedCompetition,
    direction: ruleDirection === 'profit' ? 'higher' : 'lower',
    mode: 'pl',
    ruleDirection,
  };
}

/**
 * Predict toss winner:
 * - WBBL and International Twenty20 Matches -> higher Toss Load (Total Bets)
 * - ILT20, One Day Internationals, Unofficial International Matches -> Profit PL (higher Total PL)
 * - All other Cricket leagues -> Loss PL (lower Total PL)
 */
export function predictTossWinner(snapshot, competition = '') {
  const normalized = normalizeTossInput(snapshot, competition);
  if (isHigherLoadTossLeague(normalized)) {
    return predictTossByHigherLoad(normalized);
  }
  return predictTossByPl(normalized);
}

export const predictTossByBets = predictTossWinner;

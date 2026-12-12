import { finiteNumber, getSelectionStakes, splitMatchOutcomes, tradeSide } from './bookiePl.mjs';
import { calculateBackersPnl, getSelectionBackersPnl } from './backersPnl.mjs';
import { getTossPlRuleDirection, isHigherLoadTossLeague, isILT20MatchLeague, isMensBigBashLeague, predictTossByPl } from './normalLeagueMatchPredictor.mjs';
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

function readTeamMatchedAmount(snapshot, name, rawNames) {
  const rows = Array.isArray(snapshot?.teams?.[name]?.trades) ? snapshot.teams[name].trades : null;
  if (rows) {
    const validTrades = rows.filter(trade => (
      finiteNumber(trade?.size) > 0 && finiteNumber(trade?.price) > 1 && tradeSide(trade)
    ));
    if (validTrades.length > 0) {
      return validTrades.reduce((sum, trade) => sum + finiteNumber(trade.size), 0);
    }
  }
  const stakes = getSelectionStakes(snapshot, name);
  if (stakes?.totalBet != null && stakes.totalBet >= 0) {
    return stakes.totalBet;
  }
  const idx = Array.isArray(rawNames) ? rawNames.indexOf(name) : -1;
  if (idx >= 0) {
    const advTotal = finiteNumber(snapshot?.advancedMetrics?.[`team${idx + 1}`]?.totalVolume);
    if (advTotal != null && advTotal >= 0) return advTotal;
  }
  return rows ? 0 : null;
}

function predictILT20Toss(snapshot) {
  if (!snapshot || snapshot.error || snapshot._seeded || isCancelledStatus(snapshot)) return null;
  const rawNames = snapshot.teamNames;
  if (!Array.isArray(rawNames) || rawNames.length < 2) return null;
  const { t1, t2 } = splitMatchOutcomes(rawNames);
  if (!t1 || !t2 || t1.toLowerCase() === t2.toLowerCase()) return null;

  const rawM1 = readTeamMatchedAmount(snapshot, t1, rawNames);
  const rawM2 = readTeamMatchedAmount(snapshot, t2, rawNames);
  if (rawM1 == null && rawM2 == null) return null;
  const m1 = rawM1 ?? 0;
  const m2 = rawM2 ?? 0;
  const totalMatched = m1 + m2;
  if (!Number.isFinite(totalMatched) || totalMatched <= 0) return null;

  const pct1 = (m1 / totalMatched) * 100;
  const pct2 = (m2 / totalMatched) * 100;
  const pnl = calculateBackersPnl(snapshot);
  const p1 = getSelectionBackersPnl(pnl, t1);
  const p2 = getSelectionBackersPnl(pnl, t2);

  let winnerName = null;
  let ruleDirection = null;
  let tier = 'ILT20_TOSS_LESSER_MATCHED';
  let ruleFamily = 'ilt20-toss-lesser-matched';
  let algorithmStrategy = 'lesser-total-matched';
  let reason = '';

  if (m1 === m2 || (pct1.toFixed(0) === '50' && pct2.toFixed(0) === '50')) {
    if (p1 == null || p2 == null || p1 === p2) return null;
    winnerName = p1 > p2 ? t1 : t2;
    ruleDirection = 'profit';
    tier = 'ILT20_TOSS_FIFTY_FIFTY_HIGHER_PL';
    ruleFamily = 'ilt20-toss-fifty-fifty-higher-pl';
    algorithmStrategy = 'fifty-fifty-higher-pl';
    reason = `${winnerName} selected by higher/profit Backers P/L (${p1.toFixed(2)} vs ${p2.toFixed(2)}) on same Total matched.`;
  } else {
    winnerName = m1 < m2 ? t1 : t2;
    reason = `${winnerName} selected by lesser Total matched (${m1.toFixed(2)} vs ${m2.toFixed(2)}).`;
  }

  const resolvedIdx = rawNames.indexOf(winnerName);
  const finalIdx = resolvedIdx >= 0 ? resolvedIdx : (winnerName === t1 ? 0 : 1);
  return {
    winner: winnerName,
    winnerName,
    winnerIdx: finalIdx,
    ruleDirection,
    direction: ruleDirection || 'lower',
    tier,
    ruleFamily,
    matchedEvidence: { team1: m1, team2: m2, pct1, pct2, pnl1: p1, pnl2: p2, winnerIdx: finalIdx },
    confidence: 'ILT20 Toss Matched/PL rule',
    confidenceCalibrated: false,
    validation: 'rule-based',
    inputTiming: 'toss-matched',
    algorithmId: 'toss-ilt20-matched-v2',
    algorithmLeague: snapshot.competitionName || 'International League T20',
    profileVersion: 'toss-ilt20-matched-v2',
    algorithmStrategy,
    reason,
  };
}

function predictBigBashToss(snapshot) {
  if (!snapshot || snapshot.error || snapshot._seeded || isCancelledStatus(snapshot)) return null;
  const rawNames = snapshot.teamNames;
  if (!Array.isArray(rawNames) || rawNames.length < 2) return null;
  const { t1, t2 } = splitMatchOutcomes(rawNames);
  if (!t1 || !t2 || t1.toLowerCase() === t2.toLowerCase()) return null;

  const rawM1 = readTeamMatchedAmount(snapshot, t1, rawNames);
  const rawM2 = readTeamMatchedAmount(snapshot, t2, rawNames);
  const bets = getTossTotalBetsPair(snapshot);
  const pnl = calculateBackersPnl(snapshot);
  const p1 = getSelectionBackersPnl(pnl, t1);
  const p2 = getSelectionBackersPnl(pnl, t2);

  if (
    rawM1 == null || rawM2 == null || !Number.isFinite(rawM1) || !Number.isFinite(rawM2) || rawM1 === rawM2
    || !bets || bets[0] == null || bets[1] == null || !Number.isFinite(bets[0]) || !Number.isFinite(bets[1]) || bets[0] === bets[1]
    || p1 == null || p2 == null || !Number.isFinite(p1) || !Number.isFinite(p2) || p1 === p2
  ) {
    return null;
  }

  const matchedWinnerIdx = rawM1 > rawM2 ? 0 : 1;
  const betsWinnerIdx = bets[0] > bets[1] ? 0 : 1;
  const plWinnerIdx = p1 > p2 ? 0 : 1;
  if (matchedWinnerIdx !== betsWinnerIdx || betsWinnerIdx !== plWinnerIdx) return null;

  const winnerPl = plWinnerIdx === 0 ? p1 : p2;
  if (!(winnerPl > 0)) return null;

  const loserIdx = plWinnerIdx === 0 ? 1 : 0;
  const winnerName = plWinnerIdx === 0 ? t1 : t2;
  const resolvedIdx = rawNames.indexOf(winnerName);
  const finalIdx = resolvedIdx >= 0 ? resolvedIdx : plWinnerIdx;
  const matchedPair = [rawM1, rawM2];
  const pnlPair = [p1, p2];

  return {
    winner: winnerName,
    winnerName,
    winnerIdx: finalIdx,
    ruleDirection: 'profit',
    direction: 'higher',
    tier: 'BBL_TOSS_HIGHER_MATCHED_BETS_PROFIT',
    ruleFamily: 'bbl-toss-higher-matched-bets-profit',
    bblEvidence: {
      matched: matchedPair,
      bets: [bets[0], bets[1]],
      pnl: pnlPair,
      winnerIdx: finalIdx,
    },
    confidence: 'Twenty20 Big Bash Toss Confluence rule',
    confidenceCalibrated: false,
    validation: 'rule-based',
    inputTiming: 'toss-matched-bets-pl',
    algorithmId: 'toss-bbl-matched-bets-pl-v1',
    algorithmLeague: snapshot.competitionName || 'Twenty20 Big Bash',
    profileVersion: 'toss-bbl-matched-bets-pl-v1',
    algorithmStrategy: 'higher-matched-higher-bets-positive-pl',
    reason: `${winnerName} selected by higher matched volume (${matchedPair[plWinnerIdx].toFixed(2)} vs ${matchedPair[loserIdx].toFixed(2)}), higher Total bets (${bets[plWinnerIdx].toFixed(2)} vs ${bets[loserIdx].toFixed(2)}), and higher positive Backers P/L (+${pnlPair[plWinnerIdx].toFixed(2)} vs ${pnlPair[loserIdx].toFixed(2)}).`,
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
  if (isMensBigBashLeague(normalized?.competitionName, normalized)) {
    return {
      key: 'BBL_TRIPLE_CONFLUENCE',
      label: resolvedCompetition,
      direction: 'higher',
      mode: 'bbl_confluence',
      ruleDirection: 'profit',
    };
  }
  if (isILT20MatchLeague(normalized?.competitionName)) {
    return {
      key: 'ILT20_MATCHED',
      label: resolvedCompetition,
      direction: 'lower',
      mode: 'matched',
      ruleDirection: null,
    };
  }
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
 * - Twenty20 Big Bash League -> higher matched volume AND higher Total bets AND higher positive Backers P/L
 * - ILT20 -> same / 50%-50% matched -> profit Backers P/L wins; else lesser Total matched wins
 * - WBBL and International Twenty20 Matches -> higher Toss Load (Total Bets)
 * - One Day Internationals, Unofficial International Matches -> Profit PL (higher Backers P/L)
 * - All other Cricket leagues -> Loss PL (lower Backers P/L)
 */
export function predictTossWinner(snapshot, competition = '') {
  const normalized = normalizeTossInput(snapshot, competition);
  if (isMensBigBashLeague(normalized?.competitionName, normalized)) {
    return predictBigBashToss(normalized);
  }
  if (isILT20MatchLeague(normalized?.competitionName)) {
    return predictILT20Toss(normalized);
  }
  if (isHigherLoadTossLeague(normalized)) {
    return predictTossByHigherLoad(normalized);
  }
  return predictTossByPl(normalized);
}

export const predictTossByBets = predictTossWinner;

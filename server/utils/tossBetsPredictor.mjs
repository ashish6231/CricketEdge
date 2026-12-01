import { getTossPlRuleDirection, predictTossByPl } from './normalLeagueMatchPredictor.mjs';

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

export function getTossRuleDirection(snapshot, competition = '') {
  const status = String(snapshot?.status || '').trim().toLowerCase().replace(/[\s_]+/g, '-');
  if (/^(cancelled|canceled|abandoned)$/.test(status)) return null;
  return getTossPlRuleDirection(normalizeTossInput(snapshot, competition));
}

export function getTossBetsRule(snapshot, competition = '') {
  const ruleDirection = getTossRuleDirection(snapshot, competition);
  if (!ruleDirection) return null;
  const resolvedCompetition = extractCompetitionName(snapshot, competition) || 'All leagues';
  return {
    key: ruleDirection === 'profit' ? 'PROFIT_PL' : 'LOSS_PL',
    label: resolvedCompetition,
    direction: ruleDirection === 'profit' ? 'higher' : 'lower',
    ruleDirection,
  };
}

/**
 * Predict toss winner using the same Profit/Loss P/L rules as match winner predictions
 * over tennisliveload's precalculated Total PL values.
 */
export function predictTossWinner(snapshot, competition = '') {
  return predictTossByPl(normalizeTossInput(snapshot, competition));
}

export const predictTossByBets = predictTossWinner;

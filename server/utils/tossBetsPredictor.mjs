import { splitMatchOutcomes } from './bookiePl.mjs';
import { matchTeams } from '../shared/leagueFormulas.mjs';
import { getTossMarketRule, getTossPlRuleDirection, predictTossByPl } from './normalLeagueMatchPredictor.mjs';
import { getTossMatchedVolume } from './tossMarketSummary.mjs';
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

export function getTossRuleDirection(snapshot, competition = '') {
  return getTossPlRuleDirection(normalizeTossInput(snapshot, competition));
}

export function getTossBetsRule(snapshot, competition = '') {
  const { rule } = resolveTossRule(normalizeTossInput(snapshot, competition));
  return rule && { ...rule, label: extractCompetitionName(snapshot, competition) || 'All leagues' };
}

function resolveTossRule(snapshot) {
  const rule = getTossMarketRule(snapshot);
  if (rule?.mode !== 'matched' || snapshot.error || snapshot._seeded) return { rule };
  const teams = matchTeams(snapshot);
  if (!teams) return { rule };
  const [first, second] = teams.map(name => getTossMatchedVolume(snapshot, name));
  if (first == null || second == null || Math.abs(first - second) < 1e-8) return { rule };

  // Compare unrounded shares. At the threshold the lower-volume rule still applies.
  const threshold = rule.higherAbovePercent;
  const leadingShare = 100 * Math.max(first, second) / (first + second);
  const overThreshold = threshold != null && leadingShare - threshold > 1e-10;
  const activeRule = overThreshold
    ? { ...rule, key: 'MATCHED_OVER_' + threshold, direction: 'higher', description: `Over ${threshold}% of matched volume` }
    : rule;
  return { rule: activeRule, teams, first, second };
}

function predictTossByVolume(snapshot, { rule, teams, first, second }) {
  if (!teams) return null;
  const takeFirst = rule.direction === 'higher' ? first > second : first < second;
  const winnerName = teams[takeFirst ? 0 : 1];
  const winnerIdx = snapshot.teamNames.indexOf(winnerName);
  const algorithmId = rule.higherAbovePercent != null
    ? `toss-matched-over-${rule.higherAbovePercent}-else-lower-v1`
    : `toss-${rule.direction}-matched-v1`;
  return {
    winner: winnerName, winnerName, winnerIdx, direction: rule.direction, ruleDirection: null, ruleLabel: rule.description,
    tier: 'TOSS_' + rule.key, ruleFamily: 'toss-matched-volume',
    matchedEvidence: { team1: first, team2: second, winnerIdx },
    inputTiming: 'toss-matched', algorithmId, profileVersion: algorithmId,
    algorithmStrategy: rule.direction + '-matched-volume', algorithmLeague: snapshot.competitionName,
    confidence: rule.description, confidenceCalibrated: false, validation: 'rule-based',
    reason: `${winnerName} selected by ${rule.description.toLowerCase()} (${first.toFixed(2)} vs ${second.toFixed(2)}).`,
  };
}

export function predictTossWinner(snapshot, competition = '') {
  const input = normalizeTossInput(snapshot, competition);
  const context = resolveTossRule(input);
  const { rule } = context;
  if (!rule) return null;
  return rule.mode === 'matched' ? predictTossByVolume(input, context) : predictTossByPl(input);
}

export const predictTossByBets = predictTossWinner;

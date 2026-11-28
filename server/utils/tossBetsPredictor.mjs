import { getCurrentProviderTotals, providerTotalPair } from './providerTotals.mjs';

const LEAGUE_BETS_RULES = [
  {
    key: 'INTERNATIONAL_TWENTY20',
    label: 'International Twenty20',
    direction: 'higher',
    test: (comp) => comp.includes('international twenty20') || /\b(w?t20i)\b/.test(comp),
  },
  {
    key: 'WBBL',
    label: 'WBBL',
    direction: 'higher',
    test: (comp) => /\bwbbl\b/.test(comp) || comp.includes("women's big bash") || comp.includes('womens big bash'),
  },
  {
    key: 'ILT20',
    label: 'International League T20',
    direction: 'lower',
    test: (comp) => /\bilt20\b/.test(comp) || comp.includes('international league t20'),
  },
  {
    key: 'CPL',
    label: 'Caribbean Premier League',
    direction: 'lower',
    test: (comp) => comp.includes('caribbean premier league') || comp.includes('carribean premier league') || /\b(w?cpl)\b/.test(comp),
  },
  {
    key: 'ETPL',
    label: 'ETPL',
    direction: 'higher',
    test: (comp) => /\betpl\b/.test(comp) || comp.includes('european t20 premier league'),
  },
];

function cleanCompetition(value) {
  const s = String(value || '').trim();
  return !s || s.toLowerCase() === 'other' ? '' : s.toLowerCase();
}

function extractCompetitionText(snapshot, competition) {
  if (typeof competition === 'string') {
    const direct = cleanCompetition(competition);
    if (direct) return direct;
  } else if (competition && typeof competition === 'object') {
    const nested = cleanCompetition(competition.competitionName || competition.seriesName || competition.league);
    if (nested) return nested;
  }
  return cleanCompetition(snapshot?.competitionName || snapshot?.seriesName || '');
}

export function getTossBetsRule(snapshot, competition = '') {
  const comp = extractCompetitionText(snapshot, competition);
  if (!comp) return null;
  return LEAGUE_BETS_RULES.find((rule) => rule.test(comp)) || null;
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
    return providerTotalPair({
      team1: snapshot.teams[names[0]]?.totalBet,
      team2: snapshot.teams[names[1]]?.totalBet,
    });
  }
  return null;
}

/**
 * Predict toss winner solely from Total Bets for configured leagues:
 * - International Twenty20, WBBL, ETPL -> higher total bets wins
 * - International League T20 (ILT20), Caribbean Premier League -> lower total bets wins
 */
export function predictTossByBets(snapshot, competition = '') {
  if (!snapshot || snapshot.error) return null;
  const teamNames = snapshot.teamNames;
  if (!Array.isArray(teamNames) || teamNames.length < 2) return null;
  const t1 = String(teamNames[0] || '').trim();
  const t2 = String(teamNames[1] || '').trim();
  if (!t1 || !t2 || t1.toLowerCase() === t2.toLowerCase()) return null;

  const rule = getTossBetsRule(snapshot, competition);
  if (!rule) return null;

  const bets = getTossTotalBetsPair(snapshot);
  if (!bets || bets[0] == null || bets[1] == null) return null;
  const [b1, b2] = bets;
  if (b1 === b2) return null;

  const winnerIdx = rule.direction === 'higher' ? (b1 > b2 ? 0 : 1) : (b1 < b2 ? 0 : 1);
  const winnerName = winnerIdx === 0 ? t1 : t2;
  return {
    winner: winnerName,
    winnerName,
    winnerIdx,
    leagueKey: rule.key,
    leagueLabel: rule.label,
    direction: rule.direction,
    bets: [b1, b2],
  };
}

const { getFilters, filterHistory, historyOrder } = require('./analytics');
const { labelKey } = require('./scoring');

const recentWindow = 365 * 86_400_000;
const emptyLineups = { status: 'unconfirmed', teamA: [], teamB: [] };

function historicalTeamNames(name) {
  const key = labelKey(name);
  if (key === 'sharjah warriors' || key === 'sharjah warriorz') return ['sharjah warriors', 'sharjah warriorz'];
  return [name];
}

async function recentParticipants(prisma, where, key) {
  const names = historicalTeamNames(key);
  const match = await prisma.studioHistoryMatch.findFirst({
    where: { ...where, OR: [{ teamAKey: { in: names } }, { teamBKey: { in: names } }], appearances: { some: {} } },
    orderBy: historyOrder,
    select: { id: true, playedOn: true, appearances: { orderBy: { name: 'asc' }, select: { team: true, name: true, playerKey: true } } },
  });
  if (!match) return null;
  const players = match.appearances.filter(player => names.includes(labelKey(player.team)))
    .map(player => ({ name: player.name, key: player.playerKey }));
  return players.length ? { matchId: match.id, date: match.playedOn.toISOString().slice(0, 10), players } : null;
}

async function resolveLineups(prisma, fixture, aKey, bKey) {
  const lineups = fixture.lineups || emptyLineups;
  if (lineups.teamA?.length || lineups.teamB?.length || !['scheduled', 'live'].includes(fixture.status)) return lineups;
  const where = filterHistory(fixture, getFilters());
  if (!where) return lineups;
  const cutoff = Math.min(+where.playedOn.lt, Date.now());
  const dateRange = { ...where, playedOn: { gte: new Date(cutoff - recentWindow), lt: new Date(cutoff) } };
  const [a, b] = await Promise.all([recentParticipants(prisma, dateRange, aKey), recentParticipants(prisma, dateRange, bKey)]);
  if (!a && !b) return lineups;
  return {
    status: 'recent',
    source: 'https://cricsheet.org/',
    records: { teamA: a && { matchId: a.matchId, date: a.date }, teamB: b && { matchId: b.matchId, date: b.date } },
    teamA: a?.players || [],
    teamB: b?.players || [],
  };
}

module.exports = { resolveLineups, historicalTeamNames };

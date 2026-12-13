/**
 * Helpers that strip unused large fields (e.g. `allTrades`, list `sessionTable`)
 * from snapshots and match-list payloads before Redis storage or socket delivery.
 */

function stripUnusedSnapshotFields(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return snapshot;
  if (!Object.prototype.hasOwnProperty.call(snapshot, 'allTrades')) return snapshot;
  const { allTrades: _unusedAllTrades, ...clean } = snapshot;
  return clean;
}

function pickCricketMeta(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return snapshot;
  return {
    ...(snapshot.matchId != null ? { matchId: snapshot.matchId } : {}),
    ...(snapshot.matchName ? { matchName: snapshot.matchName } : {}),
    ...(Array.isArray(snapshot.teamNames) ? { teamNames: snapshot.teamNames } : {}),
    ...(snapshot.competitionName ? { competitionName: snapshot.competitionName } : {}),
    ...(snapshot.status != null ? { status: snapshot.status } : {}),
    ...(snapshot.inPlay !== undefined ? { inPlay: snapshot.inPlay } : {}),
    ...(snapshot.startTime != null ? { startTime: snapshot.startTime } : {}),
  };
}

function pickCrexListOdds(odds) {
  if (!odds || typeof odds !== 'object') return odds || null;
  if (!Object.prototype.hasOwnProperty.call(odds, 'sessionTable')) return odds;
  const { sessionTable: _unusedSessionTable, ...summaryOdds } = odds;
  return summaryOdds;
}

function pickCrexTossMeta(crex) {
  if (!crex || typeof crex !== 'object') return null;
  const tossText = crex.tossText || crex.scorecard?.tossText || null;
  if (!tossText) return null;
  return {
    tossText,
    ...(crex.scorecard?.tossText ? { scorecard: { tossText: crex.scorecard.tossText } } : {}),
  };
}

module.exports = {
  stripUnusedSnapshotFields,
  pickCricketMeta,
  pickCrexListOdds,
  pickCrexTossMeta,
};

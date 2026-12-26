export function isCompleteMatchBundle(bundle) {
  if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) return false
  return ['cricket', 'toss', 'session', 'crex'].some(key => Object.prototype.hasOwnProperty.call(bundle, key))
}

export function hasTossSnapshot(bundle) {
  return isCompleteMatchBundle(bundle) && bundle.toss && typeof bundle.toss === 'object' && !bundle.toss.error
}

// A fixture header can carry a final status and a fresh serverTime before
// the market has arrived. Neither makes it a usable detail snapshot.
export function hasMatchReadings(snapshot) {
  if (!snapshot || snapshot.error || snapshot._seeded || !Array.isArray(snapshot.teamNames) || snapshot.teamNames.length < 2) return false
  const numeric = v => v != null && v !== '' && Number.isFinite(Number(v))
  if (Object.values(snapshot.teams || {}).some(team =>
    team?.trades?.length || numeric(team?.pnlIfWins) || Number(team?.totalBet) > 0)) return true
  return ['team1', 'team2'].some(key =>
    [snapshot.preMatchPnl, snapshot.inPlayPnl, snapshot.preMatchTotalBets, snapshot.inPlayTotalBets,
      snapshot.deepMetrics?.totals, snapshot.preMatchProviderTotals].some(pair => numeric(pair?.[key])) ||
    [snapshot.preMatchVolume, snapshot.inPlayVolume, snapshot.advancedMetrics].some(pair =>
      ['back', 'lay', 'totalVolume'].some(field => numeric(pair?.[key]?.[field]))))
}

const { isTerminalOrLiveStatus } = require('../shared/matchStatus');
const { providerStartTime } = require('../utils/providerTotals.mjs');
const { matchFlowPhase, observeMatchFlow, savedMatchFlow } = require('../utils/preMatchFlow.mjs');
const { trackFlowWindows } = require('./tossFlowTracker');

function updateReading(windows, key, view, info, now, saved) {
  const observation = observeMatchFlow(view, now);
  if (!observation || (saved && observation.at <= saved.at)) return saved;
  const result = trackFlowWindows(windows, key, view, info, observation.stakes, observation.at);
  if (!result) return saved;
  const reading = { ...observation, ...result.flow };
  // Repeated identical polls still build history, without rewriting the entire
  // provider totals file or publishing another snapshot just for the clock.
  const changed = !saved || ['stakes', 'pnl', 'five', 'ten', 'cancelled', 'removed'].some(field =>
    JSON.stringify(reading[field]) !== JSON.stringify(saved[field]));
  return changed ? reading : saved;
}

function attachMatchFlow(windows, key, snapshot, previous, { matchId, matchInfo, flowObservation, now }) {
  const fixture = flowObservation?.fixture;
  const view = {
    ...snapshot, matchId,
    crex: flowObservation?.crex || snapshot.crex || matchInfo?.crex,
    inPlay: snapshot.inPlay || fixture?.inPlay || matchInfo?.inplay || fixture?.inplay,
    actualWinner: snapshot.actualWinner || matchInfo?.actualWinner || fixture?.actualWinner,
    status: isTerminalOrLiveStatus(fixture?.status) ? fixture.status : snapshot.status,
    preMatchFlowClosed: snapshot.preMatchFlowClosed ||
      (previous?.startTime === snapshot.startTime && previous?.preMatchFlowClosed),
  };
  const phase = matchFlowPhase(view, now);
  let saved = savedMatchFlow(view, previous?.preMatchFlow);
  const incoming = savedMatchFlow(view, snapshot.preMatchFlow);
  if (incoming && (!saved || incoming.at > saved.at)) saved = incoming;

  // Only ingest creates samples. Multiple HTTP readers cannot add fills.
  const fixtureStart = providerStartTime(fixture) ?? snapshot.startTime;
  if (phase === 'open' && flowObservation && fixtureStart === snapshot.startTime) {
    saved = updateReading(windows, key, view, matchInfo, now, saved);
  }
  if (phase === 'closed' || phase === 'void') windows.delete(key);
  const closedEarly = view.preMatchFlowClosed || (phase === 'closed' && now < snapshot.startTime);
  return {
    ...snapshot,
    ...(saved || snapshot.preMatchFlow ? { preMatchFlow: saved } : {}),
    ...(closedEarly ? { preMatchFlowClosed: true } : {}),
  };
}

module.exports = { attachMatchFlow };

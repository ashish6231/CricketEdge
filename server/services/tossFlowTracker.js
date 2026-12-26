const { finiteNumber } = require('../utils/bookiePl.mjs');
const { providerStartTime } = require('../utils/providerTotals.mjs');
const { flowAmounts, tossFlowPhase, tossFlowSignals, tossFlowTime, tossStakes } = require('../utils/tossFlow.mjs');

const FIVE = 300_000;
const TOLERANCE = 15_000;

function bestQuote(runner, side) {
  const key = side === 'back' ? 'availableToBack' : 'availableToLay';
  const level = (runner?.ex?.[key] ?? runner?.[key])?.[0];
  const price = finiteNumber(level?.price ?? runner?.[side] ?? runner?.[side + 'Price']);
  const size = finiteNumber(level?.size ?? runner?.[side + 'Size']);
  return price > 1 && size > 0 ? { price, size } : null;
}

function quotes(names, runners) {
  if (!Array.isArray(runners)) return null;
  const book = names.map(name => {
    const runner = runners.find(r => (r?.runnerName || r?.name || r?.team) === name);
    // Liquidity available TO lay is a resting back order, and vice versa.
    return { back: bestQuote(runner, 'lay'), lay: bestQuote(runner, 'back') };
  });
  return book.every(row => row.back && row.lay) ? book : null;
}

// A shrinking quote is only a proxy for cancellations. Compare the same
// visible prices on both teams and conservatively discount possible fills.
function trackRemoved(state, book, matched, at) {
  const last = state.quote;
  state.quote = book ? { book, matched, at } : null;
  if (!last || !book || at <= last.at || at - last.at > 90_000) return;
  const removed = [0, 0];
  for (const i of [0, 1]) {
    const fills = matched[i] - last.matched[i];
    if (fills < 0) return;
    for (const side of ['back', 'lay']) {
      const before = last.book[i][side], after = book[i][side];
      if (before.price !== after.price) return;
      removed[side === 'back' ? i : 1 - i] += Math.max(0, before.size - after.size - fills);
    }
  }
  if (removed[0] + removed[1] > 0.000001) {
    state.removed ??= [0, 0];
    for (const i of [0, 1]) state.removed[i] += removed[i];
  }
}

function windowDelta(samples, at, minutes, current) {
  const cutoff = at - minutes * 60_000;
  const before = samples.findLast(row => row.at <= cutoff);
  if (!before || cutoff - before.at > TOLERANCE) return null;
  return current.map((v, i) => Math.max(0, v - before.amounts[i]));
}

// Windows are derived from cumulative stakes on the ingest worker only.
function trackFlowWindows(states, id, snapshot, info, stakes, at, phaseFor) {
  const names = snapshot.teamNames;
  const reversed = names[0] > names[1];
  const order = pair => pair && reversed ? [pair[1], pair[0]] : pair;
  const key = JSON.stringify([providerStartTime(snapshot), ...order(names)]);
  const amounts = order(flowAmounts(stakes));
  const values = order(stakes);
  let state = states.get(id);
  if (!state || state.key !== key) {
    state = { key, samples: [] };
    states.set(id, state);
  }
  const previous = state.samples.at(-1);
  if (previous && at < previous.at) return null;
  const phase = phaseFor ? phaseFor(state) : 'open';
  if (previous && values.some((v, i) => v.back < previous.stakes[i].back - 1e-6 || v.lay < previous.stakes[i].lay - 1e-6)) {
    state.samples.length = 0;
    state.quote = state.removed = null;
    if (phase === 'open') state.forecast = null;
  }
  const samples = state.samples;
  while (samples.length && samples[0].at < at - 2 * FIVE - TOLERANCE) samples.shift();
  if (phase === 'open' || phase === 'locked') {
    const book = quotes(order(names), snapshot.runners) ?? quotes(order(names), info?.runners);
    trackRemoved(state, book, values.map(v => v.back + v.lay), at);
  }
  const flow = {
    five: order(windowDelta(samples, at, 5, amounts)),
    ten: order(windowDelta(samples, at, 10, amounts)),
    removed: order(state.removed) ?? null,
  };
  // At most one point per second, even with multiple viewers.
  if (samples.length && Math.floor(at / 1000) === Math.floor(samples.at(-1).at / 1000)) samples.pop();
  samples.push({ at, amounts, stakes: values });
  return { state, phase, flow };
}

function trackTossFlow(states, id, snapshot, info, now = Date.now()) {
  const stakes = tossStakes(snapshot);
  const at = tossFlowTime(snapshot);
  if (!stakes || !at) return snapshot;
  const result = trackFlowWindows(states, id, snapshot, info, stakes, at, state =>
    tossFlowPhase(snapshot, state.closed || Boolean(info?.actualWinner || info?.tossText), now));
  if (!result) return snapshot;
  const { state, phase, flow } = result;
  if (phase === 'closed' || phase === 'void') state.closed = true;
  if (phase === 'void') state.forecast = null;
  const enriched = { ...snapshot, tossFlow: flow };
  if (phase === 'open') {
    const pick = tossFlowSignals(enriched)?.pick;
    state.forecast = pick ? { ...pick, at } : null;
  }
  if (state.closed) flow.closed = true;
  if (state.forecast && phase !== 'void') flow.forecast = state.forecast;
  return enriched;
}

module.exports = { trackTossFlow, trackFlowWindows };

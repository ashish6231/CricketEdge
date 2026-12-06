import { finiteNumber } from './bookiePl.mjs';

function matchesReportedVolume(volume, reported) {
  if (reported == null) return true;
  // The exchange reports currency totals to two decimal places.
  const tolerance = 0.01 + Number.EPSILON * Math.max(volume, reported) * 2;
  if (volume === 0 || reported <= 0) return volume === reported;
  return Math.abs(volume - reported) <= tolerance;
}

/** Backers' outcome P/L from a single unrounded traded-volume snapshot (raw 1×). */
export function calculateBackersPnl(market) {
  const runners = market?.runners;
  if (!Array.isArray(runners) || !runners.length) return null;
  const namedSelections = Array.isArray(market.teamNames) ? market.teamNames.filter(Boolean).length : 0;
  if (Math.max(namedSelections, finiteNumber(market.numberOfRunners) ?? 0) > runners.length) return null;

  let marketStake = 0;
  const selections = new Map();
  for (const runner of runners) {
    const ladder = runner?.ex?.tradedVolume ?? runner?.tradedVolume;
    const reported = finiteNumber(runner?.totalMatched);
    if (runner?.status === 'REMOVED' && (reported ?? 0) === 0 && (ladder == null || ladder.length === 0)) continue;
    if (!Array.isArray(ladder)) return null;

    let stake = 0;
    let grossReturn = 0;
    for (const level of ladder) {
      const price = finiteNumber(level?.price);
      const size = finiteNumber(level?.size);
      if (!(price > 0 && size > 0)) continue;
      stake += size;
      grossReturn += size * price;
    }
    if (!Number.isFinite(grossReturn) || !matchesReportedVolume(stake, reported)) return null;

    const { selectionId } = runner;
    const handicap = runner.handicap ?? 0;
    const runnerName = runner.runnerName || runner.name || runner.team || null;
    const key = selectionId == null ? runnerName : JSON.stringify([String(selectionId), Number(handicap)]);
    if (!key || selections.has(key)) return null;
    marketStake += stake;
    selections.set(key, { selectionId, handicap, runnerName, grossReturn });
  }

  if (!selections.size || !Number.isFinite(marketStake) || !matchesReportedVolume(marketStake, finiteNumber(market.totalMatched))) return null;
  return [...selections.values()].map(({ grossReturn, ...selection }) => ({
    ...selection,
    pnl: grossReturn - marketStake,
  }));
}

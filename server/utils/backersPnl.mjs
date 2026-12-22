import { calcBookiePlMulti, finiteNumber, isDrawOutcomeName } from './bookiePl.mjs';

const outcomeKey = name => isDrawOutcomeName(name) ? 'draw' : String(name ?? '').trim().toLowerCase();

export function getSelectionBackersPnl(rows, name) {
  const key = outcomeKey(name);
  return rows?.find(row => outcomeKey(row.runnerName) === key)?.pnl ?? null;
}

/** Net customer P/L if each runner wins, from the same side-tagged matched trades as the graph. */
export function calculateBackersPnl(market) {
  if (!market?.teams || market._seeded || market.error) return null;

  const tradesByOutcome = new Map();
  for (const [name, team] of Object.entries(market.teams)) {
    const key = outcomeKey(name);
    if (!key || tradesByOutcome.has(key) || !Array.isArray(team?.trades)) return null;
    tradesByOutcome.set(key, { name, trades: team.trades });
  }

  const runners = Array.isArray(market.runners) ? market.runners : [];
  const runnersByOutcome = new Map();
  let removedCount = 0;
  for (const runner of runners) {
    const key = outcomeKey(runner?.runnerName || runner?.name || runner?.team);
    if (runner?.status === 'REMOVED') {
      removedCount++;
      // Historical bets on withdrawn runners may require exchange adjustments.
      if (tradesByOutcome.get(key)?.trades.length) return null;
      tradesByOutcome.delete(key);
    } else if (key) {
      if (!tradesByOutcome.has(key) || runnersByOutcome.has(key)) return null;
      runnersByOutcome.set(key, runner);
    }
  }
  const declared = Array.isArray(market.teamNames) ? market.teamNames.map(outcomeKey) : [];
  const runnerCount = Math.max(finiteNumber(market.numberOfRunners) ?? 0, runners.length) - removedCount;
  if (tradesByOutcome.size < Math.max(2, runnerCount) || declared.some(key => !tradesByOutcome.has(key))) return null;

  const selections = [...tradesByOutcome.values()];
  if (!market.tradesComplete && !selections.some(selection => selection.trades.some(t => finiteNumber(t?.size) > 0))) return null;

  // The bookie takes the opposite side of each recorded Back or Lay at its matched odds.
  const bookie = calcBookiePlMulti(Object.fromEntries(selections.map(({ name, trades }) => [name, trades])));
  if (selections.some(({ name }) => !Number.isFinite(bookie[name]))) return null;
  return selections.map(({ name }) => {
    const runner = runnersByOutcome.get(outcomeKey(name));
    return {
      runnerName: name,
      selectionId: runner?.selectionId,
      handicap: runner?.handicap ?? 0,
      pnl: bookie[name] === 0 ? 0 : -bookie[name],
    };
  });
}

/** The match and toss cards and automatic toss rule use the same signed P/L. */
export function getCricketOverviewPnl(snapshot) {
  if (!snapshot || snapshot.error || snapshot._seeded) return null;
  const reported = [];
  const addValue = (runnerName, pnl) => {
    if (runnerName && pnl != null && getSelectionBackersPnl(reported, runnerName) == null) {
      reported.push({ runnerName, pnl });
    }
  };
  const teams = Object.entries(snapshot.teams || {});
  for (const [name, team] of teams) addValue(name, finiteNumber(team?.pnlIfWins));
  if (Array.isArray(snapshot.backersPnl)) {
    for (const row of snapshot.backersPnl) addValue(row?.runnerName, finiteNumber(row?.pnl));
  }

  // For missing feed values only, convert customer settlement to the pnlIfWins sign.
  if (teams.some(([name]) => getSelectionBackersPnl(reported, name) == null)) {
    for (const row of calculateBackersPnl(snapshot) || []) {
      addValue(row.runnerName, row.pnl === 0 ? 0 : -row.pnl);
    }
  }
  return reported.length ? reported : null;
}

function matchesReportedVolume(volume, reported) {
  if (reported == null) return true;
  // The exchange reports currency totals to two decimal places.
  const tolerance = 0.01 + Number.EPSILON * Math.max(volume, reported) * 2;
  if (volume === 0 || reported <= 0) return volume === reported;
  return Math.abs(volume - reported) <= tolerance;
}

/** Backers' outcome P/L from a single unrounded traded-volume snapshot (raw 1×). */
export function calculateTradedBackersPnl(market) {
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

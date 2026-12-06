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

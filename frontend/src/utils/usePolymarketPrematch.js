import { useEffect, useMemo, useState } from 'react'
import { collectContracts, preMatch, cricketCheckpoints, nextCricketRefresh } from '../../../server/shared/polymarketPrematch.mjs'
import { getPolymarketActivity } from '../api'
import study from './polymarketStudy.json'

export function boardReplay(sport, match) {
  const preview = study[sport]?.previews[match.id]
  if (!preview || preview[0] !== Date.parse(match.start) ||
    preview[1] !== match.outcomes.map(r => r.marketId).join('-') ||
    [preview[2], ...(preview[6] || []).map(t => t.pick)].some(pick => pick && !match.outcomes.some(r => r.name === pick))) return null
  // Older study previews also contain a +18 reading. Only reuse cutoffs
  // that actually belong to the current prediction timeline.
  const opening = preview[6]?.filter(t => (t.seconds === 300 || t.seconds % 600 === 0)
    && preview[0] + t.seconds * 1000 <= Date.now())
  return { pick: preview[2], probability: preview[3], band: preview[4], issue: preview[5], opening }
}

// Use the same contract history for pre-match charts and predictions. A view
// change must not turn the selected Yes/No leg into the whole match forecast.
export function usePrematch(sport, data, view) {
  const { summary, markets } = data
  const [retry, setRetry] = useState(0)
  const [result, setResult] = useState(null)
  const kind = view === 'match' || view === 'toss' ? view : null
  const minutes = kind === 'toss' ? 60 : 5
  const fixed = Date.now() >= Date.parse(summary.start) - minutes * 60000
  const marketKey = JSON.stringify(markets.filter(m => m.kind === kind)
    .map(m => ({ id: m.id, contract: m.contract, runners: m.runners.map(({ name }) => ({ name })) })))
  const group = useMemo(() => JSON.parse(marketKey), [marketKey])
  const identity = [sport, summary.id, summary.start, kind, ...group.map(m => m.id)].join('/')
  const refresh = fixed ? null : markets
  // The pre-match view locks at −5. Wake up for each cricket reading even
  // if the board has stopped polling. Recheck once after the 10s API cache.
  useEffect(() => {
    if (sport !== 'cricket' || kind !== 'match' || !group.length || summary.state === 'finished') return
    const now = Date.now()
    const next = nextCricketRefresh(summary.start, now)
    if (!next) return
    const timer = setTimeout(() => setRetry(n => n + 1), Math.min(next - now, 2147483647))
    return () => clearTimeout(timer)
  }, [sport, kind, summary.start, summary.state, group, retry])
  useEffect(() => {
    if (!kind || !group.length || !sport) return
    let disposed = false
    const snapshot = Date.now()
    collectContracts(group, (id, cursor) => getPolymarketActivity(sport, summary.id, id, cursor), () => disposed)
      .then(contracts => {
        if (disposed) return
        const input = { contracts, kind, sport, start: summary.start, now: snapshot,
          state: summary.state, finishedAt: summary.finishedAt }
        const replay = preMatch(input)
        const windows = kind === 'match' && [60, 30, 15, 5]
          .filter(min => Date.parse(summary.start) - min * 60000 <= snapshot)
          .map(minutes => preMatch({ ...input, minutes }))
        const before = {}
        for (const [index, item] of group.entries()) {
          if (contracts[index].complete) before[item.id] = contracts[index].trades.filter(t => t.at < Date.parse(summary.start))
        }
        const error = contracts.some(c => !c.complete)
        setResult({ identity, replay, windows, before, error, opening: error ? null : cricketCheckpoints(input) })
      })
      .catch(() => { if (!disposed) setResult({ identity, error: true }) })
    return () => { disposed = true }
  }, [identity, refresh, retry, group, sport, summary.id, summary.start, summary.state, summary.finishedAt, kind])
  const current = result?.identity === identity ? result : null
  return { ...current, retry: () => { setResult(null); setRetry(n => n + 1) } }
}

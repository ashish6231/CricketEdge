import { cricketOpening, CRICKET_CHECKPOINTS } from '../../../server/shared/polymarketPrematch.mjs'

export const horizons = Array.from({ length: 61 }, (_, i) => i * 30)

export function openingSeries(input) {
  return Object.fromEntries(horizons.map(seconds => {
    const { pick, probability, issue, openingTrades } = cricketOpening(input, seconds)
    return [seconds, { pick, probability, issue, openingTrades }]
  }))
}

// Keep the original cohort fixed. If a later price is missing or tied,
// keep the original side for comparison and flag it as a fallback.
export function scoreTiming(matches) {
  const settled = matches.filter(s => s.winner)
  const fixed = settled.filter(s => s.replay.pick)
  const before = fixed.filter(s => s.winner === s.replay.pick).length
  const slots = horizons.map(seconds => {
    const fresh = settled.filter(s => s.series[seconds].pick)
    const paired = fresh.filter(s => s.replay.pick)
    const changed = paired.filter(s => s.replay.pick !== s.series[seconds].pick)
    const correct = list => list.filter(s => s.series[seconds].pick === s.winner).length
    const gained = correct(changed)
    const lost = changed.filter(s => s.replay.pick === s.winner).length
    return {
      seconds, hits: before + gained - lost, gained, lost, changed: changed.length,
      fresh: fresh.length, freshHits: correct(fresh), paired: paired.length,
      pairedBefore: paired.filter(s => s.replay.pick === s.winner).length, pairedAfter: correct(paired),
    }
  })
  return { total: matches.length, settled: settled.length, n: fixed.length, before, slots }
}

// Choose using the development batch alone. A one percentage point
// tolerance favours an earlier reading when a few games separate times.
export function chooseTiming(discovery) {
  const timed = discovery.slots.filter(s => s.seconds > 0 && s.paired)
  if (!timed.length) return null
  const best = timed.reduce((a, b) => a.hits >= b.hits ? a : b)
  const earliest = timed.find(s => 100 * (best.hits - s.hits) <= discovery.n)
  return { best: best.seconds, earliest: earliest.seconds }
}

export function timingBreakdown(matches) {
  const fixed = matches.filter(s => s.winner && s.replay.pick)
  const last = CRICKET_CHECKPOINTS.at(-1)
  const overview = list => ({
    n: list.length,
    before: list.filter(s => s.replay.pick === s.winner).length,
    after: list.filter(s => (s.series[last].pick || s.replay.pick) === s.winner).length,
  })
  const common = fixed.filter(s => CRICKET_CHECKPOINTS.every(t => s.series[t].pick))
  return {
    common: { ...overview(common), hits: CRICKET_CHECKPOINTS.map(t => common.filter(s => s.series[t].pick === s.winner).length) },
    bands: Object.fromEntries(['strong', 'moderate', 'close', 'threeWay'].map(band =>
      [band, overview(fixed.filter(s => s.replay.signal.band === band))])),
  }
}

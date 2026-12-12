import { finiteNumber, getSelectionStakes, splitMatchOutcomes, timestamp } from './bookiePl.js'

const clamp = (value, min, max) => Math.max(min, Math.min(max, value))

export const ODDS_ZONES = [
  { key: 'ultraLow', label: '1.01–1.30', tag: 'Deep Base', min: 1.0, max: 1.3 },
  { key: 'fav', label: '1.31–1.99', tag: 'Fav Control', min: 1.3, max: 1.999999 },
  { key: 'flip', label: '2.00–3.50', tag: 'Flip Zone', min: 2.0, max: 3.5 },
  { key: 'underdog', label: '3.50+', tag: 'Longshot', min: 3.5, max: Infinity },
]

export const ROLLING_WINDOWS = [
  { key: '1m', label: '1m', ms: 60_000 },
  { key: '3m', label: '3m', ms: 180_000 },
  { key: '5m', label: '5m', ms: 300_000 },
]

function resolveZoneKey(price) {
  if (price <= 1.3) return 'ultraLow'
  if (price < 2.0) return 'fav'
  if (price <= 3.5) return 'flip'
  return 'underdog'
}

/** Bucket a runner's traded orderBook into cricket odds zones to expose real liquidity bases. */
export function buildOddsZoneProfile(orderBook = []) {
  const zones = Object.fromEntries(
    ODDS_ZONES.map(zone => [zone.key, { ...zone, back: 0, lay: 0, total: 0, pctOfTeam: 0, backSharePct: null }])
  )

  let totalTraded = 0
  let under145Total = 0
  let under230Total = 0
  let over350Total = 0
  let minTradedPrice = null
  let maxTradedPrice = null
  let peakPrice = null
  let peakVolume = 0

  for (const row of Array.isArray(orderBook) ? orderBook : []) {
    const price = finiteNumber(row?.price)
    const total = finiteNumber(row?.traded ?? row?.totalVol) ?? ((finiteNumber(row?.back) || 0) + (finiteNumber(row?.lay) || 0))
    if (!(price > 1 && total > 0)) continue

    const back = finiteNumber(row?.back) || 0
    const lay = finiteNumber(row?.lay) || 0
    const zone = zones[resolveZoneKey(price)]
    zone.back += back
    zone.lay += lay
    zone.total += total
    totalTraded += total

    if (price <= 1.45) under145Total += total
    if (price <= 2.3) under230Total += total
    if (price > 3.5) over350Total += total
    if (minTradedPrice == null || price < minTradedPrice) minTradedPrice = price
    if (maxTradedPrice == null || price > maxTradedPrice) maxTradedPrice = price
    if (total > peakVolume) {
      peakVolume = total
      peakPrice = price
    }
  }

  for (const zone of Object.values(zones)) {
    zone.pctOfTeam = totalTraded > 0 ? (zone.total / totalTraded) * 100 : 0
    const sideTotal = zone.back + zone.lay
    zone.backSharePct = sideTotal > 0 ? (zone.back / sideTotal) * 100 : null
  }

  return {
    zones: ODDS_ZONES.map(zone => zones[zone.key]),
    byKey: zones,
    totalTraded,
    under145Total,
    under230Total,
    over350Total,
    under145Pct: totalTraded > 0 ? (under145Total / totalTraded) * 100 : 0,
    under230Pct: totalTraded > 0 ? (under230Total / totalTraded) * 100 : 0,
    minTradedPrice,
    maxTradedPrice,
    peakPrice,
    peakVolume,
  }
}

function summarizeWindowTrades(points, fromTs, toTs) {
  let backVol = 0
  let layVol = 0
  let totalVol = 0
  let priceWeighted = 0
  let tradeCount = 0
  let startPrice = null
  let endPrice = null
  let minPrice = null
  let maxPrice = null

  for (const pt of points) {
    const ts = finiteNumber(pt?.timestamp)
    const price = finiteNumber(pt?.price)
    const volume = finiteNumber(pt?.volume)
    if (ts == null || ts < fromTs || ts > toTs || !(price > 1) || !(volume > 0)) continue

    const back = finiteNumber(pt?.backVol) ?? (pt?.side === 'back' ? volume : 0)
    const lay = finiteNumber(pt?.layVol) ?? (pt?.side === 'lay' ? volume : 0)
    backVol += back
    layVol += lay
    totalVol += volume
    priceWeighted += price * volume
    tradeCount += 1

    if (startPrice == null) startPrice = price
    endPrice = price
    if (minPrice == null || price < minPrice) minPrice = price
    if (maxPrice == null || price > maxPrice) maxPrice = price
  }

  const sideSum = backVol + layVol
  const backPct = sideSum > 0 ? (backVol / sideSum) * 100 : null
  const startProb = startPrice > 1 ? 100 / startPrice : null
  const endProb = endPrice > 1 ? 100 / endPrice : null
  const probDelta = startProb != null && endProb != null ? endProb - startProb : null
  const maxProbJump = maxPrice > 1 && endPrice > 1 ? (100 / endPrice) - (100 / maxPrice) : null
  const vwap = totalVol > 0 ? priceWeighted / totalVol : null

  return {
    backVol,
    layVol,
    totalVol,
    tradeCount,
    netBack: backVol - layVol,
    backPct,
    vwap,
    startPrice,
    endPrice,
    minPrice,
    maxPrice,
    startProb,
    endProb,
    probDelta,
    maxProbJump,
  }
}

/** Aggregate 1m / 3m / 5m rolling windows from chronological trade series relative to anchorTime. */
export function computeRollingWindows(timeSeries = [], anchorTime = null) {
  const valid = (Array.isArray(timeSeries) ? timeSeries : []).filter(
    pt => finiteNumber(pt?.timestamp) != null && finiteNumber(pt?.price) > 1 && finiteNumber(pt?.volume) > 0
  )
  const resolvedAnchor = anchorTime ?? valid.at(-1)?.timestamp ?? null
  if (resolvedAnchor == null || !valid.length) {
    return Object.fromEntries(
      ROLLING_WINDOWS.map(({ key }) => [key, { ...summarizeWindowTrades([], 0, 0), surgeVs5m: null }])
    )
  }

  const byKey = {}
  for (const { key, ms } of ROLLING_WINDOWS) {
    byKey[key] = summarizeWindowTrades(valid, resolvedAnchor - ms, resolvedAnchor)
  }

  const avg5mPerMin = byKey['5m'].totalVol > 0 ? byKey['5m'].totalVol / 5 : 0
  for (const { key, ms } of ROLLING_WINDOWS) {
    const mins = ms / 60_000
    byKey[key].surgeVs5m = avg5mPerMin > 0 && byKey[key].totalVol > 0
      ? (byKey[key].totalVol / mins) / avg5mPerMin
      : null
  }
  return byKey
}

/**
 * Inspect live Betfair ladder around the current price.
 * Exchange convention:
 * - availableToBack (`row.back`): maker lay offers waiting to be backed -> resists downward odds drop until eaten
 * - availableToLay (`row.lay`): maker back offers acting as support floor -> limits upward drift
 */
export function analyzeLadderPressure(liquidityBook = [], currentOdds = {}, recentWindow = null, spotFallback = null) {
  const backQuote = finiteNumber(currentOdds?.back)
  const layQuote = finiteNumber(currentOdds?.lay)
  const midPrice = backQuote && layQuote
    ? (backQuote + layQuote) / 2
    : (backQuote ?? layQuote ?? finiteNumber(spotFallback))

  const rows = (Array.isArray(liquidityBook) ? liquidityBook : [])
    .filter(row => finiteNumber(row?.price) > 1 && ((finiteNumber(row?.back) || 0) > 0 || (finiteNumber(row?.lay) || 0) > 0))

  if (!rows.length || !(midPrice > 1)) {
    const recentBack = recentWindow?.backVol || 0
    const recentLay = recentWindow?.layVol || 0
    const totalRecent = recentBack + recentLay
    const execRatio = totalRecent > 0 ? (recentBack / totalRecent) * 100 : 50
    return {
      available: false,
      midPrice,
      toBackCeiling: 0,
      toLayFloor: 0,
      flipBoundaryWall: 0,
      queueSupportPct: null,
      lowGoingScore: totalRecent > 0 ? clamp(Math.round(execRatio), 5, 95) : 50,
    }
  }

  const lowBound = Math.max(1.01, midPrice * 0.72)
  const highBound = Math.min(20, midPrice * 1.45)
  const nearRows = rows.filter(row => row.price >= lowBound && row.price <= highBound)
  const band = nearRows.length >= 2
    ? nearRows
    : [...rows].sort((a, b) => Math.abs(a.price - midPrice) - Math.abs(b.price - midPrice)).slice(0, 12)

  let toBackCeiling = 0
  let toLayFloor = 0
  let flipBoundaryWall = 0

  for (const row of band) {
    const back = finiteNumber(row.back) || 0
    const lay = finiteNumber(row.lay) || 0
    toBackCeiling += back
    toLayFloor += lay
    if (row.price >= 1.85 && row.price <= 2.15) {
      flipBoundaryWall += back
    }
  }

  const queueTotal = toBackCeiling + toLayFloor
  const queueSupportPct = queueTotal > 0 ? (toLayFloor / queueTotal) * 100 : null
  const recentBack = recentWindow?.backVol || 0
  const recentLay = recentWindow?.layVol || 0
  const recentTotal = recentBack + recentLay
  const execBackPct = recentTotal > 0 ? (recentBack / recentTotal) * 100 : 50

  // Weight executed tape stronger (65%) than resting orderbook depth (35%), since resting walls can cancel.
  const combined = queueSupportPct != null
    ? execBackPct * 0.65 + queueSupportPct * 0.35
    : execBackPct

  return {
    available: queueTotal > 0,
    midPrice,
    toBackCeiling,
    toLayFloor,
    flipBoundaryWall,
    queueSupportPct,
    lowGoingScore: clamp(Math.round(combined), 0, 100),
  }
}

function resolveSpotPrice(odds, graphData, fallbackRunner) {
  const bestBack = finiteNumber(odds?.back)
  const bestLay = finiteNumber(odds?.lay)
  if (bestBack > 1 && bestLay > 1) return Number(((bestBack + bestLay) / 2).toFixed(2))
  if (bestBack > 1) return bestBack
  if (bestLay > 1) return bestLay
  const last = finiteNumber(graphData?.lastPrice)
  if (last > 1) return last
  const runnerLast = finiteNumber(fallbackRunner?.lastPriceTraded ?? fallbackRunner?.price)
  return runnerLast > 1 ? runnerLast : null
}

function resolveRunnerForTeam(snapshot, teamName) {
  const target = String(teamName || '').trim().toLowerCase()
  return (snapshot?.runners || []).find(runner => {
    const candidate = String(runner?.runnerName || runner?.name || runner?.team || '').trim().toLowerCase()
    return candidate && (candidate === target || candidate.includes(target) || target.includes(candidate))
  }) || null
}

function resolveBookieScenarioMap(snapshot, t1, t2, bookieScenarios, bookiePl1, bookiePl2, backersPnl) {
  const out = [null, null]
  const names = [t1, t2]
  let source = 'none'

  if (Array.isArray(bookieScenarios?.rows)) {
    names.forEach((name, idx) => {
      const row = bookieScenarios.rows.find(item => String(item?.winner || '').toLowerCase() === String(name).toLowerCase())
      if (finiteNumber(row?.bookie) != null) out[idx] = finiteNumber(row.bookie)
    })
    if (out[0] != null && out[1] != null) return { values: out, source: bookieScenarios.mode || 'exposure-levels' }
  }

  // Backers P/L already carries direct counterparty Bookie P/L signs across all leagues.
  if (Array.isArray(backersPnl)) {
    const findRow = name => backersPnl.find(r => String(r?.runnerName || '').trim().toLowerCase() === String(name).trim().toLowerCase())
    const bp1 = finiteNumber(findRow(t1)?.pnl)
    const bp2 = finiteNumber(findRow(t2)?.pnl)
    if (bp1 != null && bp2 != null) {
      return { values: [bp1, bp2], source: 'backers-pnl' }
    }
  } else if (backersPnl && typeof backersPnl === 'object') {
    const bp1 = finiteNumber(backersPnl[t1] ?? backersPnl.byName?.[t1])
    const bp2 = finiteNumber(backersPnl[t2] ?? backersPnl.byName?.[t2])
    if (bp1 != null && bp2 != null) {
      return { values: [bp1, bp2], source: 'backers-pnl' }
    }
  }

  if (finiteNumber(bookiePl1) != null && finiteNumber(bookiePl2) != null) {
    return { values: [finiteNumber(bookiePl1), finiteNumber(bookiePl2)], source: 'simple-pl' }
  }

  // Fall back to provider cumulative Period P/L if trade-level counterparty book isn't populated.
  const in1 = finiteNumber(snapshot?.inPlayPnl?.team1)
  const in2 = finiteNumber(snapshot?.inPlayPnl?.team2)
  const pre1 = finiteNumber(snapshot?.preMatchPnl?.team1)
  const pre2 = finiteNumber(snapshot?.preMatchPnl?.team2)
  if ((in1 != null && in2 != null) || (pre1 != null && pre2 != null)) {
    return {
      values: [(in1 ?? 0) + (pre1 ?? 0), (in2 ?? 0) + (pre2 ?? 0)],
      source: 'period-pnl',
    }
  }

  return { values: out, source }
}

function resolveProvider3mVolume(snapshot, teamIndex) {
  const key = `team${teamIndex + 1}`
  const vol = snapshot?.threeMinVolume?.[key]
  const back = finiteNumber(vol?.back)
  const lay = finiteNumber(vol?.lay)
  const total = finiteNumber(vol?.total) ?? ((back ?? 0) + (lay ?? 0))
  const pnl = finiteNumber(snapshot?.threeMinPnl?.[key])
  const bets = finiteNumber(snapshot?.threeMinTotalBets?.[key])
  if (back == null && lay == null && total === 0 && pnl == null && bets == null) return null
  return {
    backVol: back ?? 0,
    layVol: lay ?? 0,
    totalVol: total > 0 ? total : (back ?? 0) + (lay ?? 0),
    bets: bets ?? 0,
    pnl,
  }
}

/**
 * Compute full live load-shift, fake-drift vs genuine favourite-flip, odds-zone concentration,
 * and low-going pressure diagnostics for a two-team market.
 */
export function analyzeLiveFlip({
  snapshot,
  t1: explicitT1,
  t2: explicitT2,
  t1Graph = null,
  t2Graph = null,
  t1Odds = null,
  t2Odds = null,
  bookieScenarios = null,
  bookiePl1 = null,
  bookiePl2 = null,
  backersPnl = null,
  providerTotals = null,
  marketMoney = null,
  stakes = null,
} = {}) {
  const fallbackNames = splitMatchOutcomes(snapshot?.teamNames)
  const t1 = explicitT1 || fallbackNames.t1 || 'Team 1'
  const t2 = explicitT2 || fallbackNames.t2 || 'Team 2'

  const series1 = Array.isArray(t1Graph?.timeSeries) ? t1Graph.timeSeries : []
  const series2 = Array.isArray(t2Graph?.timeSeries) ? t2Graph.timeSeries : []
  const latestTrade1 = series1.at(-1)?.timestamp ?? null
  const latestTrade2 = series2.at(-1)?.timestamp ?? null
  const maxTradeTime = latestTrade1 != null || latestTrade2 != null
    ? Math.max(latestTrade1 ?? 0, latestTrade2 ?? 0)
    : null

  const feedClock = timestamp(snapshot?.serverTime ?? snapshot?.updatedAt)
  // If feed clock moved >2m past the latest recorded trade (ended/paused fixture), anchor windows to the latest trade.
  const anchorTime = maxTradeTime != null && (feedClock == null || feedClock - maxTradeTime > 120_000)
    ? maxTradeTime
    : (feedClock ?? maxTradeTime)

  const windows1 = computeRollingWindows(series1, anchorTime)
  const windows2 = computeRollingWindows(series2, anchorTime)
  const zones1 = buildOddsZoneProfile(t1Graph?.orderBook)
  const zones2 = buildOddsZoneProfile(t2Graph?.orderBook)

  const spot1 = resolveSpotPrice(t1Odds, t1Graph, resolveRunnerForTeam(snapshot, t1))
  const spot2 = resolveSpotPrice(t2Odds, t2Graph, resolveRunnerForTeam(snapshot, t2))
  const ladder1 = analyzeLadderPressure(t1Graph?.liquidityBook, t1Odds, windows1['3m'], spot1)
  const ladder2 = analyzeLadderPressure(t2Graph?.liquidityBook, t2Odds, windows2['3m'], spot2)

  // Merge provider 3m fallback when timed trades inside trailing 3m are absent.
  const prov3m1 = resolveProvider3mVolume(snapshot, 0)
  const prov3m2 = resolveProvider3mVolume(snapshot, 1)
  const useProvider3m = windows1['3m'].totalVol === 0 && windows2['3m'].totalVol === 0
    && ((prov3m1?.totalVol || 0) > 0 || (prov3m2?.totalVol || 0) > 0)

  const eff3m = [
    useProvider3m ? { ...windows1['3m'], ...(prov3m1 || {}), isProvider: true } : { ...windows1['3m'], pnl: prov3m1?.pnl ?? null, bets: prov3m1?.bets ?? null },
    useProvider3m ? { ...windows2['3m'], ...(prov3m2 || {}), isProvider: true } : { ...windows2['3m'], pnl: prov3m2?.pnl ?? null, bets: prov3m2?.bets ?? null },
  ]
  for (const w of eff3m) {
    const s = w.backVol + w.layVol
    if (w.backPct == null && s > 0) w.backPct = (w.backVol / s) * 100
  }

  const stakes1 = stakes?.[0] || getSelectionStakes(snapshot, t1)
  const stakes2 = stakes?.[1] || getSelectionStakes(snapshot, t2)
  const matchedLoad1 = Math.max(zones1.totalTraded || 0, finiteNumber(marketMoney?.[0]) ?? 0) || (finiteNumber(stakes1?.totalBet) ?? 0)
  const matchedLoad2 = Math.max(zones2.totalTraded || 0, finiteNumber(marketMoney?.[1]) ?? 0) || (finiteNumber(stakes2?.totalBet) ?? 0)
  const matchedTotal = matchedLoad1 + matchedLoad2

  const provRaw1 = finiteNumber(providerTotals?.[0]
    ?? snapshot?.deepMetrics?.totals?.team1
    ?? snapshot?.deepMetrics?.totals?.totalBetTeam1
    ?? snapshot?.matchLoad?.team1?.money
    ?? snapshot?.inPlayTotalBets?.team1
    ?? snapshot?.preMatchTotalBets?.team1) ?? 0
  const provRaw2 = finiteNumber(providerTotals?.[1]
    ?? snapshot?.deepMetrics?.totals?.team2
    ?? snapshot?.deepMetrics?.totals?.totalBetTeam2
    ?? snapshot?.matchLoad?.team2?.money
    ?? snapshot?.inPlayTotalBets?.team2
    ?? snapshot?.preMatchTotalBets?.team2) ?? 0
  const providerTotal = provRaw1 + provRaw2

  const cumTotal = matchedTotal > 0 ? matchedTotal : providerTotal

  const provShare1 = providerTotal > 0 ? (provRaw1 / providerTotal) * 100 : 50
  const provShare2 = providerTotal > 0 ? 100 - provShare1 : 50
  const provLeadIdx = provRaw1 >= provRaw2 ? 0 : 1
  const provLeadShare = Math.max(provShare1, provShare2)

  const netBack1 = (finiteNumber(stakes1?.back) ?? 0) - (finiteNumber(stakes1?.lay) ?? 0)
  const netBack2 = (finiteNumber(stakes2?.back) ?? 0) - (finiteNumber(stakes2?.lay) ?? 0)
  const fakeGap1 = Math.abs(netBack1)
  const fakeGap2 = Math.abs(netBack2)

  const { values: bookiePls, source: bookieSource } = resolveBookieScenarioMap(
    snapshot, t1, t2, bookieScenarios, bookiePl1, bookiePl2, backersPnl
  )
  let bookieFavIndex = null
  let bookieSpread = 0
  if (bookiePls[0] != null && bookiePls[1] != null && bookiePls[0] !== bookiePls[1]) {
    bookieFavIndex = bookiePls[0] > bookiePls[1] ? 0 : 1
    bookieSpread = Math.abs(bookiePls[0] - bookiePls[1])
  }

  const teams = [
    { index: 0, name: t1, spot: spot1, windows: windows1, effective3m: eff3m[0], zones: zones1, ladder: ladder1, fakeGap: fakeGap1, bookiePl: bookiePls[0] },
    { index: 1, name: t2, spot: spot2, windows: windows2, effective3m: eff3m[1], zones: zones2, ladder: ladder2, fakeGap: fakeGap2, bookiePl: bookiePls[1] },
  ]

  // Identify Anchor Fav (team that owns the deepest low-odds fortress, else lower spot odds, else bookie fav).
  let anchorIndex = 0
  const baseDiff = zones1.under145Total - zones2.under145Total
  if (Math.abs(baseDiff) > 50) {
    anchorIndex = baseDiff > 0 ? 0 : 1
  } else if ((zones1.minTradedPrice ?? 99) !== (zones2.minTradedPrice ?? 99)) {
    anchorIndex = (zones1.minTradedPrice ?? 99) < (zones2.minTradedPrice ?? 99) ? 0 : 1
  } else if (spot1 != null && spot2 != null && spot1 !== spot2) {
    anchorIndex = spot1 < spot2 ? 0 : 1
  } else if (bookieFavIndex != null) {
    anchorIndex = bookieFavIndex
  }
  const challengerIndex = anchorIndex === 0 ? 1 : 0
  const anchor = teams[anchorIndex]
  const challenger = teams[challengerIndex]

  const chalSpot = challenger.spot
  const anchorSpot = anchor.spot
  const chalHigh = challenger.zones.maxTradedPrice ?? challenger.windows['5m'].maxPrice
  const chalProbNow = chalSpot > 1 ? 100 / chalSpot : null
  const chalProbLow = chalHigh > 1 ? 100 / chalHigh : null
  const chalProbGainFromHigh = chalProbNow != null && chalProbLow != null ? chalProbNow - chalProbLow : 0
  const chalWindowProbJump = challenger.windows['5m'].maxProbJump ?? challenger.windows['3m'].maxProbJump ?? 0
  const maxProbJump = Math.max(chalProbGainFromHigh, chalWindowProbJump, 0)

  const driftedFromLongshot = Boolean(
    (chalHigh >= 3.2 && chalSpot != null && chalSpot <= 2.8 && maxProbJump >= 15)
    || maxProbJump >= 18
  )

  // Compute Flip vs Bounce Score (0 = full Snapback/Anchor hold, 100 = confirmed Challenger Flip).
  const total3mVol = anchor.effective3m.totalVol + challenger.effective3m.totalVol
  const total1mVol = anchor.windows['1m'].totalVol + challenger.windows['1m'].totalVol
  const chal3mShare = total3mVol > 0 ? (challenger.effective3m.totalVol / total3mVol) * 100 : null
  const chal1mShare = total1mVol > 0 ? (challenger.windows['1m'].totalVol / total1mVol) * 100 : null
  const chal3mBackPct = challenger.effective3m.backPct
  const anchor3mBackPct = anchor.effective3m.backPct
  const chal1mBackPct = challenger.windows['1m'].backPct

  // 1) Recent flow pillar (center 50, range ~ -28 .. +28)
  let flowDelta = 0
  if (chal3mShare != null) flowDelta += ((chal3mShare - 50) / 50) * 16
  if (chal3mBackPct != null) flowDelta += ((chal3mBackPct - 50) / 50) * 10
  if (anchor3mBackPct != null) flowDelta -= ((anchor3mBackPct - 50) / 50) * 8
  if (chal1mShare != null) flowDelta += ((chal1mShare - 50) / 50) * 8
  if (chal1mBackPct != null && challenger.windows['1m'].totalVol > 0) {
    flowDelta += ((chal1mBackPct - 50) / 50) * 5
  }

  // 2) Odds-band & VWAP conviction pillar (separates hollow 10x->2x air-pocket drops from real buying)
  let convictionDelta = 0
  const chalVwap3m = challenger.effective3m.vwap
  const vwapStretch = chalVwap3m && chalSpot > 1 ? (chalVwap3m - chalSpot) / chalSpot : 0
  if (driftedFromLongshot && vwapStretch > 0.22) {
    convictionDelta -= clamp(vwapStretch * 28, 6, 18)
  } else if (chalVwap3m && chalSpot > 1 && chalSpot <= 2.35 && Math.abs(vwapStretch) <= 0.14 && (challenger.effective3m.backPct ?? 0) >= 56) {
    convictionDelta += 9
  }

  const chalTightPct = challenger.zones.under230Pct
  const chalTightVsAnchorBase = anchor.zones.under145Total > 0
    ? challenger.zones.under230Total / anchor.zones.under145Total
    : null
  if (driftedFromLongshot) {
    if (chalTightPct < 18 || (chalTightPct < 30 && (chalTightVsAnchorBase ?? 1) < 0.12 && (chal3mBackPct ?? 0) < 55)) {
      convictionDelta -= 14
    } else if (chalTightPct >= 35 && (chal3mBackPct ?? 0) >= 55) {
      convictionDelta += 12
    }
  } else if (chalSpot != null && chalSpot < 2.0 && chalTightPct >= 40) {
    convictionDelta += 8
  }

  // 3) Divergence penalty: big odds compression without matching Back absorption
  let divergencePts = 0
  if (maxProbJump >= 15 && (chal3mShare == null || chal3mShare < 48 || (chal3mBackPct ?? 45) < 50)) {
    divergencePts = clamp(Math.round(maxProbJump * 0.45), 6, 20)
    convictionDelta -= divergencePts
  }

  // 4) Orderbook ladder & bookie protection context
  let bookDelta = ((challenger.ladder.lowGoingScore - anchor.ladder.lowGoingScore) / 100) * 14
  if (chalSpot != null && chalSpot >= 1.85 && chalSpot <= 2.25 && challenger.ladder.flipBoundaryWall > challenger.ladder.toLayFloor * 1.4 && challenger.ladder.flipBoundaryWall > 0) {
    bookDelta -= 6
  }
  const anchorProtectedByBookie = bookieFavIndex === anchorIndex && bookieSpread > 0
  if (anchorProtectedByBookie && driftedFromLongshot && (chal3mBackPct ?? 50) < 58) {
    bookDelta -= 5
  }

  // Spot price crossed below 1.75 cleanly with genuine back volume lifts baseline momentum.
  let spotBonus = 0
  if (chalSpot != null && anchorSpot != null) {
    if (chalSpot <= 1.85 && (chal3mBackPct ?? 50) >= 55) spotBonus += 8
    else if (chalSpot < anchorSpot && (chal3mBackPct ?? 50) >= 52) spotBonus += 4
  }

  const hasTradeFlow = total3mVol > 0 || zones1.totalTraded > 0 || zones2.totalTraded > 0 || cumTotal > 0 || providerTotal > 0
  const flipScore = hasTradeFlow
    ? clamp(Math.round(50 + flowDelta + convictionDelta + bookDelta + spotBonus), 2, 98)
    : 50
  const bounceRiskPct = 100 - flipScore

  // Classify verdict cleanly
  let verdictCode = 'CONTESTED'
  let verdictLabel = 'Contested Two-Way Flow'
  let verdictTone = 'neutral'

  if (!hasTradeFlow && !ladder1.available && !ladder2.available) {
    verdictCode = 'AWAITING_FLOW'
    verdictLabel = 'Awaiting Live Flow'
  } else if (driftedFromLongshot && flipScore <= 42) {
    verdictCode = 'TRAP_BOUNCE'
    verdictLabel = `Snapback Watch · ${anchor.name}`
    verdictTone = 'bounce'
  } else if (flipScore >= 64 && (chalSpot == null || anchorSpot == null || chalSpot <= 2.35)) {
    verdictCode = 'FLIP_CONFIRMED'
    verdictLabel = `Real Flip Active · ${challenger.name}`
    verdictTone = 'flip'
  } else if (flipScore >= 54 || (chal1mShare >= 62 && (chal1mBackPct ?? 0) >= 60)) {
    verdictCode = 'FLIP_BUILDING'
    verdictLabel = `Flip Pressure Building · ${challenger.name}`
    verdictTone = 'watch'
  } else if (flipScore <= 38 || (anchorSpot != null && anchorSpot <= 1.45 && (anchor3mBackPct ?? 50) >= 52)) {
    verdictCode = 'FAV_CONTROL'
    verdictLabel = `Fav Control Held · ${anchor.name}`
    verdictTone = 'hold'
  }

  // Determine which selection currently has stronger low-going downward odds pressure.
  const lowGoingDiff = teams[0].ladder.lowGoingScore - teams[1].ladder.lowGoingScore
  const headingLowIdx = Math.abs(lowGoingDiff) >= 5
    ? (lowGoingDiff > 0 ? 0 : 1)
    : verdictTone === 'flip' || verdictTone === 'watch'
      ? challengerIndex
      : anchorIndex
  const headingLowTeam = {
    name: teams[headingLowIdx].name,
    teamIndex: headingLowIdx,
    score: teams[headingLowIdx].ladder.lowGoingScore,
    odds: teams[headingLowIdx].spot,
    spreadPct: Math.abs(lowGoingDiff),
  }

  // Human-readable diagnostic bullets grounded in exact observed numbers
  const reasons = []
  if (driftedFromLongshot) {
    reasons.push(
      `${challenger.name} compressed from ${chalHigh?.toFixed(2)} to ${chalSpot?.toFixed(2) ?? '—'} (+${Math.round(maxProbJump)}% implied chance)` +
      (divergencePts > 0
        ? `, while tight-odds (≤2.30) base is ${chalTightPct.toFixed(0)}% of its volume (thin drift divergence).`
        : ` with ${chalTightPct.toFixed(0)}% volume matched ≤2.30.`)
    )
  }
  if (total3mVol > 0) {
    const lead3m = eff3m[0].totalVol >= eff3m[1].totalVol ? teams[0] : teams[1]
    const leadShare = ((lead3m.effective3m.totalVol / total3mVol) * 100).toFixed(0)
    const backStr = lead3m.effective3m.backPct != null ? `${lead3m.effective3m.backPct.toFixed(0)}% Back` : 'mixed flow'
    reasons.push(`Last 3m load: ${lead3m.name} leads with ${leadShare}% share (${backStr}).`)
  }
  if (vwapStretch > 0.22 && chalVwap3m && chalSpot) {
    reasons.push(`${challenger.name} 3m VWAP (${chalVwap3m.toFixed(2)}) lags spot (${chalSpot.toFixed(2)}) — price moved ahead of matched stake.`)
  }
  if (bookieFavIndex != null && bookieSpread > 0) {
    const bf = teams[bookieFavIndex]
    reasons.push(
      bookieFavIndex === anchorIndex && (verdictCode === 'FLIP_CONFIRMED' || verdictCode === 'FLIP_BUILDING')
        ? `Bookie P/L favours ${bf.name}, but live Back absorption is challenging that book.`
        : `Bookie book favours ${bf.name} winning — protects against unbacked drift.`
    )
  }
  if (ladder1.available || ladder2.available) {
    const hl = teams[headingLowIdx]
    if (hl.ladder.available) {
      reasons.push(
        `Ladder pressure favours ${hl.name} heading lower (To Lay floor ${Math.round(hl.ladder.queueSupportPct ?? 50)}% of near depth).`
      )
    }
  }

  const timedCount = series1.length + series2.length
  const totalMatched = zones1.totalTraded + zones2.totalTraded
  const confidence = timedCount >= 12 && total3mVol > 0 && (ladder1.available || ladder2.available)
    ? 'High'
    : (hasTradeFlow || ladder1.available || ladder2.available)
      ? 'Medium'
      : 'Low'

  const fmtRate = value => (value != null && Number.isFinite(value) && value > 1 ? value.toFixed(2) : '—')
  const hlTeam = teams[headingLowIdx]
  const upTeam = teams[headingLowIdx === 0 ? 1 : 0]

  let headline = 'Dono Side Barabar — Wait Karein'
  let subHeadline = 'Abhi dono teams par barabar paisa lag raha hai; ek-tarfa move ka wait karein.'
  if (verdictCode === 'AWAITING_FLOW') {
    headline = 'Live Flow Ka Wait Hai'
    subHeadline = 'Live bets match hote hi yaha clear side aur flip status dikhega.'
  } else if (verdictCode === 'TRAP_BOUNCE') {
    headline = `Fake Drop — ${anchor.name} Wapas Aa Sakti Hai`
    subHeadline = `${challenger.name} ka rate bina bade paise ke ${fmtRate(chalHigh)} se ${fmtRate(chalSpot)} aaya hai.`
  } else if (verdictCode === 'FLIP_CONFIRMED') {
    headline = `Real Flip — ${challenger.name} Strong`
    subHeadline = `Abhi ${challenger.name} par lagatar asli Back paisa lag raha hai; fav side palat rahi hai.`
  } else if (verdictCode === 'FLIP_BUILDING') {
    headline = `Flip Ban Raha Hai — Watch ${challenger.name}`
    subHeadline = `${challenger.name} pe naya paisa aa raha hai, par pakka flip <1.95 todne par hoga.`
  } else if (verdictCode === 'FAV_CONTROL') {
    headline = `${anchor.name} Safe Control Me Hai`
    subHeadline = `${anchor.name} par low rate ka heavy paisa aur fresh support dono safe hain.`
  }

  const rateMove = {
    lowTeam: hlTeam.name,
    lowOdds: hlTeam.spot,
    upTeam: upTeam.name,
    upOdds: upTeam.spot,
    note: !hasTradeFlow && !ladder1.available && !ladder2.available
      ? 'Live bets aane ka wait karein'
      : (Math.abs(lowGoingDiff) < 6 && verdictCode === 'CONTESTED')
        ? 'Dono teams barabar pressure me hain'
        : `${hlTeam.name} par abhi ${hlTeam.ladder.lowGoingScore}% neeche jaane ka pressure hai`,
  }

  const flipGuidance = {
    statusWord: verdictCode === 'TRAP_BOUNCE'
      ? `Wapas Bounce (${bounceRiskPct}%)`
      : verdictCode === 'FLIP_CONFIRMED'
        ? `Flip Active (${flipScore}%)`
        : verdictCode === 'FLIP_BUILDING'
          ? `Flip Ban Raha (${flipScore}%)`
          : verdictCode === 'FAV_CONTROL'
            ? `Steady Hold (${bounceRiskPct}%)`
            : verdictCode === 'AWAITING_FLOW'
              ? 'Waiting'
              : `50-50 Fight (${flipScore}%)`,
    triggerText: verdictCode === 'TRAP_BOUNCE'
      ? `Jab tak ${challenger.name} par 2.15 ke neeche 60%+ Back paisa nahi lagta, rate wapas ${anchor.name} mud sakta hai.`
      : verdictCode === 'FLIP_BUILDING'
        ? `Pakka flip tab hoga jab ${challenger.name} 1.95 tod kar 3 min me 60%+ Back pakad le.`
        : verdictCode === 'FLIP_CONFIRMED'
          ? `${challenger.name} ne 2.30 ke neeche heavy Back paisa soak kar liya hai — flip active hai.`
          : verdictCode === 'FAV_CONTROL'
            ? `Flip ka khatra tabhi aayega jab ${challenger.name} me 1m + 3m dono me 60%+ Back paisa aaye.`
            : verdictCode === 'AWAITING_FLOW'
              ? 'Live rate aur matched paisa aate hi flip status dikhega.'
              : 'Jis side aakhri 1–3 min me 60%+ Back flow niklega, rate usi taraf jayega.',
  }

  const bookieBook = {
    available: bookiePls[0] != null && bookiePls[1] != null,
    source: bookieSource,
    pl1: bookiePls[0],
    pl2: bookiePls[1],
    favIndex: bookieFavIndex,
    spread: bookieSpread,
  }
  const providerMatchLoad = providerTotal > 0 ? {
    total: providerTotal,
    team1: provRaw1,
    team2: provRaw2,
    share1: provShare1,
    share2: provShare2,
    leadIndex: provLeadIdx,
    leadShare: provLeadShare,
  } : null

  let winnerLean = {
    teamName: 'Bookie P/L Wait (Trades Incomplete)',
    edgeLabel: 'P/L Pending',
    summary: providerMatchLoad
      ? `Abhi exact Bookie P/L book nahi mila. Match Load total me ${teams[provLeadIdx].name} (${Math.round(provLeadShare)}%) aage hai.`
      : 'Exact Bookie profit/loss calculate hone ke liye matched trades ka wait hai.',
    isClearEdge: false,
  }
  if (bookieBook.available && bookieSpread === 0) {
    winnerLean = {
      teamName: bookiePls[0] >= 0 ? 'All-Green (Barabar Profit)' : 'Balanced Book (Barabar P/L)',
      edgeLabel: 'P/L Equal',
      summary: 'Dono teams par Bookie ka profit/loss barabar hai — upar 1m/3m Flip aur Rate cards dekhein.',
      isClearEdge: false,
    }
  } else if (bookieFavIndex != null) {
    const bf = teams[bookieFavIndex]
    const bl = teams[bookieFavIndex === 0 ? 1 : 0]
    if (verdictCode === 'FLIP_CONFIRMED' && challengerIndex !== bookieFavIndex) {
      winnerLean = {
        teamName: `${bf.name} (Bookie)`,
        edgeLabel: 'Bookie Risk · Flip Threat',
        summary: `Ab tak Bookie fayda ${bf.name} par hai, lekin live Back flip ${challenger.name} ko tez aage laa raha hai.`,
        isClearEdge: true,
      }
    } else if (verdictCode === 'FLIP_BUILDING' && challengerIndex !== bookieFavIndex) {
      winnerLean = {
        teamName: bf.name,
        edgeLabel: 'Bookie +Profit · Watch Flip',
        summary: `Asli P/L book me Bookie ${bf.name} par safe hai (${bl.name} par loss zyada), par abhi ${challenger.name} par naya pressure ban raha hai.`,
        isClearEdge: true,
      }
    } else {
      winnerLean = {
        teamName: bf.name,
        edgeLabel: bookiePls[bookieFavIndex] >= 0 ? 'Bookie +Profit Side' : 'Bookie Safe Side',
        summary: `Matched volume se alag, poore P/L book me ${bf.name} ke jeetne par Bookie ko sabse zyada fayda / kam nuksan hai.`,
        isClearEdge: true,
      }
    }
  } else if (providerMatchLoad && provLeadShare >= 53) {
    winnerLean = {
      teamName: teams[provLeadIdx].name,
      edgeLabel: `${Math.round(provLeadShare)}% Match Load`,
      summary: `Bookie P/L unavailable hai; provider Match Load total me ${teams[provLeadIdx].name} aage hai.`,
      isClearEdge: true,
    }
  } else if (verdictCode === 'TRAP_BOUNCE' || verdictCode === 'FAV_CONTROL') {
    winnerLean = {
      teamName: anchor.name,
      edgeLabel: 'Low-Odds Base Fav',
      summary: `Low odds par heavy base abhi ${anchor.name} ko protect kar raha hai.`,
      isClearEdge: true,
    }
  }

  const actionByVerdict = {
    TRAP_BOUNCE: {
      title: `${anchor.name} Wapas Aane Par Focus`,
      detail: `${challenger.name} ka drop halka hai. Aakhri 1 min me ${anchor.name} par Back % badhte hi bounce pakka hoga.`,
      tone: 'bounce',
    },
    FLIP_CONFIRMED: {
      title: `${challenger.name} Trend Ke Saath Rahein`,
      detail: `Purani ${anchor.name} ki umeed me loss hold na karein — ab asli flow ${challenger.name} ko neeche le jaa raha hai.`,
      tone: 'flip',
    },
    FLIP_BUILDING: {
      title: 'Abhi Ruko — Breakout Check Karein',
      detail: `${challenger.name} tez hai par abhi pakka flip nahi. 1.95 break aur 3m Back >60% ka wait karein.`,
      tone: 'watch',
    },
    FAV_CONTROL: {
      title: `${anchor.name} Safe Side Par Hai`,
      detail: `Abhi koi bada flip threat nahi dikh raha; ${anchor.name} control me hai.`,
      tone: 'hold',
    },
    CONTESTED: {
      title: 'Wait Karein — Abhi Entry Na Lein',
      detail: 'Dono side barabar paisa aa raha hai. Ek side 60%+ clear load aane ka wait karein.',
      tone: 'neutral',
    },
    AWAITING_FLOW: {
      title: 'Live Flow Shuru Hone Dein',
      detail: 'Match me live matched bets badhte hi clear signal milega.',
      tone: 'neutral',
    },
  }
  const actionGuide = actionByVerdict[verdictCode] || actionByVerdict.CONTESTED

  const easyReasons = []
  if (driftedFromLongshot) {
    easyReasons.push(
      (divergencePts > 0 || vwapStretch > 0.22)
        ? `${challenger.name} ${fmtRate(chalHigh)} se ${fmtRate(chalSpot)} aayi, par saste rate (≤2.30) pe sirf ${Math.round(chalTightPct)}% paisa laga hai.`
        : `${challenger.name} ${fmtRate(chalHigh)} se ${fmtRate(chalSpot)} aayi aur saste rate (≤2.30) pe ${Math.round(chalTightPct)}% asli paisa match hua hai.`
    )
  }
  if (total3mVol > 0) {
    const lead3m = eff3m[0].totalVol >= eff3m[1].totalVol ? teams[0] : teams[1]
    const share3m = Math.round((lead3m.effective3m.totalVol / total3mVol) * 100)
    const backLabel = lead3m.effective3m.backPct != null ? `${Math.round(lead3m.effective3m.backPct)}% Back` : 'mixed'
    easyReasons.push(`Pichle 3 min me zyada paisa ${lead3m.name} par (${share3m}% hissa, ${backLabel}) laga hai.`)
  }
  if (bookieFavIndex != null && bookieSpread > 0) {
    const bf = teams[bookieFavIndex]
    easyReasons.push(
      bookieFavIndex === anchorIndex && (verdictCode === 'FLIP_CONFIRMED' || verdictCode === 'FLIP_BUILDING')
        ? `Bookie fayda ${bf.name} par hai, lekin abhi fresh Back load uske khilaaf ja raha hai.`
        : `Bookie ko sabse zyada fayda ${bf.name} ke jeetne par hai.`
    )
  }

  return {
    teams,
    anchorIndex,
    challengerIndex,
    anchor,
    challenger,
    verdictCode,
    verdictLabel,
    verdictTone,
    headline,
    subHeadline,
    rateMove,
    flipGuidance,
    winnerLean,
    bookieBook,
    providerMatchLoad,
    actionGuide,
    easyReasons: easyReasons.slice(0, 3),
    flipScore,
    bounceRiskPct,
    confidence,
    driftedFromLongshot,
    maxProbJump: Math.round(maxProbJump),
    vwapStretchPct: Math.round(vwapStretch * 100),
    headingLowTeam,
    bookieFavIndex,
    bookieSpread,
    useProvider3m,
    anchorTime,
    total3mVol,
    total1mVol,
    totalMatched,
    reasons: reasons.slice(0, 4),
    rollingComparison: ROLLING_WINDOWS.map(({ key, label }) => {
      const r1 = key === '3m' ? eff3m[0] : windows1[key]
      const r2 = key === '3m' ? eff3m[1] : windows2[key]
      const sum = (r1?.totalVol || 0) + (r2?.totalVol || 0)
      return {
        key,
        label,
        isProviderFallback: key === '3m' && useProvider3m,
        totalVol: sum,
        team1: { ...r1, volSharePct: sum > 0 ? ((r1?.totalVol || 0) / sum) * 100 : null },
        team2: { ...r2, volSharePct: sum > 0 ? ((r2?.totalVol || 0) / sum) * 100 : null },
      }
    }),
  }
}

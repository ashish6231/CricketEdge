/**
 * Shared bookie P/L helpers — single source of truth for MatchDetail & TossDetail.
 *
 * Bookie takes the other side of every customer bet.
 * If Team A wins:
 *   PL = −BackLiab_A + LayLiab_A + BackStake_B − LayStake_B
 * (same for other runners in a multi-way market, e.g. Test + Draw)
 *
 * Prefer API deepMetrics.simplePL (the original provider calculation).
 * Fall back to the named team P/L, then trade-based calculation only when the
 * provider value is missing.
 */

export function finiteNumber(value) {
  if (value == null || (typeof value === 'string' && !value.trim()) || !['string', 'number'].includes(typeof value)) return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

export function tradeSide(trade) {
  const side = String(trade?.type || trade?.side || '').trim().toLowerCase()
  return side === 'back' || side === 'b' ? 'back' : side === 'lay' || side === 'l' ? 'lay' : null
}

export function timestamp(value) {
  if (value == null || value === '') return null
  const numeric = finiteNumber(value)
  const time = numeric == null ? Date.parse(value) : numeric < 1e11 ? numeric * 1000 : numeric
  return Number.isFinite(time) ? time : null
}

/** Exchange snapshots currently use updatedAt, while older retained rows may
 * use one of the other common matched-trade timestamp keys. */
export function tradeTimestamp(trade) {
  return timestamp(trade?.updatedAt ?? trade?.matchedAt ?? trade?.createdAt ?? trade?.timestamp ?? trade?.time)
}

export function getTradeStats(trades = []) {
  let tBack = 0, tLay = 0, tBackLiab = 0, tLayLiab = 0
  let invalid = 0
  for (const t of trades) {
    const size = finiteNumber(t?.size)
    const price = finiteNumber(t?.price)
    const side = tradeSide(t)
    if (size == null || size < 0 || price == null || price <= 1 || !side) { invalid++; continue }
    if (side === 'back') {
      tBack += size
      tBackLiab += size * (price - 1)
    } else {
      tLay += size
      tLayLiab += size * (price - 1)
    }
  }
  return { tBack, tLay, tBackLiab, tLayLiab, invalid }
}

/** Original overview simplePL: own Lay stake minus own Back liability.
 * Lay exposure and the other outcome's stakes are different metrics. */
export function calcSimpleBookiePl(backExposure, layStake) {
  const back = finiteNumber(backExposure), lay = finiteNumber(layStake)
  return back == null || lay == null || back < 0 || lay < 0 ? null : lay - back
}

/** The same overview formula applied to a named, explicitly scoped ledger. */
export function getSimpleBookiePl(snap, t1, t2, drawName = null, { period = 'all', startTime, now } = {}) {
  const names = [t1, t2, ...(drawName ? [drawName] : [])]
  const byName = {}, sources = {}
  const start = timestamp(snap?.startTime ?? startTime)
  const asOf = timestamp(snap?.serverTime ?? snap?.updatedAt) ?? timestamp(now)
  const capture = snap?.preMatchCapture
  for (const [index, name] of names.entries()) {
    byName[name] = null; sources[name] = 'unavailable'
    if (!snap || snap.error || snap._seeded) continue
    if (period === 'all') {
      const field = index === 2 ? 'draw_win' : `team${index + 1}_win`
      const provider = finiteNumber(snap.deepMetrics?.simplePL?.[field]
        ?? (index === 2 ? snap.deepMetrics?.simplePL?.team3_win : null))
      if (provider != null) { byName[name] = provider; sources[name] = 'provider'; continue }
      if (index < 2) {
        const prefix = index === 0 ? 'A' : 'B'
        const raw = calcSimpleBookiePl(snap.deepMetrics?.raw?.[`${prefix}_back_expo`], snap.deepMetrics?.raw?.[`${prefix}_lay_stake`])
        if (raw != null) { byName[name] = raw; sources[name] = 'provider'; continue }
      }
    }
    if (period === 'pre' && [1, 2, 3].includes(capture?.version) && capture.mode === 'pre-match' && ['waiting', 'locked'].includes(capture.state)
      && timestamp(capture.startTime) === start && capture.teamNames?.includes(name)) {
      const value = capture.exposure?.[`team${capture.teamNames.indexOf(name) + 1}`]
      const capturedVolume = capture.volume?.[`team${capture.teamNames.indexOf(name) + 1}`]
      if (!(finiteNumber(value?.backExposure) > 0) || value?.backComplete === false) continue
      byName[name] = calcSimpleBookiePl(value?.backExposure, finiteNumber(capturedVolume?.lay) ?? value?.layStake)
      sources[name] = byName[name] != null ? 'recorded' : 'unavailable'
      continue
    }
    const rows = snap.teams?.[name]?.trades
    if (!Array.isArray(rows) || !['all', 'pre', 'live', '3min'].includes(period)) continue
    if (period !== 'all' && (start == null || (period !== 'pre' && asOf == null)
      || rows.some(row => tradeTimestamp(row) == null))) continue
    const filtered = period === 'all' ? rows : rows.filter(row => {
      const time = tradeTimestamp(row)
      if (asOf != null && time > asOf) return false
      return period === 'pre' ? time < start : period === 'live' ? time >= start : time >= Math.max(start, asOf - 180000)
    })
    const volumeField = { pre: 'preMatchVolume', live: 'inPlayVolume', '3min': 'threeMinVolume' }[period]
    const selectionIndex = snap.teamNames?.indexOf(name) ?? -1
    const periodVolume = selectionIndex >= 0 ? snap[volumeField]?.[`team${selectionIndex + 1}`] : null
    if (!filtered.length && (snap.tradesComplete !== true || Number(periodVolume?.back) > 0 || Number(periodVolume?.lay) > 0)) continue
    const stats = getTradeStats(filtered)
    if (stats.invalid) continue
    if (period === 'pre' && !(stats.tBackLiab > 0)) continue
    if (period !== 'all' && finiteNumber(periodVolume?.back) != null
      && Math.abs(stats.tBack - Number(periodVolume.back)) > Math.max(.02, Math.abs(Number(periodVolume.back)) * 1e-8)) continue
    byName[name] = calcSimpleBookiePl(stats.tBackLiab, finiteNumber(periodVolume?.lay) ?? stats.tLay)
    sources[name] = 'recorded'
  }
  return { byName, pl1: byName[t1], pl2: byName[t2], plDraw: drawName ? byName[drawName] : null, sources }
}

/**
 * Calculate one selection's exposure exclusively from its matched per-odds
 * trade ledger. Provider exposure summaries are intentionally not consulted.
 *
 * Back/Lay exposure = sum(size * (price - 1))
 * Net exposure      = back exposure - lay exposure
 */
export function getSelectionExposureFromTrades(snap, name) {
  const trades = snap?.teams?.[name]?.trades
  if (!Array.isArray(trades)) {
    return {
      teamName: name,
      backExposure: null,
      layExposure: null,
      netExposure: null,
      source: 'unavailable',
    }
  }

  const stats = getTradeStats(trades)
  if (stats.invalid) {
    return {
      teamName: name,
      backExposure: null,
      layExposure: null,
      netExposure: null,
      source: 'unavailable',
    }
  }

  return {
    teamName: name,
    backExposure: stats.tBackLiab,
    layExposure: stats.tLayLiab,
    netExposure: stats.tBackLiab - stats.tLayLiab,
    source: 'per-odds-trades',
  }
}

/** Two-runner exposure shape used by the toss UI. */
export function getMarketExposureFromTrades(snap, team1, team2) {
  return {
    team1: getSelectionExposureFromTrades(snap, team1),
    team2: getSelectionExposureFromTrades(snap, team2),
  }
}

const DRAW_NAME_RE = /^(the\s+)?draw$/i

export function isDrawOutcomeName(name) {
  return DRAW_NAME_RE.test(String(name || '').trim())
}

/** Split Match Odds runners into two sides + optional Draw (Test matches). */
export function splitMatchOutcomes(teamNames = []) {
  const names = (teamNames || []).filter(Boolean)
  const drawName = names.find(isDrawOutcomeName) || null
  const mains = names.filter((n) => !isDrawOutcomeName(n))
  return {
    t1: mains[0] || names[0] || 'Team 1',
    t2: mains[1] || names[1] || 'Team 2',
    drawName,
    outcomes: [
      ...(mains[0] ? [mains[0]] : []),
      ...(mains[1] ? [mains[1]] : []),
      ...(drawName ? [drawName] : []),
    ],
  }
}

/** Bookie P/L if team1 wins / if team2 wins — from trade lists */
export function calcBookiePlFromTrades(t1Trades, t2Trades) {
  const s1 = getTradeStats(t1Trades)
  const s2 = getTradeStats(t2Trades)
  return {
    team1Win: s1.invalid || s2.invalid ? null : -s1.tBackLiab + s1.tLayLiab + s2.tBack - s2.tLay,
    team2Win: s1.invalid || s2.invalid ? null : -s2.tBackLiab + s2.tLayLiab + s1.tBack - s1.tLay,
    s1, s2,
  }
}

/** Multi-runner bookie P/L (2-way or 3-way with Draw). */
export function calcBookiePlMulti(tradeMap = {}) {
  const names = Object.keys(tradeMap)
  const stats = Object.fromEntries(names.map((n) => [n, getTradeStats(tradeMap[n] || [])]))
  const byName = {}
  for (const winner of names) {
    if (Object.values(stats).some(s => s.invalid)) { byName[winner] = null; continue }
    let pl = 0
    for (const name of names) {
      const s = stats[name]
      if (name === winner) pl += -s.tBackLiab + s.tLayLiab
      else pl += s.tBack - s.tLay
    }
    byName[winner] = pl
  }
  return byName
}

/** Filter trades by time window (same logic as MatchDetail processTeamData) */
export function filterTradesByTime(trades = [], timeFilter = 'all') {
  if (timeFilter === 'all' || !trades.length) return trades
  const hours = timeFilter === '1h' ? 1 : 3
  const maxTime = Math.max(...trades.map(t => tradeTimestamp(t) ?? 0))
  const cutoff = maxTime - hours * 60 * 60 * 1000
  return trades.filter(t => (tradeTimestamp(t) ?? 0) >= cutoff)
}

const close = (a, b) => a != null && b != null && Math.abs(a - b) <= Math.max(0.02, Math.abs(b) * 1e-8)
const namesFor = (snap, names) => [...new Set([...(snap?.teamNames || []), ...names].filter(Boolean))]
const resultFor = (byName, names, source, extra = {}) => ({ byName, pl1: byName[names[0]] ?? null, pl2: byName[names[1]] ?? null, plDraw: names[2] ? byName[names[2]] ?? null : null, source, ...extra })

/**
 * Two-outcome bookie P/L calculated exclusively from the complete matched
 * per-odds trade rows. Provider P/L summaries are intentionally ignored.
 */
export function getBookiePlFromMatchedTrades(snap, team1, team2) {
  const selected = [team1, team2]
  const team1Trades = snap?.teams?.[team1]?.trades
  const team2Trades = snap?.teams?.[team2]?.trades
  if (!Array.isArray(team1Trades) || !Array.isArray(team2Trades)) {
    return resultFor({}, selected, 'unavailable', {
      verified: false,
      reason: 'Complete per-odds trades are unavailable.',
    })
  }

  const calculated = calcBookiePlFromTrades(team1Trades, team2Trades)
  const stats = { [team1]: calculated.s1, [team2]: calculated.s2 }
  if (calculated.team1Win == null || calculated.team2Win == null) {
    return resultFor({}, selected, 'unavailable', {
      verified: false,
      reason: 'One or more per-odds trades are malformed.',
      stats,
    })
  }

  return resultFor({
    [team1]: calculated.team1Win,
    [team2]: calculated.team2Win,
  }, selected, 'per-odds-trades', { verified: true, stats })
}

/**
 * Full bookmaker settlement P/L (2-way or 3-way with Draw) computed directly
 * from every matched bet placed on the market:
 *   Winner = (-BackLiab_winner + LayLiab_winner) + sum_{other} (BackStake_other - LayStake_other)
 */
export function getSettledBookiePl(snap, team1, team2, drawName = null) {
  const selected = [team1, team2, ...(drawName ? [drawName] : [])]
  if (!snap || snap.error || snap._seeded) {
    return resultFor({}, selected, 'unavailable', { verified: false, reason: 'Snapshot trades are unavailable.' })
  }

  const tradeMap = {}
  for (const name of selected) {
    const trades = snap.teams?.[name]?.trades
    if (!Array.isArray(trades)) {
      return resultFor({}, selected, 'unavailable', { verified: false, reason: 'Complete per-odds trades are unavailable.' })
    }
    tradeMap[name] = trades
  }

  const hasAnyTrade = selected.some((name) => tradeMap[name].length > 0)
  if (!hasAnyTrade && snap.tradesComplete !== true) {
    return resultFor({}, selected, 'unavailable', { verified: false, reason: 'No matched bets recorded yet.' })
  }

  const byName = calcBookiePlMulti(tradeMap)
  if (selected.some((name) => byName[name] == null)) {
    return resultFor({}, selected, 'unavailable', { verified: false, reason: 'One or more per-odds trades are malformed.' })
  }

  return resultFor(byName, selected, 'per-odds-trades', { verified: true })
}

/**
 * Direct provider P/L from tennisliveload (teams[].pnlIfWins, falling back to
 * inPlayPnl or preMatchPnl), intentionally bypassing buggy deepMetrics.simplePL
 * and falling back to full trade settlement when direct API P/L fields are absent.
 */
export function getDirectProviderBookiePl(snap, team1, team2, drawName = null) {
  const selected = [team1, team2, ...(drawName ? [drawName] : [])]
  if (!snap || snap.error || snap._seeded) {
    return resultFor({}, selected, 'unavailable', { verified: false, reason: 'Snapshot P/L is unavailable.' })
  }

  const teamNames = Array.isArray(snap.teamNames) ? snap.teamNames : []
  const byName = {}
  for (const name of selected) {
    const teamIndex = teamNames.indexOf(name)
    const periodKey = teamIndex >= 0 ? `team${teamIndex + 1}` : null
    const direct = finiteNumber(
      snap.teams?.[name]?.pnlIfWins
      ?? (periodKey ? (snap.inPlayPnl?.[periodKey] ?? snap.preMatchPnl?.[periodKey]) : null),
    )
    if (direct != null) byName[name] = direct
  }

  if (selected.every((name) => byName[name] != null)) {
    return resultFor(byName, selected, 'tennisliveload', { verified: false })
  }

  return getSettledBookiePl(snap, team1, team2, drawName)
}

/** Exact pre-match settlement P/L, using odds-bearing trades only when they
 * fully reconcile to the provider Back/Lay totals shown for every outcome. */
export function getBookiePlFromPreMatchTrades(snap, team1, team2, drawName = null, {
  startTime, expectedVolumes = {},
} = {}) {
  const selected = [team1, team2, ...(drawName ? [drawName] : [])]
  const names = namesFor(snap, selected)
  const start = timestamp(snap?.startTime ?? startTime)
  const unavailable = reason => resultFor({}, selected, 'unavailable', { verified: false, reason })
  if (!Array.isArray(snap?.teamNames) || names.length < 2 || start == null) {
    return unavailable('Match start time or selections are unavailable.')
  }

  const trades = {}
  const stats = {}
  for (const name of names) {
    const rows = snap?.teams?.[name]?.trades
    if (!Array.isArray(rows) || rows.some(row => tradeTimestamp(row) == null)) {
      return unavailable('Complete timestamped pre-match trades are unavailable.')
    }
    trades[name] = rows.filter(row => tradeTimestamp(row) < start)
    stats[name] = getTradeStats(trades[name])
    if (stats[name].invalid) return unavailable('A pre-match trade is missing valid odds or stake data.')
    const expected = expectedVolumes[name]
    if (!expected || !close(stats[name].tBack, finiteNumber(expected.back))
      || !close(stats[name].tLay, finiteNumber(expected.lay))) {
      return unavailable('Matched pre-match trades do not cover the displayed Back/Lay totals.')
    }
  }

  const byName = calcBookiePlMulti(trades)
  if (selected.some(name => byName[name] == null)) {
    return unavailable('Pre-match P/L could not be calculated from matched odds.')
  }
  return resultFor(byName, selected, 'pre-match-priced-trades', { verified: true, stats })
}

function ledger(snap, names) {
  const trades = Object.fromEntries(names.map(name => [name, Array.isArray(snap?.teams?.[name]?.trades) ? snap.teams[name].trades : []]))
  const stats = Object.fromEntries(names.map(name => [name, getTradeStats(trades[name])]))
  return { trades, stats, valid: names.every(name => Array.isArray(snap?.teams?.[name]?.trades) && !stats[name].invalid) }
}

function volumeMatches(snap, stats, volumes) {
  if (!Array.isArray(snap?.teamNames) || snap.teamNames.length < 2 || Object.keys(stats).some(name => !snap.teamNames.includes(name))) return false
  return (snap.teamNames || []).every((name, i) => {
    const volume = volumes?.[`team${i + 1}`]
    return stats[name] && close(stats[name].tBack, finiteNumber(volume?.back)) && close(stats[name].tLay, finiteNumber(volume?.lay))
  })
}

function capturedPeriodResult(snap, selected, names, volumeField, pnlField) {
  if (!Array.isArray(snap?.teamNames) || snap.teamNames.length < 2) return null
  const byName = {}
  const stats = {}
  for (const name of names) {
    const index = snap.teamNames.indexOf(name)
    if (index < 0) return null
    const key = `team${index + 1}`
    const pnl = finiteNumber(snap?.[pnlField]?.[key])
    const back = finiteNumber(snap?.[volumeField]?.[key]?.back)
    const lay = finiteNumber(snap?.[volumeField]?.[key]?.lay)
    if (pnl == null || back == null || lay == null || back < 0 || lay < 0) return null
    byName[name] = pnl
    stats[name] = { tBack: back, tLay: lay, tBackLiab: null, tLayLiab: null, invalid: 0 }
  }
  // The upstream period P/L is useful as a historical snapshot, but the
  // period stake totals do not contain prices/liabilities. It therefore
  // cannot be independently reproduced from these aggregates alone.
  return resultFor(byName, selected, 'provider', { verified: false, stats })
}

/** Original bookie P/L behavior used by the first match and toss screens. */
export function getBookiePl(snap, t1, t2, drawName = null) {
  const selected = [t1, t2, ...(drawName ? [drawName] : [])]
  const simplePl = snap?.deepMetrics?.simplePL || {}
  const team1 = snap?.teams?.[t1] || {}
  const team2 = snap?.teams?.[t2] || {}
  const draw = drawName ? (snap?.teams?.[drawName] || {}) : null

  const apiPl1 = finiteNumber(simplePl.team1_win ?? team1.pnlIfWins)
  const apiPl2 = finiteNumber(simplePl.team2_win ?? team2.pnlIfWins)
  const apiPlDraw = drawName
    ? finiteNumber(simplePl.draw_win ?? simplePl.team3_win ?? draw?.pnlIfWins)
    : null

  const tradeMap = {
    [t1]: Array.isArray(team1.trades) ? team1.trades : [],
    [t2]: Array.isArray(team2.trades) ? team2.trades : [],
  }
  if (drawName) tradeMap[drawName] = Array.isArray(draw?.trades) ? draw.trades : []
  const stats = Object.fromEntries(selected.map(name => [name, getTradeStats(tradeMap[name])]))

  if (apiPl1 != null && apiPl2 != null && (!drawName || apiPlDraw != null)) {
    return resultFor({
      [t1]: apiPl1,
      [t2]: apiPl2,
      ...(drawName ? { [drawName]: apiPlDraw } : {}),
    }, selected, 'api', { verified: false, stats })
  }

  const calculated = calcBookiePlMulti(tradeMap)
  return resultFor({
    [t1]: apiPl1 ?? calculated[t1] ?? null,
    [t2]: apiPl2 ?? calculated[t2] ?? null,
    ...(drawName ? { [drawName]: apiPlDraw ?? calculated[drawName] ?? null } : {}),
  }, selected, 'trades', { verified: true, stats })
}

/** Same settlement formula for every window. Volumes must cover the selected
 * ledger; otherwise do not substitute current odds or an unrelated period P/L. */
export function getBookiePlWindows(snap, t1, t2, drawName = null, options = {}) {
  const selected = [t1, t2, ...(drawName ? [drawName] : [])]
  const names = namesFor(snap, selected)
  const { trades, valid } = ledger(snap, names)
  const start = timestamp(snap?.startTime ?? options.startTime)
  const asOf = timestamp(snap?.serverTime ?? snap?.updatedAt) ?? timestamp(options.now)
  const all = getBookiePl(snap, t1, t2, drawName)
  const windows = { all }
  for (const [key, field, pnlField] of [
    ['preMatch', 'preMatchVolume', 'preMatchPnl'],
    ['live', 'inPlayVolume', 'inPlayPnl'],
    ['threeMin', 'threeMinVolume', 'threeMinPnl'],
  ]) {
    const unavailable = resultFor({}, selected, 'unavailable', { reason: 'Complete trades for this time window are unavailable.' })
    windows[key] = unavailable
    // Keep a provider snapshot visible when its full pair of values and stake
    // totals exists, but do not label it as an independently verified result.
    const captured = capturedPeriodResult(snap, selected, names, field, pnlField)
    if (captured) { windows[key] = captured; continue }

    if (!valid || start == null || (key !== 'preMatch' && asOf == null)) continue
    const hasTimes = names.every(name => trades[name].every(trade => tradeTimestamp(trade) != null))
    if (!hasTimes) continue
    const filtered = Object.fromEntries(names.map(name => [name, trades[name].filter(trade => {
      const time = tradeTimestamp(trade)
      if (asOf != null && time > asOf) return false
      return key === 'preMatch'
        ? time < start
        : key === 'live'
          ? time >= start
          : time >= Math.max(start, asOf - 180000)
    })]))
    const stats = Object.fromEntries(names.map(name => [name, getTradeStats(filtered[name])]))
    const declaredVolumes = snap?.[field]
    if (declaredVolumes ? !volumeMatches(snap, stats, declaredVolumes) : snap?.tradesComplete !== true) continue
    windows[key] = resultFor(calcBookiePlMulti(filtered), selected, 'trades', { verified: true, stats, asOf })
  }
  return windows
}

/** advancedMetricsV2 preferred; falls back to advancedMetrics */
export function getTeamMetrics(snap, teamIdx) {
  const key = teamIdx === 0 ? 'team1' : 'team2'
  const v2 = snap?.advancedMetricsV2?.[key] || {}
  const v1 = snap?.advancedMetrics?.[key] || {}
  return {
    back: v2.back ?? v1.back ?? 0,
    lay: v2.lay ?? v1.lay ?? 0,
    totalBet: v2.totalBet ?? v1.totalVolume ?? 0,
    backPercentage: v1.backPercentage ?? 50,
  }
}

/** Display only matched stakes; V2 back/lay are liabilities, not volumes. */
export function getSelectionStakes(snap, name) {
  const index = snap?.teamNames?.indexOf(name) ?? -1
  const declared = index >= 0 ? snap?.advancedMetrics?.[`team${index + 1}`] : null
  const back = finiteNumber(declared?.back)
  const lay = finiteNumber(declared?.lay)
  if (back != null && lay != null && back >= 0 && lay >= 0) return { back, lay, totalBet: back + lay }
  const rows = snap?.teams?.[name]?.trades
  if (snap?.tradesComplete === true && Array.isArray(rows)) {
    const stats = getTradeStats(rows)
    if (!stats.invalid) return { back: stats.tBack, lay: stats.tLay, totalBet: stats.tBack + stats.tLay }
  }
  return { back: null, lay: null, totalBet: null }
}

export function latestMatchedPrice(trades = []) {
  const rows = trades.filter(trade => finiteNumber(trade?.price) > 1 && finiteNumber(trade?.size) >= 0 && tradeSide(trade) && tradeTimestamp(trade) != null)
  rows.sort((a, b) => tradeTimestamp(b) - tradeTimestamp(a))
  return finiteNumber(rows[0]?.price)
}

/**
 * Derive live in-play period P/L from current simplePL minus locked pre-match
 * P/L once a non-toss match is live/ended (since upstream freezes inPlayPnl).
 */
export function getLiveInPlayPeriodPnl({
  totalPnlValues = [],
  preMatchPnlValues = [],
  inPlayPnlValues = [],
  isToss = false,
  isLiveOrEnded = false,
} = {}) {
  return [0, 1].map(index => {
    const provider = finiteNumber(inPlayPnlValues[index])
    if (isToss || !isLiveOrEnded) return provider
    const total = finiteNumber(totalPnlValues[index])
    const pre = finiteNumber(preMatchPnlValues[index])
    return total != null && pre != null ? total - pre : provider
  })
}

/**
 * Derive Last 3 min P/L directly from matched bets in the trailing 3-minute
 * window (falling back to provider threeMinPnl when no recent trades exist).
 */
export function getLastThreeMinBetsPnl(snap, t1, t2, drawName = null) {
  const names = [t1, t2]
  const fallback = names.map((_, index) => finiteNumber(snap?.threeMinPnl?.[`team${index + 1}`]))
  if (!snap || snap.error || snap._seeded) return fallback

  const tradeArrays = names.map(name => snap.teams?.[name]?.trades)
  if (!tradeArrays.every(Array.isArray)) return fallback

  let maxTradeTime = null
  for (const rows of tradeArrays) {
    for (const row of rows) {
      const time = tradeTimestamp(row)
      if (time != null && (maxTradeTime == null || time > maxTradeTime)) maxTradeTime = time
    }
  }
  const asOf = timestamp(snap.serverTime ?? snap.updatedAt) ?? maxTradeTime
  if (asOf == null) return fallback

  const start = timestamp(snap.startTime)
  const cutoff = start != null ? Math.max(start, asOf - 180000) : (asOf - 180000)
  const filteredByTeam = tradeArrays.map(rows => rows.filter(row => {
    const time = tradeTimestamp(row)
    return time != null && time <= asOf && time >= cutoff
  }))
  if (!filteredByTeam.some(rows => rows.length > 0)) return fallback

  const allSelected = [t1, t2, ...(drawName ? [drawName] : [])]
  const computed = allSelected.slice(0, 2).map((_, index) => {
    const stats = getTradeStats(filteredByTeam[index])
    if (stats.invalid) return null
    return calcSimpleBookiePl(stats.tBackLiab, stats.tLay)
  })
  return computed.every(v => v != null) ? computed : fallback
}

/**
 * Counterparty P/L by result from aggregate back/lay stakes at one price per selection.
 * Positive takers P/L means negative bookie (counterparty) P/L and vice versa.
 */
export function calcPnL(selections = []) {
  if (!Array.isArray(selections) || selections.length < 2) return []
  const valid = selections.every(s => (
    s && finiteNumber(s.back) >= 0 && finiteNumber(s.lay) >= 0 && finiteNumber(s.price) > 1
  ))
  if (!valid) return []

  return selections.map((winner, w) => {
    let takers = 0
    for (let i = 0; i < selections.length; i++) {
      const s = selections[i]
      const back = Number(s.back)
      const lay = Number(s.lay)
      const k = Number(s.price) - 1
      if (i === w) takers += back * k - lay * k
      else takers += -back + lay
    }
    return { winner: winner.name, takers, bookie: -takers }
  })
}

export function subtotalBySelection(rows = []) {
  const out = {}
  for (const r of rows) {
    out[r.selection] = (out[r.selection] || 0) + r.bookiePnL
  }
  return out
}

/**
 * Per-odd breakdown across every winner scenario:
 * returns each price-level row (`Selection | Odd | Back | Lay | Bookie P&L`),
 * selection-wise subtotals, and match total (with optional positive-profit commission).
 */
export function calcPnLDetailed(selections = [], commission = 0) {
  if (!Array.isArray(selections) || selections.length < 2) return []
  const comm = finiteNumber(commission)
  const validComm = comm != null && comm >= 0 && comm < 1 ? comm : 0
  const valid = selections.every(s => (
    s && Array.isArray(s.levels) && s.levels.every(l => (
      l && finiteNumber(l.price) > 1 && finiteNumber(l.back) >= 0 && finiteNumber(l.lay) >= 0
    ))
  ))
  if (!valid) return []

  return selections.map((winner, w) => {
    const rows = []
    let takersTotal = 0

    for (let i = 0; i < selections.length; i++) {
      const sel = selections[i]
      const isWinner = i === w
      let selTotal = 0

      for (const l of sel.levels) {
        const back = Number(l.back)
        const lay = Number(l.lay)
        const price = Number(l.price)
        const k = price - 1
        const takers = isWinner
          ? back * k - lay * k
          : -back + lay
        selTotal += takers
        rows.push({
          selection: sel.name,
          price,
          back,
          lay,
          takersPnL: takers,
          bookiePnL: -takers,
        })
      }

      takersTotal += selTotal
    }

    let bookie = -takersTotal
    if (bookie > 0 && validComm > 0) bookie *= (1 - validComm)

    return {
      winner: winner.name,
      rows,
      subtotals: subtotalBySelection(rows),
      takersTotal,
      bookieTotal: bookie,
      bookieSide: bookie >= 0 ? 'PROFIT' : 'LOSS',
    }
  })
}

/**
 * Exact price-level counterparty P/L by result when per-price matched levels exist.
 */
export function calcPnLByLevel(selections = []) {
  return calcPnLDetailed(selections, 0).map(entry => ({
    winner: entry.winner,
    takers: entry.takersTotal,
    bookie: entry.bookieTotal,
  }))
}

function buildLevelsFromTrades(trades) {
  if (!Array.isArray(trades) || trades.length === 0) return null
  const byPrice = new Map()
  for (const trade of trades) {
    const price = finiteNumber(trade?.price)
    const size = finiteNumber(trade?.size)
    const side = tradeSide(trade)
    if (price == null || price <= 1 || size == null || size < 0 || !side) return null
    const row = byPrice.get(price) || { price, back: 0, lay: 0 }
    row[side] += size
    byPrice.set(price, row)
  }
  return [...byPrice.values()].sort((a, b) => a.price - b.price)
}

/**
 * Scenario P/L breakdown (Takers vs Bookie counterparty) across all outcomes:
 * prefers calcPnLDetailed (per-odd levels) when trades exist on both main outcomes,
 * otherwise falls back to calcPnL using total stakes at current odds.
 */
export function getCounterpartyBookieScenarios(snap, outcomes = [], fallbackQuotes = {}, { commission = 0, allowSingleSideLevels = false } = {}) {
  const names = (outcomes || []).filter(Boolean)
  if (!snap || snap.error || snap._seeded || names.length < 2) {
    return { mode: 'unavailable', rows: [] }
  }

  const levelsList = names.map(name => {
    const rawTrades = snap.teams?.[name]?.trades
    if (allowSingleSideLevels && Array.isArray(rawTrades) && rawTrades.length === 0) return []
    return buildLevelsFromTrades(rawTrades)
  })
  const mainLevels = levelsList.slice(0, 2)
  const mainHaveLevels = allowSingleSideLevels
    ? mainLevels.every(Array.isArray) && mainLevels.some(levels => levels.length > 0)
    : mainLevels.every(levels => Array.isArray(levels) && levels.length > 0)
  if (mainHaveLevels && levelsList.every((levels, index) => (
    allowSingleSideLevels ? Array.isArray(levels) : (Array.isArray(levels) ? levels.length > 0 : isDrawOutcomeName(names[index]))
  ))) {
    const detailed = calcPnLDetailed(names.map((name, index) => ({
      name,
      levels: levelsList[index] || [],
    })), commission)
    if (detailed.length >= 2) {
      return {
        mode: 'levels',
        rows: detailed.map(entry => ({
          winner: entry.winner,
          takers: entry.takersTotal,
          bookie: entry.bookieTotal,
          bookieSide: entry.bookieSide,
          subtotals: entry.subtotals,
          levels: entry.rows,
        })),
      }
    }
  }

  const selections = names.map((name) => {
    const stakes = getSelectionStakes(snap, name)
    const back = finiteNumber(stakes.back)
    const lay = finiteNumber(stakes.lay)
    const price = finiteNumber(fallbackQuotes?.[name]) ?? latestMatchedPrice(snap.teams?.[name]?.trades || [])
    return { name, back, lay, price }
  })
  const mainHaveEstimate = selections.slice(0, 2).every(s => (
    s.back != null && s.lay != null && (s.back > 0 || s.lay > 0) && s.price > 1
  ))
  if (mainHaveEstimate && selections.every((s, index) => (
    (s.back != null && s.lay != null && s.price > 1) || isDrawOutcomeName(names[index])
  ))) {
    const normalized = selections.map(s => ({
      name: s.name,
      back: s.back ?? 0,
      lay: s.lay ?? 0,
      price: s.price > 1 ? s.price : 2,
    }))
    const comm = finiteNumber(commission)
    const validComm = comm != null && comm >= 0 && comm < 1 ? comm : 0
    const rows = calcPnL(normalized).map(r => {
      const bookie = r.bookie > 0 && validComm > 0 ? r.bookie * (1 - validComm) : r.bookie
      return {
        ...r,
        bookie,
        bookieSide: bookie >= 0 ? 'PROFIT' : 'LOSS',
        subtotals: {},
        levels: [],
      }
    })
    if (rows.length >= 2) return { mode: 'estimate', rows }
  }

  return { mode: 'unavailable', rows: [] }
}

function recoverTwoWayPreMatchExposure(snap, names, preMatchPeriod = null) {
  if (!Array.isArray(names) || names.length !== 2 || isDrawOutcomeName(names[0]) || isDrawOutcomeName(names[1])) {
    return null
  }
  const fields = names.map((name) => {
    const idx = snap.teamNames?.indexOf(name) ?? -1
    const key = idx >= 0 ? `team${idx + 1}` : null
    if (!key) return null
    const volume = preMatchPeriod?.volume?.[key] || snap.preMatchVolume?.[key]
    const total = finiteNumber(preMatchPeriod?.bets?.[key] ?? snap.preMatchTotalBets?.[key])
    const pnl = finiteNumber(preMatchPeriod?.pnl?.[key] ?? snap.preMatchPnl?.[key])
    return {
      back: finiteNumber(volume?.back),
      lay: finiteNumber(volume?.lay),
      total,
      pnl,
    }
  })
  if (fields.some(f => !f || f.back == null || f.lay == null || f.total == null || f.pnl == null || f.back < 0 || f.lay < 0 || f.total < 0)) {
    return null
  }
  const byName = {}
  for (let i = 0; i < 2; i++) {
    const own = fields[i]
    const other = fields[1 - i]
    let backExposure = own.total - other.lay
    let layExposure = own.pnl + backExposure - other.back + other.lay
    if (!Number.isFinite(backExposure) || !Number.isFinite(layExposure) || backExposure < -1e-7 || layExposure < -1e-7) {
      return null
    }
    backExposure = Math.max(0, backExposure)
    layExposure = Math.max(0, layExposure)
    if ((own.back === 0 && backExposure > 1e-7) || (own.lay === 0 && layExposure > 1e-7)) return null
    byName[names[i]] = { backStake: own.back, layStake: own.lay, backExposure, layExposure }
  }
  return byName
}

function resolvePreMatchExposureMap(snap, names, preMatchPeriod = null) {
  const sources = [snap?.preMatchCapture?.exposure, snap?.preMatchExposure]
  for (const source of sources) {
    if (!source || !Array.isArray(snap?.teamNames)) continue
    const map = {}
    let valid = true
    for (const name of names) {
      const idx = snap.teamNames.indexOf(name)
      const entry = idx >= 0 ? source[`team${idx + 1}`] : null
      if (!entry) { valid = false; break }
      const backStake = finiteNumber(entry.backStake)
      const layStake = finiteNumber(entry.layStake)
      const backExposure = finiteNumber(entry.backExposure) ?? (backStake === 0 ? 0 : null)
      const layExposure = finiteNumber(entry.layExposure) ?? (layStake === 0 ? 0 : null)
      if (backStake == null || layStake == null || backExposure == null || layExposure == null
        || backStake < 0 || layStake < 0 || backExposure < 0 || layExposure < 0
        || entry.backComplete === false || entry.layComplete === false) {
        valid = false
        break
      }
      map[name] = { backStake, layStake, backExposure, layExposure }
    }
    if (valid && names.slice(0, 2).some(name => map[name].backStake > 0 || map[name].layStake > 0)) {
      return map
    }
  }
  return recoverTwoWayPreMatchExposure(snap, names, preMatchPeriod)
}

/**
 * Counterparty Bookie Exposure by result computed strictly from pre-match values:
 * 1) Per-odd matched pre-match trades (< startTime) when full price levels exist
 * 2) Exact pre-match exposures + stakes (preMatchCapture / preMatchExposure / pre-match ledger)
 * 3) Pre-match Back/Lay stake estimate at latest pre-match (or fallback) odds
 */
export function getPreMatchCounterpartyBookieScenarios(snap, outcomes = [], fallbackQuotes = {}, {
  preMatchPeriod = null, startTime = null, commission = 0,
} = {}) {
  const names = (outcomes || []).filter(Boolean)
  if (!snap || snap.error || snap._seeded || names.length < 2) {
    return { mode: 'unavailable', rows: [] }
  }

  const comm = finiteNumber(commission)
  const validComm = comm != null && comm >= 0 && comm < 1 ? comm : 0
  const start = timestamp(snap?.startTime ?? startTime)
  const asOf = timestamp(snap?.serverTime ?? snap?.updatedAt)

  const preTradesByName = {}
  if (start != null) {
    for (const name of names) {
      const rows = snap.teams?.[name]?.trades
      if (!Array.isArray(rows) || rows.some(row => tradeTimestamp(row) == null)) continue
      preTradesByName[name] = rows.filter(row => {
        const t = tradeTimestamp(row)
        return t != null && t < start && (asOf == null || t <= asOf)
      })
    }
  }

  // 1) Pre-match per-odd price levels when complete pre-start trades exist for main outcomes
  const preLevelsList = names.map((name) => {
    const preRows = preTradesByName[name]
    if (!Array.isArray(preRows) || !preRows.length) return null
    const stats = getTradeStats(preRows)
    if (stats.invalid) return null
    const idx = snap.teamNames?.indexOf(name) ?? -1
    const key = idx >= 0 ? `team${idx + 1}` : null
    const declaredVol = key ? (preMatchPeriod?.volume?.[key] || snap.preMatchVolume?.[key]) : null
    const declaredBack = finiteNumber(declaredVol?.back)
    const declaredLay = finiteNumber(declaredVol?.lay)
    if (declaredBack != null && !close(stats.tBack, declaredBack)) return null
    if (declaredLay != null && !close(stats.tLay, declaredLay)) return null
    return buildLevelsFromTrades(preRows)
  })

  const mainHavePreLevels = preLevelsList.slice(0, 2).every(levels => Array.isArray(levels) && levels.length > 0)
  if (mainHavePreLevels && preLevelsList.every((levels, index) => (
    Array.isArray(levels) ? levels.length > 0 : isDrawOutcomeName(names[index])
  ))) {
    const detailed = calcPnLDetailed(names.map((name, index) => ({
      name,
      levels: preLevelsList[index] || [],
    })), validComm)
    if (detailed.length >= 2) {
      return {
        mode: 'levels',
        rows: detailed.map(entry => ({
          winner: entry.winner,
          takers: entry.takersTotal,
          bookie: entry.bookieTotal,
          bookieSide: entry.bookieSide,
          subtotals: entry.subtotals,
          levels: entry.rows,
        })),
      }
    }
  }

  // 2) Exact pre-match ledger from captured/recovered backExposure, layExposure, backStake, layStake
  const exposureMap = resolvePreMatchExposureMap(snap, names, preMatchPeriod)
  if (exposureMap) {
    const rows = names.map((winnerName) => {
      const w = exposureMap[winnerName]
      let takers = w.backExposure - w.layExposure
      for (const name of names) {
        if (name === winnerName) continue
        const other = exposureMap[name]
        takers += other.layStake - other.backStake
      }
      let bookie = -takers
      if (bookie > 0 && validComm > 0) bookie *= (1 - validComm)
      return {
        winner: winnerName,
        takers,
        bookie,
        bookieSide: bookie >= 0 ? 'PROFIT' : 'LOSS',
        subtotals: {},
        levels: [],
      }
    })
    if (rows.length >= 2) return { mode: 'exposure', rows }
  }

  // 3) Pre-match Back/Lay stake estimate at latest pre-match (or fallback) odds
  const selections = names.map((name) => {
    const idx = snap.teamNames?.indexOf(name) ?? -1
    const key = idx >= 0 ? `team${idx + 1}` : null
    const vol = key ? (preMatchPeriod?.volume?.[key] || snap.preMatchCapture?.volume?.[key] || snap.preMatchVolume?.[key]) : null
    const back = finiteNumber(vol?.back)
    const lay = finiteNumber(vol?.lay)
    const prePrice = Array.isArray(preTradesByName[name]) ? latestMatchedPrice(preTradesByName[name]) : null
    const price = prePrice ?? finiteNumber(key ? snap.preMatchOdds?.[key] : null) ?? finiteNumber(fallbackQuotes?.[name])
    return { name, back, lay, price }
  })

  const mainHaveEstimate = selections.slice(0, 2).every(s => (
    s.back != null && s.lay != null && (s.back > 0 || s.lay > 0) && s.price > 1
  ))
  if (mainHaveEstimate && selections.every((s, index) => (
    (s.back != null && s.lay != null && s.price > 1) || isDrawOutcomeName(names[index])
  ))) {
    const normalized = selections.map(s => ({
      name: s.name,
      back: s.back ?? 0,
      lay: s.lay ?? 0,
      price: s.price > 1 ? s.price : 2,
    }))
    const rows = calcPnL(normalized).map(r => {
      const bookie = r.bookie > 0 && validComm > 0 ? r.bookie * (1 - validComm) : r.bookie
      return {
        ...r,
        bookie,
        bookieSide: bookie >= 0 ? 'PROFIT' : 'LOSS',
        subtotals: {},
        levels: [],
      }
    })
    if (rows.length >= 2) return { mode: 'estimate', rows }
  }

  return { mode: 'unavailable', rows: [] }
}

export default getBookiePl

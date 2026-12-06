import { finiteNumber, timestamp, tradeSide, tradeTimestamp } from './bookiePl.js'
import { isMatchEnded } from './matchTiming.js'
import {isPreMatchCapture} from '../../../server/utils/preMatchExposure.mjs'
import { calculateTradedBackersPnl, getSelectionBackersPnl } from '../../../server/utils/backersPnl.mjs'
import {
  providerTotalPair, getCurrentProviderTotals, getExplicitPreMatchProviderTotals,
  canObservePreMatchProviderTotals,
} from '../../../server/utils/providerTotals.mjs'

/** Current provider totals. These may continue changing after the market goes live. */
export const getLiveProviderTotals = getCurrentProviderTotals

/** Prefer durable server captures, preserving a valid zero and partial team values. */
export function getFrozenPreMatchProviderTotals(snapshot, stored = null) {
  const server = getExplicitPreMatchProviderTotals(snapshot)
  const local = providerTotalPair(stored)
  const pair = [0, 1].map(index => server?.[index] ?? local?.[index] ?? null)
  return pair.some(value => value != null) ? pair : null
}

/** Unknown kickoff times cannot safely be treated as pre-match. */
export function canCapturePreMatchProviderTotals(snapshot, now = Date.now()) {
  return canObservePreMatchProviderTotals(snapshot, now)
}

const reportedActivityPair = source => {
  const values = [finiteNumber(source?.team1), finiteNumber(source?.team2)]
    .map(value => value != null && value >= 0 ? value : null)
  return values.some(value => value != null) ? values : null
}

/** Provider-reported activity for the selected period. The pre-match ledger
 * also supplies pre-match provider totals; deepMetrics.totals is the current
 * all-market value and can keep changing after kickoff. */
export function getMarketBetActivity(snapshot, { live = false, frozenPreMatchBets = null } = {}) {
  const useInPlay = live || isMatchEnded(snapshot)
  const liveValues = reportedActivityPair(snapshot?.inPlayTotalBets)
  const preValues = reportedActivityPair(frozenPreMatchBets)
    || reportedActivityPair(snapshot?.preMatchTotalBets)
  const values = (useInPlay ? liveValues : null) || preValues
  return {
    values: values || [null, null],
    total: values ? values.reduce((sum, value) => sum + (value || 0), 0) : null,
    period: useInPlay && liveValues ? 'in-play' : 'pre-match',
  }
}

/** Counts captured trade entries, not provider activity totals or unique bets. */
export function getPreMatchTradeActivity(snapshot, { startTime } = {}) {
  const start = timestamp(snapshot?.startTime) ?? timestamp(startTime)
  const names = snapshot?.teamNames
  const unavailable = reason => ({ available: false, counts: {}, total: null, reason })
  if (start == null) return unavailable('Match start time unavailable.')
  if (!Array.isArray(names) || names.length < 2) return unavailable('Selection trade history unavailable.')
  const capture=snapshot?.preMatchCapture
  if(isPreMatchCapture(capture,start) && capture.exposure) {
    const counts=Object.fromEntries(names.map((name,index)=>{
      const count=capture.exposure[`team${index+1}`]?.recordedTrades
      return [name,Number.isInteger(count)?count:null]
    }))
    const known=Object.values(counts).filter(count=>count!=null)
    const total=known.length===names.length?known.reduce((sum,count)=>sum+count,0):null
    return known.length>0 ? {available:true,counts,total} : unavailable('Trade counts were not captured with the provider period ledger.')
  }

  const counts = {}
  for (const name of names) {
    const trades = snapshot?.teams?.[name]?.trades
    const captured = capture && !isPreMatchCapture(capture,start) ? null : snapshot?.preMatchExposure?.[`team${names.indexOf(name)+1}`]
    if (!Array.isArray(trades) && !Number.isInteger(captured?.recordedTrades)) return unavailable('Selection trade history unavailable.')
    let count = 0
    for (const trade of trades || []) {
      if (!(finiteNumber(trade?.size) > 0 && finiteNumber(trade?.price) > 1 && tradeSide(trade))) continue
      const time = tradeTimestamp(trade)
      if (time == null) return unavailable('One or more recorded trades have no valid timestamp.')
      if (time < start) count++
    }
    counts[name] = Math.max(count,Number.isInteger(captured?.recordedTrades) ? captured.recordedTrades : 0)
  }
  if (Object.values(counts).every(count=>count===0) && Object.values(snapshot?.preMatchVolume || {})
    .some(volume=>finiteNumber(volume?.back)>0 || finiteNumber(volume?.lay)>0))
    return unavailable('Pre-match trade entries are no longer present in the live feed.')
  return { available: true, counts, total: Object.values(counts).reduce((sum, count) => sum + count, 0) }
}

const ladderArray = (...values) => values.find(Array.isArray)

/** Tennis overview retains the original matched-volume P/L calculation. */
export function getTennisBackersPnl(snapshot) {
  if (!snapshot || snapshot.error || snapshot._seeded) return null
  const names = snapshot.teamNames
    ?? snapshot.runners?.map(runner => runner.runnerName || runner.name || runner.team)
  if (!Array.isArray(names) || names.length < 2 || names.some(name => !name)) return null
  const exchange = calculateTradedBackersPnl(snapshot)
  if (exchange && names.every(name => getSelectionBackersPnl(exchange, name) != null)) return exchange

  const graphs = names.map(name => processTeamData(name, snapshot.teams?.[name]))
  const runners = graphs.map(({ name, hasTradeData, orderBook, invalid }) => ({
    runnerName: name,
    tradedVolume: hasTradeData && (orderBook.length || !invalid)
      ? orderBook.map(({ price, traded }) => ({ price, size: traded }))
      : null,
  }))
  if (!runners.some(runner => runner.tradedVolume?.some(level => level.price > 0 && level.size > 0))) return null
  return calculateTradedBackersPnl({ runners })
}

function buildLiquidityBook(teamData, runner, tradedByPrice) {
  const backLevels = ladderArray(
    runner?.ex?.availableToBack, runner?.availableToBack,
    teamData?.ex?.availableToBack, teamData?.availableToBack,
  )
  const layLevels = ladderArray(
    runner?.ex?.availableToLay, runner?.availableToLay,
    teamData?.ex?.availableToLay, teamData?.availableToLay,
  )
  const tradedLevels = ladderArray(
    runner?.ex?.tradedVolume, runner?.tradedVolume,
    teamData?.ex?.tradedVolume, teamData?.tradedVolume,
  )
  const hasTopBack = finiteNumber(runner?.backSize) != null && finiteNumber(runner?.back ?? runner?.backPrice) != null
  const hasTopLay = finiteNumber(runner?.laySize) != null && finiteNumber(runner?.lay ?? runner?.layPrice) != null
  const available = Boolean(backLevels || layLevels || hasTopBack || hasTopLay)
  if (!available) return { available: false, levels: [] }

  const levels = new Map()
  const fallbackTradedByPrice = tradedLevels ? new Map() : tradedByPrice
  const add = (entry, side) => {
    const price = finiteNumber(entry?.price), size = finiteNumber(entry?.size)
    if (price == null || price <= 0 || size == null || size < 0) return
    const row = levels.get(price) || { price, back: 0, lay: 0, traded: fallbackTradedByPrice.get(price) || 0 }
    row[side] += size
    levels.set(price, row)
  }
  backLevels?.forEach(level => add(level, 'back'))
  layLevels?.forEach(level => add(level, 'lay'))
  if ((!backLevels || !backLevels.length) && hasTopBack) add({ price: runner.back ?? runner.backPrice, size: runner.backSize }, 'back')
  if ((!layLevels || !layLevels.length) && hasTopLay) add({ price: runner.lay ?? runner.layPrice, size: runner.laySize }, 'lay')

  tradedLevels?.forEach(entry => {
    const price = finiteNumber(entry?.price), size = finiteNumber(entry?.size)
    if (price == null || price <= 0 || size == null || size < 0) return
    const row = levels.get(price) || { price, back: 0, lay: 0, traded: 0 }
    row.traded = size
    levels.set(price, row)
  })
  return { available: true, levels: [...levels.values()].sort((a, b) => a.price - b.price) }
}

/** Recorded trades plus current executable exchange order-book liquidity when supplied. */
export function processTeamData(name, teamData, runner = null) {
  const available = Array.isArray(teamData?.trades)
  let invalid = 0
  let trades = (available ? teamData.trades : []).flatMap((t, sequence) => {
    const price = finiteNumber(t?.price), size = finiteNumber(t?.size), side = tradeSide(t)
    // Session markets use run lines rather than decimal odds (including zero).
    if (price == null || price < 0 || size == null || size < 0 || !side) { invalid++; return [] }
    return [{ price, size, side, timestamp: tradeTimestamp(t), sequence }]
  })
  const times = trades.flatMap(t => t.timestamp == null ? [] : [t.timestamp])
  const missingTimes = trades.filter(t => t.timestamp == null).length

  const levels = new Map()
  const latestByPrice = new Map()
  let totalBack = 0, totalLay = 0
  for (const t of trades) {
    const row = levels.get(t.price) || { price: t.price, back: 0, lay: 0, traded: 0, totalVol: 0 }
    row[t.side] += t.size
    row.traded += t.size
    row.totalVol += t.size
    levels.set(t.price, row)
    const latest = latestByPrice.get(t.price) || { price: t.price, back: 0, lay: 0, traded: 0, backFreshness: -Infinity, layFreshness: -Infinity }
    const freshness = t.timestamp ?? -t.sequence
    if (freshness > latest[`${t.side}Freshness`]) {
      latest[t.side] = t.size
      latest[`${t.side}Freshness`] = freshness
    }
    latest.traded += t.size
    latestByPrice.set(t.price, latest)
    if (t.side === 'back') totalBack += t.size
    else totalLay += t.size
  }
  const orderBook = [...levels.values()].sort((a, b) => a.price - b.price)
  const recordedLevelBook = [...latestByPrice.values()]
    .map(({ backFreshness: _backFreshness, layFreshness: _layFreshness, ...row }) => row)
    .sort((a, b) => a.price - b.price)
  const tradedByPrice = new Map(orderBook.map(row => [row.price, row.traded]))
  const liquidity = buildLiquidityBook(teamData, runner, tradedByPrice)
  const liquidityBook = liquidity.available ? liquidity.levels : recordedLevelBook
  const chronological = trades.filter(t => t.timestamp != null).sort((a, b) => a.timestamp - b.timestamp)
  const lastPrice = chronological.at(-1)?.price ?? null
  const previous = chronological.findLast(t => t.price !== lastPrice)?.price ?? lastPrice
  const known = available && (missingTimes === 0 || times.length > 0)
  const timeSeries = chronological.map((t, index, list) => {
    const windowStart = Math.max(0, index - 2)
    const slice = list.slice(windowStart, index + 1)
    const ma = Number((slice.reduce((sum, item) => sum + item.price, 0) / slice.length).toFixed(3))
    const probability = t.price > 0 ? Number((100 / t.price).toFixed(1)) : null
    const maProb = probability != null
      ? Number((slice.reduce((sum, item) => sum + (item.price > 0 ? 100 / item.price : 0), 0) / slice.length).toFixed(1))
      : null
    const d = new Date(t.timestamp)
    return {
      time: d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      fullTime: d.toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      timestamp: t.timestamp,
      price: t.price,
      ma,
      probability,
      maProb,
      volume: t.size,
      backVol: t.side === 'back' ? t.size : 0,
      layVol: t.side === 'lay' ? t.size : 0,
      side: t.side,
    }
  })
  return {
    name, available: known, hasTradeData: available, invalid, missingTimes,
    totalBack: known ? totalBack : null, totalLay: known ? totalLay : null,
    totalBet: known ? totalBack + totalLay : null,
    low: orderBook[0]?.price ?? null, high: orderBook.at(-1)?.price ?? null,
    lastPrice, trend: lastPrice > previous ? 'Rising' : lastPrice < previous ? 'Dropping' : 'Neutral',
    orderBook,
    liquidityBook,
    liquidityAvailable: liquidity.available || recordedLevelBook.length > 0,
    liquiditySource: liquidity.available ? 'live' : recordedLevelBook.length ? 'recorded-level' : 'unavailable',
    timeSeries,
  }
}

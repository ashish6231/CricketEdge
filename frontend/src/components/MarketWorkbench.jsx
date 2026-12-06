import { memo, useState, useMemo } from 'react'
import { ArrowDown, ArrowUp, BarChart3, ChevronDown } from 'lucide-react'
import TeamCard from './SelectionVolumeCard'
import TotalBetLoadBars from './TotalBetLoadBars'
import { getPreMatchPeriod } from '../utils/preMatchPeriod'
import { capturePreMatchExposure } from '../../../server/utils/preMatchExposure.mjs'
import { calculateBackersPnl } from '../../../server/utils/backersPnl.mjs'
import { processTeamData, getLiveProviderTotals, getRecordedBackersPnl } from '../utils/selectionVolume'
import {
  getDirectProviderBookiePl,
  getSimpleBookiePl,
  getLastThreeMinBetsPnl,
  getCounterpartyBookieScenarios,
  splitMatchOutcomes,
  isDrawOutcomeName,
  finiteNumber,
  tradeTimestamp,
  tradeSide,
  getSelectionStakes,
} from '../utils/bookiePl'
import { tradeMatchesMarket } from '../utils/sessionMetrics'
import { getMatchStartTimestamp } from '../utils/matchTiming'
import './MatchMarketColumns.css'

function teamEq(a, b) {
  const na = String(a || '').trim().toLowerCase()
  const nb = String(b || '').trim().toLowerCase()
  return !!na && !!nb && (na === nb || na.includes(nb) || nb.includes(na))
}

const formatVolStr = (val) => {
  if (val === null || val === undefined) return '—'
  if (val === 0 || val === '0') return '0.00'
  const num = Number(val)
  if (isNaN(num)) return val.toString()
  const abs = Math.abs(num)
  if (abs >= 10000000) return `${num < 0 ? '-' : ''}${(abs / 10000000).toFixed(2)}Cr`
  if (abs >= 100000) return `${num < 0 ? '-' : ''}${(abs / 100000).toFixed(2)}L`
  if (abs >= 1000) return `${num < 0 ? '-' : ''}${(abs / 1000).toFixed(2)}k`
  return num.toFixed(2)
}

const fmt = (n) => {
  if (n === null || n === undefined) return '—'
  return formatVolStr(n)
}

const fmtRs = (n, format = fmt) => {
  if (n === null || n === undefined) return '—'
  const sign = n >= 0 ? '+' : '−'
  return `${sign}€${format(Math.abs(n))}`
}

const pnlCls = (n) => n == null ? 'text-text-muted' : n >= 0 ? 'text-profit' : 'text-loss'

const formatOdds = (val) => {
  if (val === null || val === undefined || val === 0 || isNaN(Number(val))) return '—'
  return Number(val).toFixed(2)
}

const formatTotalBets = (val) => {
  const number = finiteNumber(val)
  if (number == null) return '—'
  return number.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

const findMarketRunner = (marketSnapshot, teamName) => (marketSnapshot?.runners || []).find(runner =>
  teamEq(runner?.runnerName || runner?.name || runner?.team, teamName)
) || null

const marketRunnerName = runner => runner?.runnerName || runner?.name || runner?.team
const outcomeKey = name => isDrawOutcomeName(name) ? 'draw' : String(name || '').trim().toLowerCase()

function getSelectionBackersPnl(rows, runners, name) {
  if (!rows?.length) return null
  const key = outcomeKey(name)
  const namedRunners = runners.filter(runner => outcomeKey(marketRunnerName(runner)) === key)
  if (namedRunners.length > 1) return null
  const [runner] = namedRunners
  const matches = rows.filter(row => runner?.selectionId == null
    ? outcomeKey(row.runnerName) === key
    : String(row.selectionId) === String(runner.selectionId) && Number(row.handicap ?? 0) === Number(runner.handicap ?? 0)
  )
  return matches.length === 1 ? matches[0].pnl : null
}

const percentage = value => Number.isFinite(value) ? `${value.toFixed(0)}%` : '—'
const initials = name => name.split(/\s+/).map(word => word[0]).join('').slice(0, 3)
const formatStakeVolume = value => value == null ? 'Unavailable' : `€${fmt(value)}`
const exactStakeVolume = value => value == null ? 'Unavailable' : `€${formatTotalBets(value)}`

function SelectionOdds({ side }) {
  return (
    <div className="match-market-team-odds" aria-label={`${side.name} best odds`}>
      <div><small>Back</small><strong>{formatOdds(side.odds?.back)}</strong></div>
      <div><small>Lay</small><strong>{formatOdds(side.odds?.lay)}</strong></div>
    </div>
  )
}

function TeamMarketSummary({ side, marketTotal, ruleDirection }) {
  const share = marketTotal > 0 ? percentage(side.moneyPct) : '—'
  const RuleArrow = ruleDirection === 'profit' ? ArrowUp : ArrowDown
  return (
    <section className="match-column-summary" aria-label={`${side.name} match odds and volume`}>
      <header className="match-column-heading">
        <span aria-hidden="true">{initials(side.name)}</span>
        <h3>
          {side.name}
          {ruleDirection && (
            <RuleArrow
              className={`match-team-rule-arrow is-${ruleDirection}`}
              size={14}
              strokeWidth={2.5}
              role="img"
              aria-label={ruleDirection === 'profit' ? 'Profit rule' : 'Loss rule'}
            />
          )}
        </h3>
      </header>
      <SelectionOdds side={side} />
      <div className="match-column-results">
        <div><small>Total Bets</small><strong>{formatTotalBets(side.bets)}</strong></div>
        <div><small>Backers P/L</small><strong className={pnlCls(side.backersPnl)}>{side.backersPnl == null ? 'Unavailable' : fmtRs(side.backersPnl, formatTotalBets)}</strong></div>
      </div>
      <dl className="match-column-stakes">
        <div><dt>Back volume</dt><dd title={exactStakeVolume(side.back)}>{formatStakeVolume(side.back)}</dd></div>
        <div><dt>Lay volume</dt><dd title={exactStakeVolume(side.lay)}>{formatStakeVolume(side.lay)}</dd></div>
      </dl>
      <div className="match-column-matched">
        <div><small>Matched on this selection</small><strong>€{fmt(side.money)}</strong></div>
        <b title="Share of market matched volume">{share}</b>
        <div className="match-column-track" aria-hidden="true"><span style={{ width: `${marketTotal > 0 ? Math.max(0, Math.min(100, side.moneyPct)) : 0}%` }} /></div>
      </div>
    </section>
  )
}

/**
 * Shared match/toss market workbench:
 * - MatchDetail (!isToss): load, market overview with Backers P/L, period data and market graphs
 * - Toss (isToss): Toss Load, market overview with Total PL and Toss Market Graphs
 */
function MarketWorkbench({
  snapshot,
  matchRuleDirection,
  loadLabel = 'Match Load',
  isToss = false,
  liveOdds = null,
  startTime = null,
  preMatchCapture = null,
  preMatchFields = null,
  preMatchProviderTotals = null,
  activeSessions = [],
  sessionTrades = [],
  initialMarketType = 'match_odds',
  initialMetricsPeriod = 'pre',
}) {
  const [metricsPeriod, setMetricsPeriod] = useState(initialMetricsPeriod)
  const [marketType, setMarketType] = useState(initialMarketType)

  const effectiveSnapshot = useMemo(() => {
    if (!snapshot) return null
    const resolvedStart = snapshot.startTime ?? snapshot.openDate ?? snapshot.marketStartTime ?? startTime
    return capturePreMatchExposure(
      resolvedStart != null ? { ...snapshot, startTime: resolvedStart } : snapshot,
      preMatchCapture,
      { now: Date.now() },
    )
  }, [snapshot, startTime, preMatchCapture])

  const resolvedPreMatchFields = useMemo(() => {
    if (preMatchFields) return preMatchFields
    if (!effectiveSnapshot) return null
    return getPreMatchPeriod(effectiveSnapshot, {
      startTime: effectiveSnapshot.startTime ?? startTime,
      capturedTotals: preMatchProviderTotals,
    })
  }, [preMatchFields, effectiveSnapshot, startTime, preMatchProviderTotals])

  const backersPnl = useMemo(() => {
    if (isToss || !snapshot || snapshot._seeded) return null
    if (snapshot.backersPnl !== undefined) return snapshot.backersPnl
    // Legacy Betfair transforms rounded and filtered traded prices before serializing them.
    if (snapshot.metadata?.source === 'betfair') return null
    return calculateBackersPnl(snapshot)
  }, [isToss, snapshot])

  if (!effectiveSnapshot) return null

  const captureState = effectiveSnapshot.preMatchCapture
  const marketRunners = Array.isArray(effectiveSnapshot.runners) ? effectiveSnapshot.runners : []
  const { t1, t2, drawName: listedDraw } = splitMatchOutcomes(effectiveSnapshot.teamNames ?? marketRunners.map(marketRunnerName))
  const drawName = listedDraw || (!isToss && marketRunnerName(marketRunners.find(runner => (
    runner?.status !== 'REMOVED' && isDrawOutcomeName(marketRunnerName(runner))
  )))) || null
  const hasDraw = !!drawName
  const outcomes = [t1, t2, ...(hasDraw ? [drawName] : [])]
  const t1Trades = (effectiveSnapshot.teams?.[t1] || {}).trades || []
  const t2Trades = (effectiveSnapshot.teams?.[t2] || {}).trades || []
  const drawTeamData = hasDraw ? (effectiveSnapshot.teams?.[drawName]
    ?? Object.entries(effectiveSnapshot.teams || {}).find(([name]) => isDrawOutcomeName(name))?.[1]) : null
  const drawTrades = drawTeamData?.trades || []

  const getLatestOdds = (trades, teamKey) => {
    const liveQuote = Object.entries(liveOdds?.odds || {}).find(([name]) => teamEq(name, teamKey))?.[1]
    const sorted = [...trades].sort((a, b) => (tradeTimestamp(b) || 0) - (tradeTimestamp(a) || 0))
    let back = liveQuote?.back ?? sorted.find(t => tradeSide(t) === 'back')?.price
    let lay = liveQuote?.lay ?? sorted.find(t => tradeSide(t) === 'lay')?.price

    if (back == null || lay == null) {
      const runners = Array.isArray(effectiveSnapshot?.runners) ? effectiveSnapshot.runners : []
      const normalizeName = (name) => String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase()
      const targetName = normalizeName(teamKey)
      const runnerName = (runner) => runner?.runnerName || runner?.name || ''
      let runner = runners.find(r => normalizeName(runnerName(r)) === targetName)
      if (!runner && runners.length === effectiveSnapshot?.teamNames?.length) {
        const teamIndex = effectiveSnapshot.teamNames.findIndex(name => normalizeName(name) === targetName)
        if (teamIndex >= 0) runner = runners[teamIndex]
      }
      if (!runner) {
        const possible = runners.filter(r => teamEq(runnerName(r), teamKey))
        if (possible.length === 1) runner = possible[0]
      }
      if (runner) {
        if (back == null) back = runner.back ?? runner.backPrice ?? runner.ex?.availableToBack?.[0]?.price ?? runner.price ?? null
        if (lay == null) lay = runner.lay || runner.layPrice || runner.ex?.availableToLay?.[0]?.price || null
      }
    }

    return { back: finiteNumber(back) > 1 ? finiteNumber(back) : null, lay: finiteNumber(lay) > 1 ? finiteNumber(lay) : null }
  }

  const t1Odds = getLatestOdds(t1Trades, t1)
  const t2Odds = getLatestOdds(t2Trades, t2)
  const drawOdds = hasDraw ? getLatestOdds(drawTrades, drawName) : null
  const am1 = getSelectionStakes(effectiveSnapshot, t1)
  const am2 = getSelectionStakes(effectiveSnapshot, t2)
  const { pl1, pl2, plDraw } = isToss
    ? getDirectProviderBookiePl(effectiveSnapshot, t1, t2, drawName)
    : getSimpleBookiePl(effectiveSnapshot, t1, t2, drawName)

  const validMarketTrades = (trades) => trades.filter(trade => (
    finiteNumber(trade?.size) > 0 && finiteNumber(trade?.price) > 1 && tradeSide(trade)
  ))
  const t1ValidTrades = validMarketTrades(t1Trades)
  const t2ValidTrades = validMarketTrades(t2Trades)
  const drawValidTrades = hasDraw ? validMarketTrades(drawTrades) : []

  const marketProviderTotals = getLiveProviderTotals(effectiveSnapshot) || [null, null]
  const marketTotalBets = marketProviderTotals.every(value => value != null)
    ? marketProviderTotals.reduce((sum, value) => sum + value, 0)
    : null

  const sumTradeMoney = (trades) => trades.reduce((sum, trade) => sum + finiteNumber(trade.size), 0)
  const drawMetrics = hasDraw ? getSelectionStakes(effectiveSnapshot, drawName) : null
  const marketMoney1 = sumTradeMoney(t1ValidTrades) || am1.totalBet || 0
  const marketMoney2 = sumTradeMoney(t2ValidTrades) || am2.totalBet || 0
  const marketMoneyDraw = hasDraw ? (sumTradeMoney(drawValidTrades) || drawMetrics?.totalBet || 0) : 0
  const marketMoneyTotal = marketMoney1 + marketMoney2 + marketMoneyDraw
  const marketMoneyPct1 = marketMoneyTotal > 0 ? (marketMoney1 / marketMoneyTotal) * 100 : 50
  const marketMoneyPct2 = marketMoneyTotal > 0 ? (marketMoney2 / marketMoneyTotal) * 100 : 50
  const marketMoneyPctDraw = marketMoneyTotal > 0 ? (marketMoneyDraw / marketMoneyTotal) * 100 : 0

  const aBack = am1.back || 0
  const aLay = am1.lay || 0
  const bBack = am2.back || 0
  const bLay = am2.lay || 0
  const aRatio = aLay > 0 ? aBack / aLay : null
  const bRatio = bLay > 0 ? bBack / bLay : null
  const aTotalBL = aBack + aLay
  const bTotalBL = bBack + bLay
  const aBackPct = aTotalBL > 0 ? (aBack / aTotalBL) * 100 : 50
  const bBackPct = bTotalBL > 0 ? (bBack / bTotalBL) * 100 : 50

  const finalTmv = effectiveSnapshot.threeMinVolume || {}
  const finalTmb = effectiveSnapshot.threeMinTotalBets || {}
  const exp = effectiveSnapshot.bookmakerExposure || {}
  const exp1 = exp.team1 || {}
  const exp2 = exp.team2 || {}
  const sent = effectiveSnapshot.sentimentScore || {}
  const ns = effectiveSnapshot.netSupport || {}

  const t1GraphData = processTeamData(t1, effectiveSnapshot?.teams?.[t1], findMarketRunner(effectiveSnapshot, t1))
  const t2GraphData = processTeamData(t2, effectiveSnapshot?.teams?.[t2], findMarketRunner(effectiveSnapshot, t2))
  const exchangeBackersPnl = outcomes.map(name => getSelectionBackersPnl(backersPnl, marketRunners, name))
  const recordedBackersPnl = !isToss && !effectiveSnapshot._seeded && exchangeBackersPnl.some(value => value == null)
    ? getRecordedBackersPnl([
      t1GraphData,
      t2GraphData,
      ...(hasDraw ? [processTeamData(drawName, drawTeamData)] : []),
    ])
    : null

  if (t1GraphData) t1GraphData.bookieProfitIfWins = pl1
  if (t2GraphData) t2GraphData.bookieProfitIfWins = pl2
  const marketVol = (t1GraphData?.totalBet || 0) + (t2GraphData?.totalBet || 0)

  const marketSelections = [
    { name: t1, odds: t1Odds, pl: pl1, money: marketMoney1, moneyPct: marketMoneyPct1, bets: marketProviderTotals[0], back: am1.back, lay: am1.lay },
    { name: t2, odds: t2Odds, pl: pl2, money: marketMoney2, moneyPct: marketMoneyPct2, bets: marketProviderTotals[1], back: am2.back, lay: am2.lay },
    ...(hasDraw ? [{ name: drawName, odds: drawOdds, pl: plDraw, money: marketMoneyDraw, moneyPct: marketMoneyPctDraw, bets: null, back: drawMetrics?.back, lay: drawMetrics?.lay }] : []),
  ].map((side, index) => ({
    ...side,
    backersPnl: finiteNumber(recordedBackersPnl?.[index]?.pnl ?? exchangeBackersPnl[index]),
  }))

  const periods = [
    { key: 'pre', label: 'Pre-match', pnl: effectiveSnapshot.preMatchPnl || {}, bets: effectiveSnapshot.preMatchTotalBets || {}, vol: effectiveSnapshot.preMatchVolume || {} },
    { key: 'live', label: 'In-play', pnl: effectiveSnapshot.inPlayPnl || {}, bets: effectiveSnapshot.inPlayTotalBets || {}, vol: effectiveSnapshot.inPlayVolume || {} },
    { key: '3min', label: 'Last 3 min', pnl: effectiveSnapshot.threeMinPnl || {}, bets: finalTmb, vol: finalTmv },
  ]
  const period = periods.find(item => item.key === metricsPeriod) || periods[0]
  const liveProviderTotals = marketProviderTotals
  const selectionKeys = [t1, t2].map(name => `team${(effectiveSnapshot.teamNames || []).indexOf(name) + 1}`)
  const periodValues = field => selectionKeys.map(key => field?.[key])

  const tllPreMatchValues = {
    volume: periodValues(effectiveSnapshot.preMatchVolume),
    pnl: periodValues(effectiveSnapshot.preMatchPnl).map(value => finiteNumber(value)),
    totalBets: periodValues(effectiveSnapshot.preMatchTotalBets),
  }
  const threeMinProviderTotals = selectionKeys.map(key => finiteNumber(effectiveSnapshot.threeMinTotalBets?.[key]))
  const periodProviderTotals = metricsPeriod === 'pre' ? tllPreMatchValues.totalBets
    : metricsPeriod === '3min' ? threeMinProviderTotals : liveProviderTotals
  const preMatchTotals = resolvedPreMatchFields?.providerTotals || [null, null]

  const periodVolumeValues = metricsPeriod === 'pre' ? tllPreMatchValues.volume : periodValues(period.vol)
  const lastThreeMinPnlValues = !isToss
    ? getLastThreeMinBetsPnl(effectiveSnapshot, t1, t2, drawName)
    : periodValues(effectiveSnapshot.threeMinPnl).map(value => finiteNumber(value))
  const periodPnlValues = metricsPeriod === 'pre'
    ? tllPreMatchValues.pnl
    : metricsPeriod === '3min'
      ? lastThreeMinPnlValues
      : periodValues(period.pnl).map(value => finiteNumber(value))

  const counterpartyFallbackQuotes = {
    [t1]: t1Odds?.back ?? t1GraphData?.lastPrice,
    [t2]: t2Odds?.back ?? t2GraphData?.lastPrice,
    ...(hasDraw ? { [drawName]: drawOdds?.back } : {}),
  }
  const counterpartyScenarios = !isToss
    ? getCounterpartyBookieScenarios(effectiveSnapshot, outcomes, counterpartyFallbackQuotes)
    : { mode: 'unavailable', rows: [] }

  const flowRows = [
    { label: 'Bookie P/L', values: [pl1, pl2], format: 'signed', missingLabel: 'Price history unavailable' },
    { label: 'Back stake', values: [am1.back, am2.back], format: 'currency', tone: 'back' },
    { label: 'Lay stake', values: [am1.lay, am2.lay], format: 'currency', tone: 'lay' },
    { label: 'Back / lay ratio', values: [aRatio, bRatio], format: 'ratio' },
    { label: 'Back / lay share', values: [aTotalBL > 0 ? aBackPct : null, bTotalBL > 0 ? bBackPct : null], format: 'split' },
    { label: 'Net exposure', values: [exp1.netExposure, exp2.netExposure], format: 'signed' },
    { label: 'Back risk', values: [exp1.backExposure, exp2.backExposure], format: 'currency', tone: 'back' },
    { label: 'Lay risk', values: [exp1.layExposure, exp2.layExposure], format: 'currency', tone: 'lay' },
    { label: 'Total Bet', values: liveProviderTotals, format: 'total-bet', emphasis: true, missingLabel: 'Unavailable' },
    ...(ns.teamA && sent.teamA ? [{ label: 'Market sentiment', values: [ns.percentageA, ns.percentageB], format: 'percent' }] : []),
  ]

  const periodRows = [
    ...(metricsPeriod === 'pre' ? [
      { label: 'Total Back Volume (all odds)', values: periodVolumeValues.map(value => value?.back), format: 'stake-total', tone: 'back', missingLabel: 'Provider value unavailable' },
      { label: 'Total Lay Volume (all odds)', values: periodVolumeValues.map(value => value?.lay), format: 'stake-total', tone: 'lay', missingLabel: 'Provider value unavailable' },
      { label: 'Total Vol', values: periodVolumeValues.map(value => finiteNumber(value?.total)), format: 'currency-exact', missingLabel: 'Provider value unavailable' },
      {
        label: 'Back / Lay Volume Ratio',
        values: periodVolumeValues.map(value => {
          const back = finiteNumber(value?.back), lay = finiteNumber(value?.lay)
          const ratio = back > 0 && lay > 0 ? back / lay : null
          return Number.isFinite(ratio) ? ratio : null
        }),
        format: 'ratio',
        missingLabel: 'Unavailable',
      },
    ] : []),
    { label: 'P/L', values: periodPnlValues, format: 'signed-exact', missingLabel: 'Provider value unavailable' },
    {
      label: 'Total Bet',
      values: periodProviderTotals,
      format: 'total-bet',
      emphasis: true,
      missingLabel: metricsPeriod === 'pre' ? 'Not captured' : 'Unavailable',
    },
    ...(metricsPeriod === 'pre' ? [{
      label: 'Pre-match provider total',
      values: preMatchTotals,
      format: 'currency',
      emphasis: true,
      missingLabel: 'Not captured',
    }] : []),
    ...(metricsPeriod !== 'pre' ? [
      { label: 'Back volume', values: periodValues(period.vol).map(value => value?.back), format: 'currency', tone: 'back' },
      { label: 'Lay volume', values: periodValues(period.vol).map(value => value?.lay), format: 'currency', tone: 'lay' },
      { label: 'Total Vol', values: periodValues(period.vol).map(value => finiteNumber(value?.total)), format: 'currency-exact', missingLabel: 'Not captured' },
    ] : []),
  ]

  const insightRows = metricsPeriod === 'exposure' ? flowRows : periodRows

  const formatInsightValue = (row, value) => {
    if (value == null && row.missingLabel) return <small>{row.missingLabel}</small>
    if (row.format === 'activity') return value == null ? '—' : <>{value.count.toLocaleString('en-IN')}{value.pct != null && <> <small>{`(${percentage(value.pct)})`}</small></>}</>
    if (row.format === 'total-bet') return formatTotalBets(value)
    if (row.format === 'signed') return fmtRs(value)
    if (row.format === 'signed-exact') return value == null ? '—' : `${value < 0 ? '−' : '+'}€${Math.abs(Number(value)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    if (row.format === 'stake-total') return exactStakeVolume(value)
    if (row.format === 'currency-exact') return value == null ? '—' : `€${Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    if (row.format === 'currency') return value == null ? '—' : value > 0 && value < .005 ? '<€0.01' : `€${fmt(value)}`
    if (row.format === 'ratio') return value == null ? '—' : `${value.toFixed(2)}×`
    if (row.format === 'split') return value == null ? '—' : `${value.toFixed(0)}% / ${(100 - value).toFixed(0)}%`
    if (row.format === 'percent') return value == null ? '—' : `${Number(value).toFixed(1)}%`
    return fmt(value)
  }

  const load = <TotalBetLoadBars markets={[{
    label: loadLabel,
    team1: { name: t1, amount: marketProviderTotals[0] },
    team2: { name: t2, amount: marketProviderTotals[1] },
  }]} />
  const marketHeader = (
    <header className="match-v2-section-head">
      <div>
        <h2 id={isToss ? 'toss-market-heading' : 'match-market-heading'}>Market overview</h2>
        <p>{isToss ? 'Latest recorded odds and matched volume' : recordedBackersPnl
          ? 'Backers P/L if selection wins · Recorded graph trades' : 'Backers P/L if selection wins'}</p>
      </div>
      <span><strong>€{fmt(marketMoneyTotal)}</strong> matched · {formatTotalBets(marketTotalBets)} total bets</span>
    </header>
  )

  if (isToss) {
    return (
      <div className="match-v2-shell">
        {load}
        <section className="match-v2-card" aria-labelledby="toss-market-heading">
          {marketHeader}
          <div className={'match-market-cards' + (hasDraw ? ' has-three' : '')} aria-label="Market activity and odds">
            {marketSelections.map((side, index) => (
              <article className={'match-market-team team-' + index} key={side.name}>
                <header className="match-market-team-name">
                  <span aria-hidden="true">{initials(side.name)}</span><h3>{side.name}</h3>
                </header>
                <SelectionOdds side={side} />
                <div className="match-market-team-stats">
                  <div><small>Total bets</small><strong>{formatTotalBets(side.bets)}</strong></div>
                  <div><small>Total PL</small><strong className={pnlCls(side.pl)}>{fmtRs(side.pl)}</strong></div>
                </div>
                <div className="match-market-team-stats match-market-team-volumes">
                  <div className="is-back"><small>Back volume</small><strong aria-label={side.name + ' back volume'} title={exactStakeVolume(side.back)}>{formatStakeVolume(side.back)}</strong></div>
                  <div className="is-lay"><small>Lay volume</small><strong aria-label={side.name + ' lay volume'} title={exactStakeVolume(side.lay)}>{formatStakeVolume(side.lay)}</strong></div>
                </div>
                <div className="match-market-team-matched">
                  <div><small>Total matched</small><strong>€{fmt(side.money)}</strong><span>of €{fmt(marketMoneyTotal)}</span></div>
                  <b>{marketMoneyTotal > 0 ? percentage(side.moneyPct) : '—'}</b>
                </div>
                <div className="match-market-team-bar" aria-label={side.name + ' ' + (marketMoneyTotal > 0 ? percentage(side.moneyPct) : 'matched share unavailable')}>
                  <span style={{ width: (marketMoneyTotal > 0 ? Math.max(0, Math.min(100, side.moneyPct)) : 0) + '%' }} />
                </div>
              </article>
            ))}
          </div>
        </section>
        <details className="match-v2-card match-depth-panel" open>
          <summary className="match-depth-summary">
            <span><BarChart3 size={16} /><strong>Betfair Market Graphs</strong><small>€{fmt(marketVol)} matched</small></span>
            <ChevronDown size={16} />
          </summary>
          <div className="match-depth-content">
            <div className="bf-market-banner">
              <div><strong>{t1} v {t2}</strong>{effectiveSnapshot.competitionName && <span> · {effectiveSnapshot.competitionName}</span>}</div>
              <span>Toss Market</span>
            </div>
            <header className="match-depth-toolbar">
              <div><h2>Toss Market Graphs</h2><p>Odds & Volume, Price/Volume over time, and Exchange Available/Traded ladder</p></div>
            </header>
            <div className="match-price-grid">
              <TeamCard teamData={t1GraphData} isToss marketVol={marketVol} />
              <TeamCard teamData={t2GraphData} isToss marketVol={marketVol} />
            </div>
          </div>
        </details>
      </div>
    )
  }

  const periodDescription = metricsPeriod === 'exposure' ? 'Recorded market totals'
    : metricsPeriod === 'pre' && captureState?.state === 'locked'
      ? 'Pre-match data locked' + (captureState.capturedAfterStart ? ' after match start' : '') + ' · ' + new Date(captureState.lockedAt).toLocaleString('en-IN')
      : 'Provider-reported period values'
  const periodOptions = [...periods, { key: 'exposure', label: 'Total' }]
  const graphData = [t1GraphData, t2GraphData]
  const marketHistoryEnd = Math.max(...graphData.map(team =>
    team.timeSeries.findLast(point => point.price > 1 && point.volume > 0)?.timestamp ?? 0
  ))
  const graphMatchStart = getMatchStartTimestamp(effectiveSnapshot)
  const sessionNames = Array.isArray(activeSessions) ? [...new Set(activeSessions.filter(Boolean))] : []
  const selectedSessionName = marketType.startsWith('session_') ? marketType.slice('session_'.length) : ''
  const sessionGraphData = sessionNames.includes(selectedSessionName)
    ? processTeamData('Total Runs', {
      trades: (Array.isArray(sessionTrades) ? sessionTrades : [])
        .filter(trade => tradeMatchesMarket(trade, selectedSessionName))
        .map(trade => {
          const side = String(trade?.type || trade?.side || '').trim().toLowerCase()
          if (side === 'yes') return { ...trade, type: 'lay' }
          if (side === 'no') return { ...trade, type: 'back' }
          return trade
        }),
    })
    : null

  return (
    <div className="match-v2-shell match-column-workbench">
      {load}
      <section className="match-column-market" aria-labelledby="match-market-heading">
        {marketHeader}
        <div className="match-team-columns">
          {marketSelections.slice(0, 2).map((side, index) => (
            <article className={'match-team-column team-' + index} key={side.name} aria-label={side.name + ' market details'}>
              <TeamMarketSummary side={side} marketTotal={marketMoneyTotal} ruleDirection={matchRuleDirection} />
            </article>
          ))}
          <section className="match-column-period" aria-labelledby="match-period-heading">
            <header><h3 id="match-period-heading">Period data</h3><p>{periodDescription}</p></header>
            <div className="match-column-period-switch" role="group" aria-label="Metrics period">
              {periodOptions.map(item => (
                <button key={item.key} type="button" aria-pressed={metricsPeriod === item.key} onClick={() => setMetricsPeriod(item.key)}>
                  {item.label}
                </button>
              ))}
            </div>
            <div className="match-v2-table" role="table" aria-label={metricsPeriod === 'exposure' ? 'Total market metrics and exposure' : `${period.label} metrics`}>
              <div className="match-v2-table-head" role="row">
                <span role="columnheader">Metric</span>
                {[t1, t2].map(name => (
                  <div role="columnheader" key={name}><span aria-hidden="true">{initials(name)}</span><strong>{name}</strong></div>
                ))}
              </div>
              {insightRows.map(row => (
                <div className={`match-v2-table-row${row.emphasis ? ' is-emphasis' : ''}`} role="row" key={row.label}>
                  <span role="rowheader">{row.label}</span>
                  {[t1, t2].map((name, index) => {
                    const value = row.values[index]
                    const tone = row.format === 'signed' || row.format === 'signed-exact'
                      ? pnlCls(value) : row.tone ? 'match-tone-' + row.tone : undefined
                    return <strong role="cell" key={name} className={tone}>{formatInsightValue(row, value)}</strong>
                  })}
                </div>
              ))}
            </div>
          </section>
          {graphData.map((data, index) => (
            <section className="match-column-graph" key={data.name} aria-label={data.name + ' match market graphs'} data-team={index + 1}>
              <TeamCard teamData={data} marketVol={marketVol} matchStart={graphMatchStart} marketHistoryEnd={marketHistoryEnd} />
            </section>
          ))}
        </div>
        {hasDraw && <div className="match-column-draw"><TeamMarketSummary side={marketSelections[2]} marketTotal={marketMoneyTotal} /></div>}
      </section>

      {sessionNames.length > 0 && (
        <section className="match-v2-card match-session-graphs" aria-label="Session Market Graphs">
          <header className="match-depth-toolbar">
            <h2>Session Market Graphs</h2>
            <div className="match-depth-controls">
              <select aria-label="Recorded market" value={sessionGraphData ? marketType : 'match_odds'} onChange={event => setMarketType(event.target.value)}>
                <option value="match_odds">Choose a session</option>
                {sessionNames.map(session => <option key={session} value={'session_' + session}>{session}</option>)}
              </select>
            </div>
          </header>
          {sessionGraphData && (
            <div>
              <h3 className="match-session-title">{selectedSessionName} · €{fmt(sessionGraphData.totalBet || 0)}</h3>
              <TeamCard teamData={sessionGraphData} isSession marketVol={sessionGraphData.totalBet || 0} />
            </div>
          )}
        </section>
      )}

      {counterpartyScenarios.rows.length >= 2 && (
        <section className="match-v2-card match-market-exposure">
          <header className="match-counterparty-head">
            <div>
              <h3>Bookie Exposure odd wise</h3>
              <p>{counterpartyScenarios.mode === 'levels'
                ? 'Calculated per odd from matched Back/Lay bets'
                : 'Rough estimate from total Back/Lay stakes at current odds'}</p>
            </div>
            <span className="match-counterparty-badge">{counterpartyScenarios.mode === 'levels' ? 'By Price Level' : 'Est. @ Current Odds'}</span>
          </header>
          <div className="match-counterparty-table" role="table" aria-label="Bookie Exposure odd wise">
            <div className="match-counterparty-row is-head" role="row">
              <span role="columnheader">Result</span>
              <span role="columnheader">Bookie Exposure</span>
            </div>
            {counterpartyScenarios.rows.map(row => (
              <div className="match-counterparty-row" role="row" key={row.winner}>
                <strong role="cell">{row.winner} wins</strong>
                <strong role="cell" className={pnlCls(row.bookie)}>
                  {fmtRs(row.bookie)}
                  {row.bookie > 0 && <small> (profit)</small>}
                  {row.bookie < 0 && <small> (loss)</small>}
                </strong>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

export default memo(MarketWorkbench)

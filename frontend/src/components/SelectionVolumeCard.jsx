import { useState, useMemo, useId, lazy, Suspense } from 'react'
import { useHistoryViewState } from '../lib/useHistoryView'
import { ChevronLeft, ChevronRight, Eye, EyeOff, Minus, Plus } from 'lucide-react'
import VirtualPriceRows from './VirtualPriceRows'
import LazyLoadBoundary from './LazyLoadBoundary'
import { calcSessionPlAtScore } from '../utils/sessionMetrics'
import { fitHistoryWindow, formatHistoryTime, getHistoryWindow, groupHistoryTrades, historyRanges, moveHistoryWindow } from '../utils/priceVolumeHistory'
const SelectionVolumeChart = lazy(() => import('./SelectionVolumeChart'))
import './SelectionVolumeCard.css'

const money = value => value == null ? '—' : `€${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const signedMoney = value => {
  if (value == null || !Number.isFinite(value)) return '—'
  const sign = value > 0 ? '+' : value < 0 ? '−' : ''
  return `${sign}€${Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
const odds = value => value == null ? '—' : value.toFixed(2)
const compactEuro = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'EUR', notation: 'compact', maximumFractionDigits: 2 })

const historyControls = [
  { action: 'earlier', label: 'Earlier', Icon: ChevronLeft },
  { action: 'zoomOut', label: 'Zoom out', Icon: Minus },
  { action: 'zoomIn', label: 'Zoom in', Icon: Plus },
  { action: 'later', label: 'Later', Icon: ChevronRight },
]

function PriceVolumeHistory({ name, viewKey, timeSeries, matchStart, marketHistoryEnd, metricMode, onMetricChange, isMatch = false, active = true }) {
  const [range, setRange] = useHistoryViewState(`${viewKey}:range`, isMatch ? 'inPlay' : 'all')
  const [customWindow, setCustomWindow] = useHistoryViewState(`${viewKey}:window`, null)
  const [visible, setVisible] = useHistoryViewState(`${viewKey}:visible`, true)
  const points = useMemo(() => groupHistoryTrades(timeSeries), [timeSeries])
  if (!active) return null
  const inPlayWindow = getHistoryWindow(points, 'inPlay', matchStart)
  const activeRange = range === 'inPlay' && !inPlayWindow ? 'all' : range
  const preset = getHistoryWindow(points, activeRange, matchStart, marketHistoryEnd)
  const bounds = isMatch || activeRange === 'inPlay' ? preset : getHistoryWindow(points, 'all')
  const window = customWindow && bounds && activeRange === range ? fitHistoryWindow(customWindow, bounds) : preset
  const selectedPoints = window ? points.filter(point => point.timestamp >= window[0] && point.timestamp <= window[1]) : []
  const last = selectedPoints.at(-1)
  const windowVolume = selectedPoints.reduce((sum, point) => sum + point.volume, 0)
  const isChance = metricMode === 'probability'
  const VisibilityIcon = visible ? Eye : EyeOff

  return (
    <section className="price-volume-history" aria-label={`${name} price and volume over time`}>
      <div className="price-volume-history__range" role="group" aria-label="Time range">
        {historyRanges.map(({ key, label }) => (
          <button key={key} type="button" aria-pressed={activeRange === key}
            disabled={key === 'inPlay' ? !inPlayWindow : !points.length}
            title={key === 'inPlay' ? 'Recorded trades from the scheduled start' : undefined}
            onClick={() => {
              setRange(key)
              setCustomWindow(null)
            }}>
            {label}
          </button>
        ))}
      </div>
      {isMatch && window && (
        <div className="price-volume-history__window">
          <span>{formatHistoryTime(window[0], true)} – {formatHistoryTime(window[1], true)} IST</span>
          <span>Recorded volume <strong title={money(windowVolume)}>{points.length ? compactEuro.format(windowVolume) : '—'}</strong></span>
        </div>
      )}
      <figure className="selection-volume__figure">
        <div className="price-volume-history__plot-head">
          <span className="price-volume-history__price-key">{isChance ? '% Chance' : 'Price'}</span>
          <div className="price-volume-history__navigation" role="group" aria-label="Move and zoom the timeline">
            {historyControls.map(({ action, label, Icon }) => {
              const next = window && moveHistoryWindow(window, bounds, action)
              return <button type="button" key={action} title={label} aria-label={label}
                disabled={!visible || !next || (next[0] === window[0] && next[1] === window[1])}
                onClick={() => setCustomWindow(next)}><Icon size={15} aria-hidden="true" /></button>
            })}
          </div>
          <span className="price-volume-history__volume-key">Volume (€)</span>
        </div>
        <div className="bf-chart-frame price-volume-history__frame">
          {visible && last ? (
            <LazyLoadBoundary><Suspense fallback={<div className="skeleton-block" style={{ height: '100%' }} role="status" aria-label="Loading chart" />}>
              <SelectionVolumeChart view="betfair" timeSeries={selectedPoints} metricMode={metricMode} timeDomain={window} matchStart={matchStart} bucketed={isMatch} />
            </Suspense></LazyLoadBoundary>
          ) : (
            <p className="price-volume-history__empty" role="status">
              {visible ? 'No timed trades in this window.' : `${name} is hidden on the chart.`}
            </p>
          )}
        </div>
        <figcaption className="visually-hidden">Recorded matched price and volume by time for {name}. Times shown in IST.</figcaption>
      </figure>
      <div className="bf-pill-switch bf-pill-switch--sub price-volume-history__metric" role="group" aria-label={`${name} price scale`}>
        <button type="button" aria-pressed={!isChance} onClick={() => onMetricChange('odds')}>Price</button>
        <button type="button" aria-pressed={isChance} onClick={() => onMetricChange('probability')}>% Chance</button>
      </div>
      {!isMatch && (
        <div className="price-volume-history__summary">
          <div className="price-volume-history__name"><strong>{name}</strong></div>
          <dl>
            <div><dt>{isChance ? 'Last chance' : 'Last price'}</dt><dd>{isChance && last ? `${last.probability.toFixed(1)}%` : odds(last?.price)}</dd></div>
            <div><dt>Window volume</dt><dd>{money(last && windowVolume)}</dd></div>
          </dl>
          <button type="button" aria-label={`Show ${name} on chart`} aria-pressed={visible}
            title={visible ? 'Hide selection' : 'Show selection'} onClick={() => setVisible(!visible)}>
            <VisibilityIcon size={16} aria-hidden="true" />
          </button>
        </div>
      )}
    </section>
  )
}

export default function SelectionVolumeCard({ teamData, isToss = false, isSession = false, marketVol = null, matchStart = null, marketHistoryEnd }) {
  const tabId = useId()
  const [scrollTop, setScrollTop] = useState(0)
  const chartView = isToss ? 'volume' : 'betfair'
  const market = isSession ? 'session' : isToss ? 'toss' : 'match'
  const viewKey = `${market}:selection:${teamData?.name ?? ''}`
  const [view, setView] = useHistoryViewState(`${viewKey}:tab`, isSession ? 'ladder' : chartView)
  const [metricMode, setMetricMode] = useHistoryViewState(`${viewKey}:metric`, 'odds')
  if (!teamData) return null
  const d = teamData
  const priceBook = isSession || isToss ? d.orderBook : d.liquidityBook
  const priceBookAvailable = isSession || isToss ? d.available : d.liquidityAvailable
  const sessionLines = isSession && Array.isArray(d.orderBook)
    ? d.orderBook.map(line => ({ price: line.price, no: line.back, yes: line.lay }))
    : []
  const sessionPl = row => {
    const nextRun = Math.floor(Number(row?.price)) + 1
    if (!Number.isSafeInteger(nextRun) || nextRun < 0) return null
    return calcSessionPlAtScore(sessionLines, nextRun)
  }
  const peakRow = d.orderBook.reduce((best, row) => (!best || row.traded > best.traded ? row : best), null)

  if (!isSession) {
    const viewButtons = [
      ...(isToss ? [['volume', 'Odds & Volume']] : []),
      ['betfair', 'Price & Volume'],
      ['ladder', 'Price Ladder', 'bf-tab-ladder'],
    ]

    const renderLadder = () => !priceBook.length ? (
      <p className="selection-volume__empty">
        {priceBookAvailable
          ? 'No To Back / To Lay liquidity at the moment.'
          : 'Current To Back / To Lay values are unavailable from the market feed.'}
      </p>
    ) : (
      <div className="bf-ladder-scroll" data-history-scroll={viewKey} onScroll={event => setScrollTop(event.currentTarget.scrollTop)} tabIndex={0} role="region" aria-label={`${d.name} price, exchange available and traded`}>
        <table className="bf-ladder-table">
          <thead>
            <tr>
              <th scope="col">Price</th>
              <th scope="col">{isToss ? 'Back Matched' : 'To Back'}</th>
              <th scope="col">{isToss ? 'Lay Matched' : 'To Lay'}</th>
              <th scope="col">Traded</th>
            </tr>
          </thead>
          <VirtualPriceRows rows={priceBook} scrollTop={scrollTop} columns={4} rowHeight={28} viewport={390}>{row => {
            const hasBack = row.back > 0
            const hasLay = row.lay > 0
            const priceCls = hasBack && !hasLay ? 'bf-cell-back' : hasLay && !hasBack ? 'bf-cell-lay' : ''
            return (
              <tr key={row.price}>
                <th scope="row" className={priceCls}>{odds(row.price)}</th>
                <td className={hasBack ? 'bf-cell-back' : ''}>{hasBack ? money(row.back) : ''}</td>
                <td className={hasLay ? 'bf-cell-lay' : ''}>{hasLay ? money(row.lay) : ''}</td>
                <td className="bf-cell-traded">{money(row.traded)}</td>
              </tr>
            )
          }}</VirtualPriceRows>
        </table>
      </div>
    )

    const matchedStats = (
      <>
        <div className="bf-matched-strip">
          <span>Matched</span>
          <span>Low: <strong>{odds(d.low)}</strong>&nbsp; High: <strong>{odds(d.high)}</strong></span>
        </div>

        <dl className="bf-kv-list">
          {marketVol != null && marketVol > 0 && (
            <div><dt>On this market:</dt><dd>{money(marketVol)}</dd></div>
          )}
          <div><dt>On this selection:</dt><dd>{money(d.totalBet)}</dd></div>
          <div><dt>Last price matched:</dt><dd>{odds(d.lastPrice)}</dd></div>
          <div>
            <dt>Back / Lay matched:</dt>
            <dd><span className="bf-txt-back">{money(d.totalBack)}</span> / <span className="bf-txt-lay">{money(d.totalLay)}</span></dd>
          </div>
        </dl>
      </>
    )

    if (!isToss) {
      const tabs = [['betfair', 'Graph'], ['ladder', 'Price Ladder']]
      return (
        <section className="match-history-panel">
          <header className="bf-sel-bar"><h3>{d.name}</h3>
            {peakRow && <span className="bf-peak-tag">Peak {odds(peakRow.price)} · {money(peakRow.traded)}</span>}
          </header>
          {matchedStats}
          <div className="match-history-tabs" role="tablist" aria-label={d.name + ' market view'}>
            {tabs.map(([key, label]) => (
              <button key={key} type="button" role="tab" id={tabId + '-tab-' + key}
                aria-selected={view === key} aria-controls={tabId + '-panel-' + key}
                tabIndex={view === key ? 0 : -1} onClick={() => setView(key)}
                onKeyDown={event => {
                  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
                  event.preventDefault()
                  const buttons = event.currentTarget.parentElement.children
                  const first = event.key === 'Home' || (event.key !== 'End' && key === 'ladder')
                  const target = buttons[first ? 0 : 1]
                  target.focus()
                  target.click()
                }}>{label}</button>
            ))}
          </div>
          <div role="tabpanel" id={tabId + '-panel-betfair'} aria-labelledby={tabId + '-tab-betfair'} hidden={view !== 'betfair'}>
            <PriceVolumeHistory name={d.name} viewKey={viewKey} isMatch active={view === 'betfair'} timeSeries={d.timeSeries} matchStart={matchStart} marketHistoryEnd={marketHistoryEnd} metricMode={metricMode} onMetricChange={setMetricMode} />
          </div>
          <div role="tabpanel" id={tabId + '-panel-ladder'} aria-labelledby={tabId + '-tab-ladder'} hidden={view !== 'ladder'}>
            <h4>Price, Exchange Available and Traded</h4>
            {renderLadder()}
            {d.invalid > 0 && <p className="selection-volume__warning">{d.invalid} invalid trade rows excluded.</p>}
            {d.missingTimes > 0 && <p className="selection-volume__warning">{d.missingTimes} rows without timestamps excluded from the timeline.</p>}
          </div>
        </section>
      )
    }

    return (
      <section className="selection-volume selection-volume--bf-split" aria-label={`${d.name} market graph`}>

        {/* ── Header: name + peak + view controls ── */}
        <div className="bf-card-head">
          <div className="bf-sel-bar">
            <h3>{d.name}</h3>
            {peakRow && (
              <span className="bf-peak-tag" title="Highest traded volume odd">
                Peak {odds(peakRow.price)} · {money(peakRow.traded)}
              </span>
            )}
          </div>
          <div className="bf-header-controls">
            <div className="bf-pill-switch" role="group" aria-label={`${d.name} graph view`}>
              {viewButtons.map(([key, label, extraCls]) => (
                <button
                  key={key}
                  type="button"
                  className={extraCls || ''}
                  aria-pressed={view === key}
                  onClick={() => setView(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* ── Left column: stats + chart ── */}
        <div className={`bf-split-left${view === 'ladder' ? ' is-hidden-mobile' : ''}`}>
          {matchedStats}

          {view === 'betfair' ? (
            <PriceVolumeHistory name={d.name} viewKey={viewKey} timeSeries={d.timeSeries} matchStart={matchStart} metricMode={metricMode} onMetricChange={setMetricMode} />
          ) : view === 'volume' && (!priceBook.length ? (
            <p className="selection-volume__empty">
              {priceBookAvailable
                ? 'No To Back / To Lay liquidity at the moment.'
                : 'Current To Back / To Lay values are unavailable from the market feed.'}
            </p>
          ) : (
            <figure className="selection-volume__figure">
              <div className="bf-chart-frame">
                <LazyLoadBoundary><Suspense fallback={<div className="skeleton-block" style={{ height: '100%' }} role="status" aria-label="Loading chart" />}>
                  <SelectionVolumeChart
                    view={view}
                    priceBook={priceBook}
                    timeSeries={d.timeSeries}
                    isToss={isToss}
                  />
                </Suspense></LazyLoadBoundary>
              </div>
              <figcaption className="visually-hidden">
                Market graph for {d.name}. Last price matched {odds(d.lastPrice)}, range {odds(d.low)} to {odds(d.high)}, total matched {money(d.totalBet)}.
              </figcaption>
            </figure>
          ))}

          {d.invalid > 0 && <p className="selection-volume__warning">Partial totals: {d.invalid} invalid trade rows excluded.</p>}
          {d.missingTimes > 0 && <p className="selection-volume__warning">{d.missingTimes} rows have no valid time; excluded from history and timed filters.</p>}
        </div>

        {/* ── Right column: price ladder ── */}
        <div className={`bf-split-right${view === 'ladder' ? ' is-active-mobile' : ''}`}>
          <div className="bf-right-head">
            <span>Price, Exchange Available and Traded</span>
            <button type="button" className="bf-mobile-back" onClick={() => setView(chartView)}>
              ← Back
            </button>
          </div>
          {renderLadder()}
        </div>

        {view !== 'betfair' && <p className="bf-footnote">Blue highlights Back matched/available. Pink highlights Lay matched/available. · All recorded trades.</p>}
      </section>
    )
  }

  return <section className="selection-volume" aria-label={`${d.name} recorded volume`}>
    <header className="selection-volume__header">
      <h3>{d.name}</h3><span className="selection-volume__trend">{d.trend}</span>
    </header>
    <dl className="selection-volume__summary">
      <div><dt>Range:</dt><dd>Low: {odds(d.low)} <span>High: {odds(d.high)}</span></dd></div>
      <div><dt>On this selection:</dt><dd>{money(d.totalBet)}</dd></div>
      <div><dt>Last price matched:</dt><dd>{odds(d.lastPrice)}</dd></div>
      <div className="selection-volume__back"><dt>Total Back:</dt><dd>{money(d.totalBack)}</dd></div>
      <div className="selection-volume__lay"><dt>Total Lay:</dt><dd>{money(d.totalLay)}</dd></div>
    </dl>
    <p className="selection-volume__note">Recorded stake volume · All available trades.</p>
    {d.invalid > 0 && <p className="selection-volume__warning">Partial totals: {d.invalid} invalid trade rows excluded.</p>}
    {d.missingTimes > 0 && <p className="selection-volume__warning">{d.missingTimes} rows have no valid time; excluded from history and timed filters.</p>}
    <div className="selection-volume__toolbar">
      <span>{priceBook.length} price levels</span>
      <div className="selection-volume__switch" aria-label={`${d.name} chart view`}>
        {[['ladder', 'Price ladder'], ['volume', 'Chart'], ['time', 'History']].map(([key, label]) => <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)}>{label}</button>)}
      </div>
    </div>
    {view !== 'time' && !priceBook.length ? <p className="selection-volume__empty">No To Back / To Lay liquidity at the moment.</p> : view === 'time' && !d.timeSeries.length ? <p className="selection-volume__empty">No recorded price history in this period.</p> : view === 'ladder' ?
      <div className="selection-volume__scroll" onScroll={event => setScrollTop(event.currentTarget.scrollTop)} tabIndex={0} role="region" aria-label={`${d.name} price ladder`}>
        <table className="selection-volume__table">
          <thead><tr><th scope="col">Run line</th><th scope="col">To Back</th><th scope="col">To Lay</th><th scope="col">Traded</th><th scope="col">P/L @ next run</th></tr></thead>
          <VirtualPriceRows rows={priceBook} scrollTop={scrollTop} columns={5} rowHeight={28} viewport={320}>{row => {
            const nextRunPl = sessionPl(row)
            const plCls = nextRunPl > 0 ? 'selection-volume__pl-profit' : nextRunPl < 0 ? 'selection-volume__pl-loss' : ''
            return <tr key={row.price}>
              <th scope="row" className={row.back > 0 && row.lay === 0 ? 'selection-volume__back-cell' : row.lay > 0 && row.back === 0 ? 'selection-volume__lay-cell' : ''}>{odds(row.price)}</th>
              <td className={row.back > 0 ? 'selection-volume__back-cell' : ''}>{row.back > 0 ? money(row.back) : '—'}</td>
              <td className={row.lay > 0 ? 'selection-volume__lay-cell' : ''}>{row.lay > 0 ? money(row.lay) : '—'}</td>
              <td>{money(row.traded)}</td><td className={plCls}>{signedMoney(nextRunPl)}</td>
            </tr>
          }}</VirtualPriceRows>
        </table>
      </div> : <div className="selection-volume__chart">
        <LazyLoadBoundary><Suspense fallback={<div className="skeleton-block" style={{ height: '100%' }} role="status" aria-label="Loading chart" />}>
          <SelectionVolumeChart view={view} priceBook={priceBook} timeSeries={d.timeSeries} />
        </Suspense></LazyLoadBoundary>
      </div>}
  </section>
}

import { useEffect, useMemo, useState } from 'react'
import { Activity, BarChart3, ListFilter, RefreshCw } from 'lucide-react'
import { getPolymarketActivity } from '../api'
import { useMarketBranding } from '../lib/marketBranding'
import { amount, cents, money, percent, price, stamp, summariseTrades, title } from '../utils/polymarketDisplay'

function Switch({ label, items, value, onChange }) {
  return <div className="poly-switch" role="group" aria-label={label}>
    {items.map((text, i) => <button type="button" key={i} aria-pressed={value === i} onClick={() => onChange(i)}>{text}</button>)}
  </div>
}

function TradeTable({ row }) {
  const max = Math.max(1, ...row.levels.map(level => level.total))
  if (!row.levels.length) return <p className="poly-empty">No trades for this outcome in the loaded period.</p>
  return <div className="poly-table-wrap"><table aria-label="Trades by price">
    <thead><tr><th>Odds</th><th>Price</th><th className="poly-buy">BUY</th><th className="poly-sell">SELL</th><th>Total shares</th><th>Value</th><th>Trades</th></tr></thead>
    <tbody>{row.levels.map(level => (
      <tr key={level.price}>
        <th>{price(1 / level.price)}</th><td>{cents(level.price)}</td>
        <td className="poly-buy"><i style={{ width: level.buy * 100 / max + '%' }} />{amount(level.buy)}</td>
        <td className="poly-sell"><i style={{ width: level.sell * 100 / max + '%' }} />{amount(level.sell)}</td>
        <td><b>{amount(level.total)}</b></td><td>{money(level.usd)}</td><td>{level.count}</td>
      </tr>
    ))}</tbody>
    <tfoot><tr><th>Total</th><td></td><td className="poly-buy">{amount(row.buy)}</td><td className="poly-sell">{amount(row.sell)}</td>
      <td>{amount(row.total)}</td><td>{money(row.usd)}</td><td>{amount(row.trades.length)}</td></tr></tfoot>
  </table></div>
}

function OrderBook({ book }) {
  if (!book) return <p className="poly-empty">Order book unavailable for this outcome.</p>
  const bids = [...book.bids].sort((a, b) => b.price - a.price)
  const asks = [...book.asks].sort((a, b) => a.price - b.price)
  const max = Math.max(1, ...bids.concat(asks).map(level => level.size))
  if (!bids.length && !asks.length) return <p className="poly-empty">No pending orders on either side.</p>
  return <div className="poly-table-wrap"><table aria-label="Available bids and asks">
    <thead><tr><th>Odds</th><th>Bid</th><th className="poly-buy">Bid shares</th><th className="poly-sell">Ask shares</th><th>Ask</th><th>Odds</th></tr></thead>
    <tbody>{Array.from({ length: Math.max(bids.length, asks.length) }, (_, i) => {
      const bid = bids[i], ask = asks[i]
      return <tr key={i}>
        <th>{bid ? price(1 / bid.price) : '—'}</th><td>{cents(bid?.price)}</td>
        <td className="poly-buy"><i style={{ width: (bid?.size || 0) * 100 / max + '%' }} />{amount(bid?.size)}</td>
        <td className="poly-sell"><i style={{ width: (ask?.size || 0) * 100 / max + '%' }} />{amount(ask?.size)}</td>
        <td>{cents(ask?.price)}</td><th>{ask ? price(1 / ask.price) : '—'}</th>
      </tr>
    })}</tbody>
  </table></div>
}

function TradeHistory({ row }) {
  const [limit, setLimit] = useState(50)
  return <div className="poly-table-wrap"><table aria-label="Trade history">
    <thead><tr><th>Time (IST)</th><th>Side</th><th>Odds</th><th>Price</th><th>Shares</th><th>Value</th></tr></thead>
    <tbody>{row.trades.slice(0, limit).map((trade, index) => <tr key={index}>
      <td>{stamp(trade.at).replace(' IST', '')}</td><td className={'poly-' + trade.side.toLowerCase()}>{trade.side}</td>
      <td>{price(1 / trade.price)}</td><td>{cents(trade.price)}</td><td>{amount(trade.size)}</td><td>{money(trade.size * trade.price)}</td>
    </tr>)}</tbody>
  </table>
    {!row.trades.length && <p className="poly-empty">No trades in this period.</p>}
    {limit < row.trades.length && <button type="button" className="poly-action" onClick={() => setLimit(n => n + 100)}>Show more trades</button>}
  </div>
}

function Charts({ rows }) {
  const [metric, setMetric] = useState(0)
  const fmt = metric ? amount : price
  return <section className="match-v2-card">
    <div className="poly-history-head">
      <h3 className="poly-heading"><BarChart3 size={17} />Market graphs</h3>
      <Switch label="Chart metric" items={['Odds', 'Cumulative shares']} value={metric} onChange={setMetric} />
    </div>
    <div className="poly-graphs">
      {rows.map(row => {
        let sum = 0, lo = Infinity, hi = -Infinity
        const points = [...row.trades].reverse().map(t => {
          sum += t.size
          const value = metric ? sum : 1 / t.price
          lo = Math.min(lo, value)
          hi = Math.max(hi, value)
          return { at: t.at, value }
        })
        const from = points[0]?.at, to = points.at(-1)?.at
        const range = to - from
        return <div key={row.name}>
          <strong>{row.name}</strong><b>{fmt(points.at(-1)?.value)}</b>
          {points.length >= 2 ? <>
            <svg viewBox="0 0 300 58" preserveAspectRatio="none" role="img" aria-label={row.name + ' from ' + fmt(points[0].value) + ' to ' + fmt(points.at(-1).value)}>
              <polyline fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke"
                points={points.map((p, i) => (range ? (p.at - from) / range : i / (points.length - 1)) * 300 + ',' + (hi === lo ? 29 : 54 - (p.value - lo) * 50 / (hi - lo))).join(' ')} />
            </svg>
            <small>{stamp(from)} – {stamp(to)}</small>
          </> : <small>Need two trades for a chart</small>}
        </div>
      })}
    </div>
  </section>
}

function Signals({ market, contract, rows }) {
  const { message } = useMarketBranding()
  const { analysis, binary } = market || {}
  const fav = analysis?.pick
  const side = binary ? rows[0] : rows.find(r => r.name === fav)
  const leader = [...rows].sort((a, b) => b.total - a.total)[0]
  const unique = rows.filter(r => r.total === leader.total).length === 1
  const heading = !fav || binary || !unique ? 'Trading activity' : leader.name === fav ? 'Price and volume agree' : 'Price and volume differ'
  return <section className="match-v2-card poly-signals">
    <h3 className="poly-heading"><Activity size={17} />Market signals</h3>
    <div className="poly-signal-body">
      <div>
        <h3>{heading}</h3>
        <p>{fav ? <><b>{fav}</b> leads at {percent(analysis.probability)} implied. </> : message(analysis?.reason)}
          {unique && <> <b>{leader.name}</b> accounts for {percent(leader.share)} of shares traded in the loaded period. </>}
          {side?.buyShare != null && <> {percent(side.buyShare)} of {binary ? contract.contract + ' Yes' : side.name} shares traded were buyer-initiated.</>}
        </p>
      </div>
      <div className="poly-comparison">{rows.map(row => <div key={row.name}>
        <strong>{row.name}</strong>
        {[['Volume', row.share], ['Buy mix', row.buyShare]].map(([label, value]) => <div className="poly-meter" key={label}>
          {label}<span><i style={{ width: (value ?? 0) + '%' }} /></span><b>{percent(value)}</b>
        </div>)}
      </div>)}</div>
    </div>
    <details><summary>How to read these signals</summary>
      <p>{market && 'The market favourite uses current prices. The separate pre-match prediction uses earlier trades. '}
        {contract.kind === 'toss' && 'A fair coin toss is random. '}
        Volume compares shares across outcomes. Buy mix measures trades initiated by buyers, weighted by shares. Both use the selected contract and loaded period. These figures do not measure bookmaker exposure.</p>
    </details>
  </section>
}

export function ActivityPanel({ data, market, contract, start, loading, more, resume, pinned, before }) {
  const [selected, setSelected] = useState(0)
  const [tab, setTab] = useState(0)
  const [period, setPeriod] = useState(0)
  const completePre = period === 1 && Boolean(before)
  const trades = completePre ? before : data.trades
  const rows = useMemo(() => summariseTrades(contract.runners, trades, start, ['all', 'pre', 'after'][period]),
    [contract.runners, trades, start, period])
  const row = rows[selected] || rows[0]
  const book = data.books[selected]
  const hasBook = contract.status === 'Open'
  const labels = hasBook ? ['Traded', 'Order book', 'History'] : ['Traded', 'History']
  const depth = labels[tab] === 'Order book'
  const hasTrades = rows.some(r => r.total > 0)
  return <>
    <section className="match-v2-card poly-trading">
      <div className="poly-history-head">
        <h3 className="poly-heading"><ListFilter size={17} />Odds-wise trades</h3>
        <Switch label="Trade view" items={labels} value={tab} onChange={setTab} />
      </div>
      <div className="poly-controls">
        <Switch label="Outcome" items={rows.map(r => r.name)} value={selected} onChange={setSelected} />
        {!depth && Number.isFinite(Date.parse(start)) && <Switch label="Trade period" items={['All', 'Pre-match', 'After start']} value={period} onChange={setPeriod} />}
      </div>
      {depth ? <>
        <p className="poly-note">Pending orders in shares · Best prices first · {stamp(book?.at || data.checkedAt)}</p>
        <OrderBook book={book} />
      </> : data.tradeError ? <p className="poly-notice">{data.tradeError}</p> : <>
        <div className="poly-amounts">
          <div><small>BUY shares</small><strong className="poly-buy">{amount(row.buy)}</strong></div>
          <div><small>SELL shares</small><strong className="poly-sell">{amount(row.sell)}</strong></div>
          <div><small>Total shares</small><strong>{amount(row.total)}</strong></div>
          <div><small>Traded value</small><strong>{money(row.usd)}</strong></div>
        </div>
        <p className="poly-note">BUY and SELL show who initiated each trade. Prices are in cents. Odds are decimal.</p>
        {hasTrades && <div className="poly-load">
          <div className="total-bet-load-track">
            {rows.map((r, i) => <span key={r.name} className={'poly-team-' + i} style={{ width: r.share + '%' }} />)}
          </div>
          <div className="total-bet-load-labels">
            {rows.map(r => <span key={r.name}>{r.name} · {percent(r.share)}</span>)}
          </div>
        </div>}
        <div className="poly-pages">
          <b>{completePre ? 'Full pre-match history · ' : data.cursor || data.incomplete ? 'Partial history · ' : ''}{amount(trades.length)} trades loaded · All outcomes · {stamp(data.checkedAt, true)}</b>
          {data.cursor && !completePre && <button type="button" className="poly-action" disabled={loading} onClick={more}>{loading ? 'Loading…' : 'Load older trades'}</button>}
          {pinned && <button type="button" className="poly-action" onClick={resume}><RefreshCw size={13} /> Latest trades</button>}
        </div>
        {labels[tab] === 'History' ? <TradeHistory key={selected + '-' + period} row={row} /> : <TradeTable row={row} />}
      </>}
    </section>
    {hasTrades && <Charts rows={rows} />}
    <Signals market={market} contract={contract} rows={rows} />
  </>
}

export default function PolymarketActivity({ sport, summary, contract, market, before }) {
  const { message } = useMarketBranding()
  const [data, setData] = useState(null)
  const [cursor, setCursor] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  // A cursor belongs to one consistent snapshot. Keep it pinned while the
  // user reads older pages so a board refresh cannot duplicate or skip trades.
  const snapshot = cursor ? null : contract
  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    getPolymarketActivity(sport, summary.id, contract.id, cursor || undefined).then(page => {
      if (!active) return
      setData(prev => cursor && prev ? {
        ...prev, trades: prev.trades.concat(page.trades), cursor: page.cursor,
        incomplete: prev.incomplete || page.incomplete,
      } : page)
    }).catch(e => {
      if (active) setError(e.detail || 'Could not load trades.')
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [sport, summary.id, contract.id, snapshot, cursor, attempt])
  return <>
    {error && <div role="alert" className="poly-notice">{message(error)}<button type="button" onClick={() => setAttempt(n => n + 1)}>Retry</button></div>}
    {!data && !error && <p className="poly-empty" role="status">Loading {title(contract.kind)} trades…</p>}
    {data && <ActivityPanel data={data} contract={contract} market={market} before={before} start={summary.start} loading={loading}
      more={() => setCursor(data.cursor)} resume={() => setCursor('')} pinned={Boolean(cursor)} />}
  </>
}

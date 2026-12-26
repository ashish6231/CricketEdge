import MemberName from '../../components/MemberName'
import { useEffect, useState } from 'react'
import { ArrowUpRight, CalendarDays, Wallet, Download, IndianRupee, LoaderCircle, RefreshCw, Repeat2, ShoppingBag, UserRoundPlus, Users } from 'lucide-react'
import { adminDashboard, adminGetScraperStatus } from '../../api'

const money = n => '₹' + n.toLocaleString('en-IN', { maximumFractionDigits: 2 })
const label = (month, long = false) => month === 'all' ? 'All time' :
  new Date(month + '-01T00:00:00Z').toLocaleDateString('en-IN', { month: long ? 'long' : 'short', year: 'numeric', timeZone: 'UTC' })
const date = d => new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })

function download(sales) {
  const rows = [
    ['Month IST', 'Paid subscriptions', 'First purchases', 'Repeat purchases', 'Lite sales', 'Pro sales', 'Zero-value plans', 'Trials', 'Lite INR', 'Pro INR', 'Gross INR'],
    ...[...sales.months, sales.total].map(m => [m.month, m.purchases, m.newBuyers, m.repeat, m.plans.lite.purchases, m.plans.pro.purchases, m.grants, m.trials, m.plans.lite.revenue, m.plans.pro.revenue, m.revenue]),
  ]
  const url = URL.createObjectURL(new Blob(['\uFEFF', rows.map(r => r.join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'cricedge-subscriptions-through-' + sales.months.at(-1).month + '.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function Metric({ icon: Icon, title, value, note, tone }) {
  return <div className={'ce-panel ce-metric ' + tone}>
    <div className="ce-row"><span>{title}</span><Icon size={17} /></div>
    <strong>{value}</strong>
    <small>{note}</small>
  </div>
}

function Sales({ sales, canExport, openPayments }) {
  const [selected, select] = useState('')
  const [chart, setChart] = useState('revenue')
  const { months, total } = sales
  const current = months.at(-1)
  const period = selected === 'all' ? total : months.find(m => m.month === selected) || current
  const finance = canExport && total.revenue != null
  const metric = finance ? chart : 'purchases'
  const show = v => metric === 'revenue' ? money(v) : v
  const end = period === total ? months.length : Math.min(months.length, Math.max(6, months.indexOf(period) + 1))
  const bars = months.slice(Math.max(0, end - 6), end)
  const max = Math.max(1, ...bars.map(m => m[metric]))
  const plans = Object.entries(period.plans)
  const summary = [...months].reverse().concat(total)
  return <>
    <div className="ce-grid">
      <Metric icon={ShoppingBag} tone="blue" title="Paid plans this month" value={current.purchases}
        note={current.newBuyers + ' first-time · ' + current.repeat + ' repeat'} />
      {finance ? <Metric icon={IndianRupee} tone="green" title="Revenue this month" value={money(current.revenue)}
        note={label(current.month, true) + ' to date'} /> :
        <Metric icon={UserRoundPlus} tone="green" title="New buyers" value={current.newBuyers} note={label(current.month, true)} />}
      <Metric icon={Users} tone="purple" title="All-time paid plans" value={total.purchases}
        note={'All time · ' + total.newBuyers + ' unique buyers'} />
      {finance ? <Metric icon={Wallet} tone="amber" title="All-time revenue" value={money(total.revenue)}
        note={total.purchases ? money(total.revenue / total.purchases) + ' avg. purchase' : 'No payments yet'} /> :
        <Metric icon={Repeat2} tone="amber" title="Repeat purchases" value={total.repeat} note="All time" />}
    </div>
    <div className="ce-row ce-toolbar">
      <h2>Subscription report</h2>
      <div className="ce-tools">
        <label className="ce-control"><CalendarDays size={15} />
          <select value={period.month} onChange={e => select(e.target.value)} aria-label="Report period">
            <option value="all">All time</option>
            {[...months].reverse().map(m => <option key={m.month} value={m.month}>{label(m.month, true)}</option>)}
          </select>
        </label>
        {finance && <button className="ce-control" onClick={() => download(sales)}><Download size={15} />Export CSV</button>}
      </div>
    </div>
    <div className="ce-split">
      <section className="ce-panel">
        <div className="ce-row"><h3>Monthly trend</h3>
          {finance && <div className="ce-toggle">{['revenue', 'purchases'].map(k =>
            <button key={k} aria-pressed={chart === k} onClick={() => setChart(k)}>{k === 'revenue' ? 'Revenue' : 'Sales'}</button>
          )}</div>}
        </div>
        <div className="ce-bars">
          {bars.map(m => <button key={m.month} aria-pressed={m === period} onClick={() => select(m.month)}
            aria-label={label(m.month) + ' ' + show(m[metric])} title={label(m.month) + ' · ' + show(m[metric])}>
            <span className="ce-bar" style={{ height: Math.max(2, m[metric] / max * 115) }}>
              <b>{show(m[metric])}</b>
            </span>
            <span>{label(m.month).split(' ')[0]}<br />{m.month.slice(0,4)}</span>
          </button>)}
        </div>
        <small>Choose a month to see its plan breakdown. Current month is partial.</small>
      </section>
      <section className="ce-panel ce-plan" aria-live="polite">
        <div className="ce-row"><h3>Plan breakdown</h3><small>{label(period.month)}</small></div>
        <strong>{finance ? money(period.revenue) : period.purchases}</strong>
        <small>{period.purchases} paid · {period.newBuyers} first-time · {period.repeat} repeat</small>
        <div className="ce-track">{plans.map(([name, p]) => <span key={name} className={name} style={{ width: (period.purchases ? 100 * p.purchases / period.purchases : 0) + '%' }} />)}</div>
        {plans.map(([name, p]) => <div className="ce-row ce-legend" key={name}>
          <span><i className={name} />{name} · {p.purchases} paid</span><b>{finance ? money(p.revenue) : (period.purchases ? Math.round(100 * p.purchases / period.purchases) : 0) + '%'}</b>
        </div>)}
        <small>{period.grants} zero-value plans · {period.trials} trials</small>
      </section>
    </div>
    <section className="ce-panel ce-history">
      <div className="ce-row">
        <h3>Monthly summary</h3>
        {openPayments && <button className="ce-control" onClick={() => openPayments('sub_logs', period.month)}>
          View payments · {label(period.month)} <ArrowUpRight size={14} />
        </button>}
      </div>
      <div className="ce-scroll" role="region" aria-label="Monthly subscription figures" tabIndex={0}>
        <table><thead><tr>{['Month', 'Paid', 'First-time', 'Repeat', 'Lite', 'Pro', '₹0 plans', 'Trials', ...(finance ? ['Revenue'] : [])].map(h => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>{summary.map(m => <tr key={m.month} className={m === period ? 'chosen' : ''}>
            <th><button onClick={() => select(m.month)}>{label(m.month)}</button></th>
            <td>{m.purchases}</td><td>{m.newBuyers}</td><td>{m.repeat}</td><td>{m.plans.lite.purchases}</td><td>{m.plans.pro.purchases}</td><td>{m.grants}</td><td>{m.trials}</td>
            {finance && <td><b>{money(m.revenue)}</b></td>}
          </tr>)}</tbody>
        </table>
      </div>
      <small>Completed Lite and Pro payments above ₹0, by payment date in IST. Missing dates use record creation time. Repeat includes any later purchase by the same buyer. {finance && 'Gross receipts include expired plans and exclude pending or rejected payments.'} {sales.otherCurrency > 0 && sales.otherCurrency + ' non-INR records excluded.'}</small>
    </section>
  </>
}

export default function AdminDashboard({ openDataFeed, isSuperAdmin, setTab, access }) {
  const [data, setData] = useState(null)
  const [scraper, setScraper] = useState(null)
  const [refresh, setRefresh] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  useEffect(() => {
    let live = true
    setBusy(true)
    setError('')
    adminDashboard().then(({ data: next }) => {
      if (!next?.stats || !next.sales?.total?.plans || !Array.isArray(next.sales.months) ||
          !next.sales.months.length || next.sales.months.some(month => !month?.plans) ||
          (access.rights.includes('users') && !Array.isArray(next.recent?.users))) {
        throw new Error('Incomplete dashboard')
      }
      if (live) setData(next)
    })
      .catch(e => {
        if (!live) return
        if (e.status === 401 || e.status === 403) setData(null)
        setError(e.detail || 'Could not load dashboard')
      })
      .finally(() => { if (live) setBusy(false) })
    if (isSuperAdmin) adminGetScraperStatus().then(res => { if (live) setScraper(res.data) }).catch(() => { if (live) setScraper(null) })
    return () => { live = false }
  }, [isSuperAdmin, refresh, access.rights])
  if (error && !data) return <div className="ce-panel" role="alert">{error} <button className="admin-btn-secondary" onClick={() => setRefresh(n => n+1)}>Retry</button></div>
  if (!data) return <div className="flex justify-center py-16"><LoaderCircle className="animate-spin text-primary" aria-label="Loading dashboard" /></div>
  const { stats, recent, sales } = data
  return <div className="ce-dashboard">
    {error && <p role="status">Showing the previous report. Refresh to try again.</p>}
    <div className="ce-row">
      <h2>Business overview</h2>
      <div className="ce-tools">
        <small>{date(sales.asOf)} IST</small>
        <button className="ce-control" aria-label="Refresh dashboard" disabled={busy} onClick={() => setRefresh(n => n+1)}><RefreshCw className={busy ? 'animate-spin' : ''} size={14} /></button>
        {isSuperAdmin && <button className="ce-control" onClick={() => setTab('payments')}>{data.pendingPayments} pending UPI <ArrowUpRight size={14} /></button>}
      </div>
    </div>
    <Sales sales={sales} canExport={access.rights.includes('reports')} openPayments={access.rights.includes('history') ? setTab : null} />
    <h2 className="ce-toolbar">Accounts &amp; access</h2>
    <section className="ce-panel">
      <div className="ce-counts">
        {[
          ['Total users', stats.totalUsers, 'users'], ['Active Lite / Pro', stats.proSubscribers, 'pro_users'],
          ['Expiring in 7 days', data.expiringSoon], ['Expired plans', stats.lapsedProUsers, 'lapsed_users'],
          ['Active trials', stats.trialUsers], ['Free plan', stats.freeUsers], ['Active accounts', stats.activeUsers], ['Banned', stats.bannedUsers],
        ].map(([title, count, tab]) => {
          const link = tab && access.rights.includes(tab === 'lapsed_users' ? 'history' : 'users')
          return <div key={title}>{link ? <button onClick={() => setTab(tab)}>{title}<ArrowUpRight size={13} /></button> : <small>{title}</small>}<b>{count}</b></div>
        })}
      </div>
      <small>{stats.totalUsers ? (100 * stats.proSubscribers / stats.totalUsers).toFixed(1) : 0}% of accounts have an active Lite or Pro plan, including complimentary access.</small>
    </section>
    {access.rights.includes('users') && <section className="ce-panel">
      <div className="ce-row"><h3>Recent signups</h3><button className="ce-control" onClick={() => setTab('users')}>View users <ArrowUpRight size={14} /></button></div>
      {recent.users.map(u => <div className="ce-row ce-signup" key={u.id}><div><b><MemberName user={u} /></b><small>{u.email}</small></div><small>{date(u.createdAt)} IST</small></div>)}
      {!recent.users.length && <small>No signups yet.</small>}
    </section>}
    {isSuperAdmin ? <button className="ce-control" onClick={openDataFeed}>
      Data feed · {scraper?.isConnected ? 'Connected' : scraper?.sessionState || 'Unavailable'} {scraper?.hoursLeft != null && scraper.hoursLeft !== 'Unknown' && ' · ' + scraper.hoursLeft + 'h left'} <ArrowUpRight size={14} />
    </button> : <section className="ce-panel"><h3>Your access</h3><small>Dashboard counts{access.capabilities?.map(c => ' · ' + c)}</small></section>}
  </div>
}

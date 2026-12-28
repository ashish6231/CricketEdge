import { useEffect, useId, useMemo, useState } from 'react'
import { Activity, ChevronDown, Layers, ListChecks, Table2, Timer, TrendingUp } from 'lucide-react'
import { getMarketResearch } from '../api'
import { preMatchReadings, recordedPreMatch } from '../utils/marketEvidence'
import { timestamp } from '../utils/bookiePl'
import SignalDetails from './SignalDetails'
import { marketReading, tossReading, factorLabels, quality, stages as cricketStages, tennisStages, tossStages, tossMinutes } from '../../../server/shared/cricketResearch.mjs'
import TossProviderDetails from './TossProviderDetails'
import './CricketResearch.css'

const fmt = (v, signed = false) => v == null || v === '' ? '—' : typeof v === 'number'
  ? v.toLocaleString('en-IN', { maximumFractionDigits: 2, signDisplay: signed ? 'exceptZero' : 'auto' }) : String(v)
const clock = ms => new Date(ms).toLocaleString('en-IN', { timeZone:'Asia/Kolkata', day:'numeric', month:'short', hour:'2-digit', minute:'2-digit', second:'2-digit' })
const labels = { pnl:'P&L', bets:'Total bets', load:'Load %', back:'Back volume', lay:'Lay volume', volume:'Matched', volumeShare:'Matched %', ratio:'Back / Lay', backOdds:'Back odds', layOdds:'Lay odds' }
const changes = { pnl:'P&L', reversal:'Reversal', volume:'Matched', load:'Load (pp)', ratio:'Back / Lay', perMinute:'Volume / min', rateChange:'Δ rate / min' }

function Comparison({ teams, delta = false, fields = labels }) {
  return <div className="cr-scroll"><table>
    <thead><tr><th>{delta ? 'Change' : 'Market'}</th>{teams.map(t=><th key={t.name}>{t.name}</th>)}</tr></thead>
    <tbody>{Object.entries(delta ? changes : fields).map(([field,label])=><tr key={field}><th>{label}</th>
      {teams.map(t=><td key={t.name} className={delta && t[field] ? t[field]>0 ? 'cr-up' : t[field]<0 ? 'cr-down' : '' : ''}>{fmt(t[field],delta)}</td>)}
    </tr>)}</tbody>
  </table></div>
}

function Ladder({ teams }) {
  const [index,setIndex] = useState(0)
  const [limit,setLimit] = useState(20)
  const rows = teams[index]?.trades || []
  return <>
    <select aria-label="Trade selection" value={index} onChange={e=>{setIndex(+e.target.value);setLimit(20)}}>
      {teams.map((t,i)=><option key={t.name} value={i}>{t.name}</option>)}
    </select>
    {rows.length ? <div className="cr-scroll"><table><thead><tr><th>Odds</th><th>Side</th><th>Size</th><th>Updated · IST</th></tr></thead>
      <tbody>{rows.slice(0,limit).map((t,i)=><tr key={i}><td>{fmt(t.price)}</td><td>{t.type}</td><td>{fmt(t.size)}</td><td>{t.updatedAt ? clock(t.updatedAt) : '—'}</td></tr>)}</tbody>
    </table></div> : <p>No recorded trades</p>}
    {limit<rows.length && <button type="button" onClick={()=>setLimit(limit+50)}>Show more</button>}
  </>
}

const panels = [
  ['data', 'Signal details', Layers],
  ['movement', 'Movement', TrendingUp],
  ['coverage', 'Coverage', ListChecks],
]

const currentPanels = panels.filter(([id]) => id === 'data')
const liveStageNames = { T6: 'Match start', T7: '1st over', T8: '3rd over' }
const stageLabels = sport => sport === 'toss' ? tossStages : sport === 'tennis' ? tennisStages : cricketStages

function navigatePeriods(event) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  const tabs = [...event.currentTarget.querySelectorAll('button:enabled')]
  const index = tabs.indexOf(event.target)
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
    : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
  tabs[next].focus()
  tabs[next].click()
}

export function SignalPanel({ row, history, startTime, tennis, toss, ended, canResearch, error, period, onPeriodChange }) {
  const id = useId()
  const stages = toss ? tossStages : tennis ? tennisStages : cricketStages
  const rows = canResearch ? history?.rows || [] : []
  const start = timestamp(startTime ?? row.start)
  const started = ended || (start && (timestamp(row.at) ?? Date.now()) >= start)
  const showPre = canResearch && !tennis && !toss && started && period === 'pre'
  const checkpoint = rows.find(r => r.stage === period && stages[r.stage])
  const active = showPre ? 'pre' : checkpoint?.stage || 'latest'
  const savedRow = useMemo(() => showPre ? preMatchReadings(row, history, startTime)[0] : null,
    [showPre, row, history, startTime])
  const loading = showPre && !history && !error
  const reading = showPre ? savedRow || (loading ? null : recordedPreMatch(row, startTime)) : checkpoint || row
  const estimated = showPre && !savedRow && !!reading
  const description = checkpoint ? stages[checkpoint.stage] : showPre
    ? savedRow && (savedRow.stage === 'P0' ? 'Pre-match close' : savedRow.stage + ' · ' + stages[savedRow.stage])
    : history && rows.length + ' / ' + Object.keys(stages).length + ' saved'
  const tab = (key, label, title, disabled = false) => (
    <button key={key} type="button" role="tab" data-period={key} id={id + '-' + key} aria-controls={id}
      aria-selected={active === key} tabIndex={active === key ? 0 : -1} disabled={disabled}
      title={title} onClick={() => onPeriodChange(key)}>{label}{toss && tossMinutes[key] &&
        <small>{tossMinutes[key]} min</small>}</button>
  )
  const periods = {
    preMatchPnl:'Pre-match P&L', inPlayPnl:'In-play P&L', preMatchTotalBets:'Pre-match bets', inPlayTotalBets:'In-play bets',
    ...(toss && { preMatchVolume:'Pre-match volume', inPlayVolume:'In-play volume' }),
  }
  const periodTeams = reading?.teams.map(({name},i)=>({
    name, ...Object.fromEntries(Object.keys(periods).map(k => {
      const value = reading[k]?.['team'+(i+1)]
      return [k, k.endsWith('Volume') ? value?.total : value]
    })),
  }))
  return <div className="cr-panel cr-detail-panel">
    {canResearch && <div className="cr-comparison-period">
      <div className="cr-period-toggle" data-sport={toss ? 'toss' : tennis ? 'tennis' : 'cricket'}
        role="tablist" aria-label="Signal reading" onKeyDown={navigatePeriods}>
        {!tennis && !toss && tab('pre', 'Pre-match', started ? 'Last pre-match reading' : 'Available after match start', !started)}
        {Object.entries(stages).map(([key, label]) => {
          const saved = rows.some(r => r.stage === key)
          return tab(key, toss ? key : liveStageNames[key] ?? key, saved ? label : label + ' · No saved reading', !saved)
        })}
        {tab('latest', ended ? 'Final' : 'Latest')}
      </div>
      <div className="cr-reading-info">
        {description && <span>{description}</span>}
        {reading?.at && <time dateTime={new Date(reading.at).toISOString()}>{clock(reading.at)} IST</time>}
      </div>
    </div>}
    <div key={reading?.stage || active} role={canResearch ? 'tabpanel' : undefined}
      id={id} aria-labelledby={canResearch ? id + '-' + active : undefined}>
      {estimated && <p className="cr-period-note">Estimated from recorded pre-match trade levels. True market load requires a saved provider reading.</p>}
      {!reading ? <p className="cr-period-note" role="status">{loading ? 'Loading pre-match readings…'
        : 'No pre-match reading or usable pre-start trades available for this match.'}</p> : <>
        <SignalDetails row={reading} tennis={tennis} preMatch={showPre} showAll={toss}>
          <Ladder teams={reading.teams} />
        </SignalDetails>
        {toss && <TossProviderDetails reading={reading} />}
        {!estimated && <>
          <details className="cr-more">
            <summary><Table2 size={16} aria-hidden="true" />Market comparison<ChevronDown size={16} aria-hidden="true" /></summary>
            <Comparison teams={reading.teams} />
          </details>
          <details className="cr-more">
            <summary><Timer size={16} aria-hidden="true" />Pre-match vs in-play<ChevronDown size={16} aria-hidden="true" /></summary>
            <Comparison teams={periodTeams} fields={periods} />
            {canResearch && <p>{toss
              ? 'The provider may return identical values for both periods. Movement uses the saved toss readings.'
              : 'Movement uses the current market P&L observed at each checkpoint.'}</p>}
          </details>
        </>}
      </>}
    </div>
  </div>
}

// Both the prediction and research panel consume this one admin-only request.
// Refresh at kickoff even when all the visible checkpoint slots are filled.
export function useMarketHistory({ sport, matchId, startTime, ended, closed, enabled }) {
  const stageCount = Object.keys(stageLabels(sport)).length
  const key = enabled ? JSON.stringify([sport, matchId, startTime, closed]) : null
  const [result, setResult] = useState(null)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!key) { setResult(null); return }
    let stopped = false, timer
    async function load() {
      if (document.hidden) { timer = setTimeout(load, 30000); return }
      try {
        const history = await getMarketResearch(matchId, sport, timestamp(startTime))
        if (stopped) return
        setResult({ key, history })
        if (history.rows?.length === stageCount) return
      } catch {
        if (!stopped) setResult(prev => ({ key, history: prev?.key === key ? prev.history : null, error: true }))
      }
      if (!stopped && !ended) timer = setTimeout(load, 30000)
    }
    load()
    return () => { stopped = true; clearTimeout(timer) }
  }, [sport, matchId, startTime, ended, retry, stageCount, key])
  return {
    ...(key && result?.key === key ? result : { loading: Boolean(key) }),
    retry: () => setRetry(n => n + 1),
  }
}

export default function MarketResearch({ sport, snapshot, crex, ended, canResearch, startTime, research }) {
  const tennis = sport === 'tennis'
  const toss = sport === 'toss'
  const stages = stageLabels(sport)
  const stageName = key => toss ? key : liveStageNames[key] ?? key
  const { history, error, retry } = research
  const [period,setPeriod] = useState('latest')
  const [panel,setPanel] = useState('data')
  const current = useMemo(() => {
    // A cached match can outlive the role that received it.
    const source = canResearch ? snapshot : { ...snapshot, marketSignals: null, trueMarketLoad: null, syntheticSupport: null }
    const at = timestamp(source.serverTime ?? source.observedAt ?? source.updatedAt)
    return toss ? tossReading(source, at, source) : marketReading(source, at, source, tennis ? null : crex)
  }, [snapshot, crex, tennis, toss, canResearch])
  const rows=canResearch && history?.rows || []
  const waiting = snapshot._seeded
  const activePanel = waiting && panel === 'data' ? null : panel
  return <section className="match-v2-card cricket-research" aria-label="Market research">
    <header className="cr-heading">
      <h2><Activity size={19} aria-hidden="true" />{toss ? 'Toss market signals' : 'Market signals'}</h2>
      {!canResearch && current.at && <time dateTime={new Date(current.at).toISOString()}>{clock(current.at)} IST</time>}
    </header>
    {waiting && <p className="cr-status" role="status">Waiting for the latest market reading…</p>}
    {error && <p className="cr-status">Snapshot history unavailable. <button type="button" onClick={retry}>Retry</button></p>}
    <div className="cr-actions" role="group" aria-label="Market research tools">
      {(canResearch ? panels : currentPanels).map(([id,label,Icon])=><button key={id} type="button" aria-expanded={activePanel===id}
        disabled={waiting && id === 'data'}
        onClick={()=>setPanel(panel===id ? null : id)}>
        <Icon size={15} aria-hidden="true" />{label}<ChevronDown size={13} aria-hidden="true" />
      </button>)}
    </div>
    {activePanel === 'data' && <SignalPanel row={current} history={history}
      startTime={startTime} tennis={tennis} toss={toss} ended={ended} canResearch={canResearch} error={error}
      period={period} onPeriodChange={setPeriod} />}
    {canResearch && (panel==='movement' || panel==='coverage') && <div className="cr-panel">
      {!history && !error && <p>Loading snapshots…</p>}
      {history && !rows.length && <p>{ended?'No snapshots were recorded for this match.':'Waiting for the first scheduled observation.'}</p>}
      {panel==='movement' && rows.length > 0 && <>
        {history?.movements?.length ? history.movements.map(m=><details className="cr-group" key={m.from+m.to}>
          <summary>{stageName(m.from)} → {stageName(m.to)} {m.label && ' · '+m.label} · {fmt(m.minutes)} min</summary>
          <Comparison teams={m.teams} delta />
        </details>) : <p>Two distinct capture times are needed.</p>}
      </>}
      {panel==='coverage' && <>
        <div className="cr-schedule">
          {Object.entries(stages).map(([key,label])=>{
            const sample=rows.find(r=>r.stage===key)
            return <p key={key}><b>{(!toss && liveStageNames[key]) || key + ' · ' + label}</b><span>{sample ? clock(sample.at)+' IST' : 'Not recorded'}</span></p>
          })}
        </div>
        <div className="cr-scroll"><table><thead><tr><th>Factor</th><th>Valid</th><th>Non-zero</th></tr></thead>
          <tbody>{Object.entries(factorLabels).map(([k,label])=>{
            const states=rows.map(r=>(r.quality || quality(r))[k])
            return <tr key={k}><th>{tennis ? label.replace('team','player') : label}</th><td>{states.filter(x=>['present','nonzero','zero'].includes(x)).length}/{rows.length}</td>
              <td>{['confidence','exposure','synthetic','net','sentiment','trueLoad','trades'].includes(k) ? states.filter(x=>x==='nonzero').length : '—'}</td></tr>
          })}</tbody></table></div>
        <p>Coverage counts usable readings. Non-zero means at least one side has a signal. {toss
          ? 'Times are relative to the scheduled match start. Missed readings stay empty.'
          : 'Close is the last sample before scheduled start. Durations show the actual interval.'}</p>
      </>}
    </div>}
  </section>
}

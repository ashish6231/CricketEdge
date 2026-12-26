import { useEffect, useMemo, useState } from 'react'
import { Activity, ChevronDown, CircleHelp, History, Layers, ListChecks, Table2, Timer, TrendingUp } from 'lucide-react'
import { getMarketResearch } from '../api'
import { marketForecast } from '../utils/marketForecast'
import { preMatchReadings, recordedPreMatch } from '../utils/marketEvidence'
import { timestamp } from '../utils/bookiePl'
import MarketSignals, { ForecastMethod } from './MarketSignals'
import SignalDetails from './SignalDetails'
import { marketReading, factorLabels, quality, stages as cricketStages, tennisStages } from '../../../server/shared/cricketResearch.mjs'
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
  ['method', 'How it works', CircleHelp],
]

const currentPanels = panels.filter(([id]) => id === 'data' || id === 'method')

export function SignalPanel({ row, history, startTime, tennis, ended, canResearch, error, pre, onPeriodChange }) {
  const [stage, setStage] = useState('')
  const start = timestamp(startTime ?? row.start)
  const cricket = !tennis && canResearch
  const started = cricket && (row.stage ? /^T[678]$/.test(row.stage)
    : ended || (start && (timestamp(row.at) ?? Date.now()) >= start))
  const showPre = started && pre
  const saved = useMemo(() => showPre ? preMatchReadings(row, history, startTime) : [],
    [showPre, row, history, startTime])
  const loading = showPre && !history && !error
  const savedRow = saved.find(r => r.stage === stage) || saved[0]
  const reading = showPre ? savedRow || (loading ? null : recordedPreMatch(row, startTime)) : row
  const estimated = showPre && !savedRow && !!reading
  const periods = { preMatchPnl:'Pre-match P&L',inPlayPnl:'In-play P&L',preMatchTotalBets:'Pre-match bets',inPlayTotalBets:'In-play bets' }
  const periodTeams = reading?.teams.map(({name},i)=>({
    name, ...Object.fromEntries(Object.keys(periods).map(k=>[k,reading[k]?.['team'+(i+1)]])),
  }))
  return <div className="cr-panel cr-detail-panel">
    {started && <div className="cr-comparison-period">
      <div className="cr-score-period" role="group" aria-label="Team comparison period">
        <button type="button" aria-pressed={!!showPre} onClick={() => onPeriodChange(true)}>Pre-match</button>
        <button type="button" aria-pressed={!showPre} onClick={() => onPeriodChange(false)}>
          {row.stage || (ended ? 'Final' : 'Latest')}
        </button>
      </div>
      {showPre && saved.length > 1 ? <select aria-label="Pre-match reading" value={savedRow.stage}
        onChange={e => setStage(e.target.value)}>
        {saved.map(item => <option key={item.stage} value={item.stage}>
          {item.stage === 'P0' ? 'Close' : item.stage + ' · ' + cricketStages[item.stage]} · {clock(item.at)} IST
        </option>)}
      </select> : reading?.at && <time>{clock(reading.at)} IST</time>}
    </div>}
    {estimated && <p className="cr-period-note">Estimated from recorded pre-match trade levels. True market load requires a saved provider reading.</p>}
    {!reading ? <p className="cr-period-note" role="status">{loading ? 'Loading pre-match readings…'
      : 'No pre-match reading or usable pre-start trades available for this match.'}</p>
      : <div key={showPre ? savedRow?.stage || 'recorded' : 'current'}>
        <SignalDetails row={reading} tennis={tennis} canResearch={canResearch && !estimated} preMatch={showPre}>
          <Ladder teams={reading.teams} />
        </SignalDetails>
        {!estimated && <>
          <details className="cr-more">
            <summary><Table2 size={16} aria-hidden="true" />Market comparison<ChevronDown size={16} aria-hidden="true" /></summary>
            <Comparison teams={reading.teams} />
          </details>
          <details className="cr-more">
            <summary><Timer size={16} aria-hidden="true" />Pre-match vs in-play<ChevronDown size={16} aria-hidden="true" /></summary>
            <Comparison teams={periodTeams} fields={periods} />
            {canResearch && <p>Movement uses the current market P&amp;L observed at each checkpoint.</p>}
          </details>
        </>}
      </div>}
  </div>
}

// Both the prediction and research panel consume this one admin-only request.
// Refresh at kickoff even when all the visible checkpoint slots are filled.
export function useMarketHistory({ sport, matchId, startTime, ended, closed, enabled }) {
  const stageCount = Object.keys(sport === 'tennis' ? tennisStages : cricketStages).length
  const key = enabled ? JSON.stringify([sport, matchId, startTime, closed]) : null
  const [result, setResult] = useState(null)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!key) { setResult(null); return }
    let stopped = false, timer
    async function load() {
      if (document.hidden) { timer = setTimeout(load, 30000); return }
      try {
        const history = await getMarketResearch(matchId, sport)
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
  }, [sport, matchId, ended, retry, stageCount, key])
  return {
    ...(key && result?.key === key ? result : { loading: Boolean(key) }),
    retry: () => setRetry(n => n + 1),
  }
}

export default function MarketResearch({ sport, snapshot, crex, ended, canResearch, startTime, predictedWinner, research }) {
  const tennis = sport === 'tennis'
  const stages = tennis ? tennisStages : cricketStages
  const stageCount = Object.keys(stages).length
  const { history, error, retry } = research
  const [selected,setSelected] = useState('')
  const [preDetails,setPreDetails] = useState(false)
  const [panel,setPanel] = useState(null)
  const current = useMemo(() => {
    // A cached match can outlive the role that received it.
    const source = canResearch ? snapshot : { ...snapshot, marketSignals: null, trueMarketLoad: null, syntheticSupport: null }
    return marketReading(source, timestamp(source.serverTime ?? source.observedAt ?? source.updatedAt), source, tennis ? null : crex)
  }, [snapshot, crex, tennis, canResearch])
  const rows=canResearch && history?.rows || []
  const row=rows.find(r=>r.stage===selected) || current
  const forecast = useMemo(()=>marketForecast(row, history?.rows, startTime),[row, history, startTime])
  return <section className="match-v2-card cricket-research" aria-label="Market research">
    <header className="cr-header">
      <div className="cr-heading">
        <h2><Activity size={19} aria-hidden="true" />Market signals</h2>
        {row.at && <time dateTime={new Date(row.at).toISOString()}>{clock(row.at)} IST</time>}
      </div>
      {canResearch && <div className="cr-history">
        {rows.length > 0 && <span>{rows.length} / {stageCount} saved</span>}
        <label>
          <History size={15} aria-hidden="true" />
          <select aria-label="Market checkpoint" value={row.stage || ''} onChange={e=>{ setSelected(e.target.value); setPreDetails(false) }} disabled={!rows.length}>
            <option value="">{ended ? 'Final reading' : 'Latest reading'}</option>
            {rows.map(r => <option key={r.stage} value={r.stage}>{r.stage} · {stages[r.stage]}</option>)}
          </select>
          <ChevronDown size={14} aria-hidden="true" />
        </label>
      </div>}
    </header>
    {snapshot._seeded && !row.stage
      ? <p className="cr-unsupported" role="status">Waiting for the latest market reading…</p>
      : <MarketSignals key={row.stage || 'current'} forecast={forecast} ended={ended && !row.stage}
          predictedWinner={row.stage ? null : predictedWinner} tennis={tennis} canResearch={canResearch} />}
    {error && <p className="cr-error">Snapshot history unavailable. <button type="button" onClick={retry}>Retry</button></p>}
    <div className="cr-actions" role="group" aria-label="Market research tools">
      {(canResearch ? panels : currentPanels).map(([id,label,Icon])=><button key={id} type="button" aria-expanded={panel===id}
        disabled={snapshot._seeded && !row.stage && id === 'data'}
        onClick={()=>setPanel(panel===id ? null : id)}>
        <Icon size={15} aria-hidden="true" />{label}<ChevronDown size={13} aria-hidden="true" />
      </button>)}
    </div>
    {panel === 'data' && <SignalPanel key={row.stage || 'current'} row={row} history={history}
      startTime={startTime} tennis={tennis} ended={ended} canResearch={canResearch} error={error}
      pre={preDetails} onPeriodChange={setPreDetails} />}
    {panel==='method' && <div className="cr-panel"><ForecastMethod tennis={tennis} canResearch={canResearch} /></div>}
    {canResearch && (panel==='movement' || panel==='coverage') && <div className="cr-panel">
      {!history && !error && <p>Loading snapshots…</p>}
      {history && !rows.length && <p>{ended?'No snapshots were recorded for this match.':'Waiting for the first scheduled observation.'}</p>}
      {panel==='movement' && rows.length > 0 && <>
        {history?.movements?.length ? history.movements.map(m=><details className="cr-group" key={m.from+m.to}>
          <summary>{m.from} → {m.to} {m.label && ' · '+m.label} · {fmt(m.minutes)} min</summary>
          <Comparison teams={m.teams} delta />
        </details>) : <p>Two distinct capture times are needed.</p>}
      </>}
      {panel==='coverage' && <>
        <div className="cr-schedule">
          {Object.entries(stages).map(([key,label])=>{
            const sample=rows.find(r=>r.stage===key)
            return <p key={key}><b>{key} · {label}</b><span>{sample ? clock(sample.at)+' IST' : 'Not recorded'}</span></p>
          })}
        </div>
        <div className="cr-scroll"><table><thead><tr><th>Factor</th><th>Valid</th><th>Non-zero</th></tr></thead>
          <tbody>{Object.entries(factorLabels).map(([k,label])=>{
            const states=rows.map(r=>(r.quality || quality(r))[k])
            return <tr key={k}><th>{tennis ? label.replace('team','player') : label}</th><td>{states.filter(x=>['present','nonzero','zero'].includes(x)).length}/{rows.length}</td>
              <td>{['confidence','exposure','synthetic','net','sentiment','trueLoad','trades'].includes(k) ? states.filter(x=>x==='nonzero').length : '—'}</td></tr>
          })}</tbody></table></div>
        <p>Coverage counts usable readings. Non-zero means at least one side has a signal. Close is the last sample before scheduled start. Durations show the actual interval.</p>
      </>}
    </div>}
  </section>
}

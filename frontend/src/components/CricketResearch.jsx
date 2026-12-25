import { useEffect, useMemo, useState } from 'react'
import { getCricketResearch } from '../api'
import { marketReading, factors, factorLabels, quality, stages } from '../../../server/shared/cricketResearch.mjs'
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

function Breakdown({ value, teams }) {
  if (!value || typeof value !== 'object') return fmt(value)
  return <dl>{Object.entries(value).map(([k,v])=>{
    const name = /^(teamA|team1)$/.test(k) ? teams[0]?.name : /^(teamB|team2)$/.test(k) ? teams[1]?.name : null
    return <div key={k}><dt>{name || k.replace(/([A-Z])/g,' $1')}</dt><dd><Breakdown value={v} teams={teams} /></dd></div>
  })}</dl>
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

function Signals({ row }) {
  const f = factors(row)
  const flags = row.quality || quality(row)
  const brief = {
    ...f, trap:f.trap?.level ?? f.trap, prediction:f.prediction?.prediction ?? f.prediction,
    trades:row.teams.map(t=>t.trades?.length ?? '—').join(' / ')+' levels',
    exposure:[f.exposure?.team1?.netExposure,f.exposure?.team2?.netExposure],
    synthetic:f.synthetic?.strongerTeam, net:f.net?.strongerTeam, sentiment:f.sentiment?.strongerTeam,
    trueLoad:flags.trueLoad==='nonzero' ? f.trueLoad?.heavierSide : null,
  }
  return <div className="cr-grid">{Object.entries(factorLabels).map(([k,title])=>{
    const v = brief[k]
    const text = <><span>{title}</span><strong>{Array.isArray(v) ? v.map(n=>fmt(n)).join(' / ') : typeof v==='object' && v ? 'Details' : fmt(v)}</strong>
      {flags[k]==='mismatch' && <small>Trade sizes differ from volume</small>}{flags[k]==='zero' && <small>Zero signal</small>}{flags[k]==='unmatched' && <small>Unmatched team</small>}</>
    return f[k] && typeof f[k]==='object' ? <details key={k}><summary>{text}</summary>
      {k==='trades' ? <Ladder teams={row.teams} /> : <Breakdown value={f[k]} teams={row.teams} />}
    </details> : <div key={k}>{text}</div>
  })}</div>
}

export default function CricketResearch({ matchId, snapshot, crex, ended }) {
  const [history,setHistory] = useState(null)
  const [error,setError] = useState(false)
  const [retry,setRetry] = useState(0)
  const [selected,setSelected] = useState('')
  useEffect(()=>{
    let stopped=false, timer
    async function load() {
      if (document.hidden) { timer=setTimeout(load,30000); return }
      try {
        const result=await getCricketResearch(matchId)
        if (!stopped) { setHistory(result); setError(false) }
        if (result.rows?.length===8) return
      } catch { if (!stopped) setError(true) }
      if (!stopped && !ended) timer=setTimeout(load,30000)
    }
    load()
    return ()=>{ stopped=true; clearTimeout(timer) }
  },[matchId,ended,retry])
  const current=useMemo(()=>marketReading(snapshot,snapshot.serverTime,snapshot,crex),[snapshot,crex])
  const rows=history?.rows || []
  const row=rows.find(r=>r.stage===selected) || current
  const periods = { preMatchPnl:'Pre-match P&L',inPlayPnl:'In-play P&L',preMatchTotalBets:'Pre-match bets',inPlayTotalBets:'In-play bets' }
  const periodTeams = row.teams.map(({name},i)=>({
    name, ...Object.fromEntries(Object.keys(periods).map(k=>[k,row[k]?.['team'+(i+1)]])),
  }))
  return <section className="match-v2-card cricket-research" aria-label="Market research">
    <header><h2>Market signals</h2><span>{rows.length} / 8 saved</span></header>
    <div className="cr-tabs">
      <button type="button" aria-pressed={!selected} onClick={()=>setSelected('')}>{ended?'Latest':'Now'}</button>
      {Object.entries(stages).map(([k,name])=><button type="button" key={k} title={name} aria-label={k+' '+name}
        disabled={!rows.some(r=>r.stage===k)} aria-pressed={selected===k} onClick={()=>setSelected(k)}>{k}</button>)}
    </div>
    {error && <p>Snapshot history unavailable. <button type="button" onClick={()=>setRetry(n=>n+1)}>Retry</button></p>}
    {!history && !error && <p>Loading snapshots…</p>}
    {history && !rows.length && <p>{ended?'No snapshots were recorded for this match.':'Waiting for the first scheduled observation.'}</p>}
    <p>{row.stage ? stages[row.stage] : 'Latest provider data'}{row.at ? ' · '+clock(row.at)+' IST' : ''}{row.venue && ' · '+row.venue}</p>
    {row.stage && <>{row.toss && <p>{row.toss}</p>}<Comparison teams={row.teams} /></>}
    {row.stage && row.score && <p>{row.score.filter(t=>t?.name).map(t=>[t.name,t.runs!=null ? t.runs+' / '+(t.wickets ?? '—') : null,t.overs].filter(Boolean).join(' ')).join(' · ')}</p>}
    <Signals key={selected} row={row} />
    <details className="cr-group"><summary>Provider pre-match &amp; in-play readings</summary>
      <Comparison teams={periodTeams} fields={periods} />
      <p>Movement uses the current market P&amp;L observed at each checkpoint.</p>
    </details>
    <p>Provider signals are separate from the app prediction. A dash means unavailable.</p>
    <details className="cr-group"><summary>Movement · {history?.movements?.length || 0} comparisons</summary>
      {history?.movements?.length ? history.movements.map(m=><details key={m.from+m.to}>
        <summary>{m.from} → {m.to} {m.label && ' · '+m.label} · {fmt(m.minutes)} min</summary>
        <Comparison teams={m.teams} delta />
      </details>) : <p>Two distinct capture times are needed.</p>}
    </details>
    <details className="cr-group"><summary>Capture schedule &amp; data coverage</summary>
      {Object.entries(stages).map(([key,label])=>{
        const sample=rows.find(r=>r.stage===key)
        return <p key={key}>{key} · {label} — {sample ? clock(sample.at)+' IST' : 'Not recorded'}</p>
      })}
      <div className="cr-scroll"><table><thead><tr><th>Factor</th><th>Valid</th><th>Non-zero</th></tr></thead>
        <tbody>{Object.entries(factorLabels).map(([k,label])=>{
          const states=rows.map(r=>r.quality[k])
          return <tr key={k}><th>{label}</th><td>{states.filter(x=>['present','nonzero','zero'].includes(x)).length}/{rows.length}</td>
            <td>{['confidence','exposure','synthetic','net','sentiment','trueLoad','trades'].includes(k) ? states.filter(x=>x==='nonzero').length : '—'}</td></tr>
        })}</tbody></table></div>
      <p>Coverage counts usable readings. Non-zero means at least one side has a signal. Close is the last sample before scheduled start. Durations show the actual interval.</p>
    </details>
  </section>
}

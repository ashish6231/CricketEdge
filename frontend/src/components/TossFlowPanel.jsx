import { Activity, ArrowLeftRight, ChartNoAxesCombined, Scale, Trophy } from 'lucide-react'
import { preTossFlowPick, tossFlowPhase, tossFlowSignals, tossFlowTime } from '../../../server/utils/tossFlow.mjs'
import './TossFlowPanel.css'

const time = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit',
})
const money = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2, minimumFractionDigits: 2 })
const pct = n => n.toFixed(2) + '%'
const volume = n => '€' + money.format(n)

export function PreMatchTime({ reading }) {
  return <time dateTime={new Date(reading.at).toISOString()}>
    {reading.replay ? 'Pre-match replay' : 'Pre-match'} · {time.format(reading.at)} IST
  </time>
}

function SplitBar({ split }) {
  return <div className="tf-track" aria-hidden="true"><i style={{ width: pct(split.shares[0]) }} /></div>
}

function FlowRow({ title, split, missing, estimated }) {
  return (
    <div className="tf-row">
      <div>{title}{estimated && <small>Estimated</small>}</div>
      {split?.shares ? (
        <div className="tf-split">
          <b title={volume(split.values[0])}>{pct(split.shares[0])}</b>
          <SplitBar split={split} />
          <b title={volume(split.values[1])}>{pct(split.shares[1])}</b>
        </div>
      ) : <span>{split ? 'No activity' : missing}</span>}
    </div>
  )
}

function FlowPick({ snapshot, signals, phase, match, replay }) {
  const locked = phase === 'locked' || phase === 'closed'
  const saved = !match && locked && preTossFlowPick(snapshot)
  const pick = saved || signals.pick
  const label = match ? 'Predicted match winner' : saved?.replay ? 'Pre-toss replay' : saved ? 'Saved pre-toss pick' : phase === 'open' ? 'Predicted toss winner' : 'Market lean'
  const note = match ? (replay ? 'Pre-match replay · calculated from a recorded checkpoint' : locked ? 'Locked before play' : 'Pre-match only')
    : saved ? (saved.replay ? 'Reconstructed from ' : 'Saved ') + time.format(saved.at) + ' IST'
    : locked ? 'No pre-toss pick saved · current snapshot only'
      : phase === 'unknown' ? 'Timing unconfirmed' : null
  const waiting = phase === 'void' ? 'Market cancelled' : phase === 'stale' ? 'Waiting for fresh data'
    : !signals.overall.total ? 'Waiting for trades' : !pick ? 'No clear leader' : null
  return (
    <footer className="tf-pick">
      <Trophy size={20} aria-hidden="true" />
      <div aria-live="polite">
        <div className="tf-label">Momentum · {label}</div>
        <strong>{waiting || pick.winner}</strong>
        {!waiting && <p>{[pick.basis, ...(pick.warnings || [])].join(' · ')}</p>}
        {note && !waiting && <p>{note}</p>}
      </div>
      <span>Experimental</span>
    </footer>
  )
}

export default function TossFlowPanel({ snapshot, closed, now }) {
  const signals = tossFlowSignals(snapshot)
  const at = tossFlowTime(snapshot)
  const phase = tossFlowPhase(snapshot, closed, now)
  return <FlowPanel {...{ snapshot, signals, phase, at, closed }} />
}

export function PreMatchFlowPanel({ reading }) {
  return <FlowPanel match {...reading} closed={reading.phase === 'closed'} />
}

function FlowPanel({ snapshot, signals, phase, at, closed, match, replay, message }) {
  const { names, overall, five, ten, previous, reversal, fake, estimated, pnl, pnlLeader } = signals || {}
  const collecting = closed ? 'No recorded window' : 'Collecting history'
  const compared = pnlLeader != null && overall?.leader != null
  const empty = phase === 'unknown' && match ? 'Waiting for a confirmed start time'
    : !closed ? 'Waiting for matched Back and Lay data' : match ? 'No reliable pre-match data saved' : 'No recorded matched flow'
  return (
    <section className="tf-panel" aria-label={match ? 'Pre-match momentum signals' : 'Toss momentum signals'}>
      <header className="tf-head">
        <h2><Activity size={18} aria-hidden="true" /> {match ? 'Pre-match signals' : 'Toss signals'}</h2>
        {at && <span>{match ? <PreMatchTime reading={{ at, replay }} />
          : <>{closed ? 'Closed' : 'As of'} · {time.format(at)} IST</>}</span>}
      </header>
      {!overall?.total ? <p className="tf-empty">{message || empty}</p> : <>
        <div className="tf-grid">
          <div className="tf-momentum">
            <h3>True aggressive momentum <small>{match ? 'Pre-match' : 'All time'}</small></h3>
            <div className="tf-teams">
              {names.map((name, i) => (
                <div key={name}>
                  <b>{name}</b>
                  <strong>{pct(overall.shares[i])}</strong>
                  <span>{volume(overall.values[i])}</span>
                </div>
              ))}
            </div>
            <SplitBar split={overall} />
            <FlowRow title="Last 5 min" split={five} missing={collecting} />
            <FlowRow title="Last 10 min" split={ten} missing={collecting} />
            <FlowRow title="Fake order %" split={fake} estimated={estimated} missing="No cancellation data" />
          </div>
          <div className="tf-insights">
            <div>
              <h3><ArrowLeftRight size={15} aria-hidden="true" /> Momentum reversal</h3>
              <b>{reversal == null ? 'Undetermined' : reversal ? 'Lead changed' : 'Same leader'}</b>
              <p>{reversal == null ? 'Needs trades and a leader in both 5-minute windows.'
                : `Previous 5m · ${names[previous.leader]} → Latest 5m · ${names[five.leader]}`}</p>
            </div>
            <div>
              <h3><Scale size={15} aria-hidden="true" /> P/L vs momentum</h3>
              <b>{!compared ? 'No clear comparison' : pnlLeader === overall.leader ? 'Same side' : 'Opposite sides'}</b>
              <p>Positive P/L · {pnlLeader == null ? 'No leader' : `${names[pnlLeader]} +${volume(pnl[pnlLeader])}`}</p>
              <p>Overall flow · {names[overall.leader] || 'Even'}</p>
            </div>
          </div>
        </div>
        <details className="tf-method">
          <summary><ChartNoAxesCombined size={15} aria-hidden="true" /> How the pick works</summary>
          <p>Momentum adds each team's matched Back to its opponent's matched Lay. The percentages show how trading volume is split between the teams.</p>
          <p>Recent momentum takes priority. If 5m and 10m disagree or neither has a leader, overall momentum decides. A reversal compares the latest 5m with the preceding 5m.</p>
          <p>Fake order % is the share of cancelled Back plus opposing cancelled Lay. An estimate uses visible quote reductions at unchanged prices after allowing for fills. Cancellations alone do not prove spoofing.</p>
          <p>P/L conflicts and higher cancellations flag risk without flipping the pick. {match
            ? 'After play starts, the latest valid shared pre-match checkpoint takes priority. A replay uses only that checkpoint’s Back and Lay volumes. Live trades and the result are excluded.'
            : 'Tracking stops updating the prediction 35 minutes before the scheduled start, or earlier if the toss closes.'}</p>
        </details>
        <FlowPick snapshot={snapshot} signals={signals} phase={phase} match={match} replay={replay} />
      </>}
    </section>
  )
}

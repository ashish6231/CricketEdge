import { ChevronRight, Coins, GitCompareArrows, Scale, TrendingUp } from 'lucide-react'
import { marketEvidence } from '../utils/marketEvidence'
import { finiteNumber } from '../utils/bookiePl'
import './SignalDetails.css'

const format = (value, signed = false) => {
  if (value == null || value === '') return '—'
  if (typeof value !== 'number') return String(value)
  return value.toLocaleString('en-IN', { maximumFractionDigits: 2, signDisplay: signed ? 'exceptZero' : 'auto' })
}

function MatchContext({ row }) {
  const scores = row.score?.filter(team => team?.name) || []
  if (!scores.length && !row.toss && !row.venue) return null
  const toss = typeof row.toss === 'string' && row.toss.replace(/^toss winner:\s*/i, 'Toss · ')
  return <div className="cr-context">
    {scores.map((team, i) => {
      const overs = String(team.overs ?? '').replace(/^\((.*)\)$/, '$1')
      const side = row.teams.findIndex(t => t.name === team.name)
      return <div key={team.name} className="cr-score" data-team={side} data-position={i}>
        <strong>{team.name}</strong>
        <span>
          {team.runs != null && <b>{team.runs}{team.wickets != null && '/' + team.wickets}</b>}
          {overs && <small>{overs}{/^\d+(\.\d+)?$/.test(overs) && ' ov'}</small>}
        </span>
      </div>
    })}
    {(toss || row.venue) && <div className="cr-match-note">
      {toss && <span><Coins size={15} aria-hidden="true" />{toss}</span>}
      {row.venue && <small>{row.venue}</small>}
    </div>}
  </div>
}

function Breakdown({ value, teams }) {
  if (!value || typeof value !== 'object') return format(value)
  return <dl className="cr-breakdown">{Object.entries(value).map(([key, part]) => {
    const name = /^(teamA|team1)$/.test(key) ? teams[0]?.name : /^(teamB|team2)$/.test(key) ? teams[1]?.name : null
    return <div key={key}>
      <dt>{name || key.replace(/([A-Z])/g, ' $1')}</dt>
      <dd><Breakdown value={part} teams={teams} /></dd>
    </div>
  })}</dl>
}

function Reading({ content, children }) {
  if (!children) return <div className="cr-reading">{content}</div>
  return <details className="cr-reading">
    <summary>{content}<ChevronRight size={15} aria-hidden="true" /></summary>
    <div className="cr-explainer">{children}</div>
  </details>
}

function ProviderReadings({ fields, teams, summary, tennis }) {
  const Icon = summary?.split ? GitCompareArrows : TrendingUp
  const risk = fields.trap?.level ?? fields.trap
  const readings = [
    ['Provider pick', fields.prediction?.prediction ?? fields.prediction, fields.prediction],
    ['Bookmaker preference', fields.favourite],
    ['Most bets', fields.most],
    [tennis ? 'Player at risk' : 'Risk team', fields.risk],
    ['Support confidence', finiteNumber(fields.confidence)],
    ['Market trap', typeof risk === 'string' ? risk : null, fields.trap],
  ].filter(([, value, raw]) => value != null || raw)
  return <div className="cr-provider">
    <div className="cr-insight" data-split={summary?.split}>
      <h4><Icon size={17} aria-hidden="true" />{summary?.title || 'Provider signals'}</h4>
      {summary && <p>{summary.text}</p>}
      {!summary && !readings.length && <p>No provider signals were recorded at this checkpoint.</p>}
    </div>
    {readings.map(([label, value, raw]) => {
      const team = teams.findIndex(t => t.name === value)
      const trap = label === 'Market trap'
      const unmatched = !trap && typeof value === 'string' && team < 0
      const content = <>
        <span>{label}</span>
        <strong data-team={team} data-trap={trap ? value?.toLowerCase() : undefined}>
          {typeof value === 'object' && value ? 'Details' : format(value)}
          {unmatched && <small>Unmatched {tennis ? 'player' : 'team'}</small>}
        </strong>
      </>
      return <Reading key={label} content={content}>
        {raw && typeof raw === 'object' && <Breakdown value={raw} teams={teams} />}
      </Reading>
    })}
  </div>
}

function MetricRow({ metric, teams, children }) {
  const { label, values, leader, value, warning, key } = metric
  const [a, b] = values
  const comparable = !warning && a != null && b != null && a >= 0 && b >= 0 && a + b > 0 && key !== 'exposure'
  const content = <div className="cr-pair">
    <span>{label}{warning && <small>Check data</small>}</span>
    {values.map((n, i) => <span key={i} data-team={i} data-lead={i === leader}>
      <span className="sr-only">{teams[i]?.name} </span>
      {format(n, key === 'exposure')}
      {comparable && <i aria-hidden="true"><i style={{ width: (100 * n / (a + b)) + '%' }} /></i>}
    </span>)}
  </div>
  return <Reading content={content}>
    {children || (value && <>
      {warning && <p>{warning}</p>}
      <Breakdown value={value} teams={teams} />
    </>)}
  </Reading>
}

export default function SignalDetails({ row, tennis, canResearch, preMatch, children }) {
  const { fields, metrics, summary, teams } = marketEvidence(row, tennis)
  const levels = teams.map(t => t.trades?.length ?? null)
  const available = preMatch ? metrics : metrics.filter(m => m.value)
  return <>
    {!tennis && <MatchContext row={row} />}
    <div className="cr-evidence">
      {canResearch && <ProviderReadings fields={fields} teams={row.teams} summary={summary} tennis={tennis} />}
      <div className="cr-comparison">
        <div className="cr-pair cr-pair-head">
          <h4><Scale size={17} aria-hidden="true" />{tennis ? 'Player comparison' : 'Team comparison'}</h4>
          {teams.map((team, i) => <strong key={team.name} data-team={i}>{team.name}</strong>)}
        </div>
        {available.map(metric => <MetricRow key={metric.key} teams={teams} metric={metric} />)}
        {!available.length && <p>Support and exposure readings are unavailable for this checkpoint.</p>}
        {(preMatch || row.teams.some(t => t.trades)) && <MetricRow teams={teams} metric={{ label: 'Trade levels', values: levels }}>
          {row.teams.some(t => t.trades?.length) && children}
        </MetricRow>}
      </div>
    </div>
  </>
}

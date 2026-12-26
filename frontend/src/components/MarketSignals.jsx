import { useState } from 'react'
import { ArrowUpRight, Eye, TrendingDown, TriangleAlert } from 'lucide-react'
import { ODDS_MIN, SUPPORT_MIN, TRADE_MINUTES, pickThreshold } from '../utils/marketForecast'

const percent = value => value.toFixed(1) + '%'

function explanation({ names, signals, pick, agree, odds, support, provider }, canResearch) {
  const priceTeam = names[odds?.side]
  const supportTeam = names[support?.side]
  const supportShare = supportTeam && percent(support.shares[support.side])
  if (!canResearch) {
    if (pick) return `Odds favour ${pick}, with ${supportShare} of market support.`
    if (priceTeam && supportTeam) return `Odds favour ${priceTeam}, while ${supportShare} of support goes to ${supportTeam}.`
    if (supportTeam) return `${supportShare} of support goes to ${supportTeam}. ${odds ? 'The odds are too close to confirm a pick.' : 'No reliable odds pair is available to confirm a pick.'}`
    if (priceTeam) return `Odds favour ${priceTeam}. A pick also needs ${SUPPORT_MIN}% market support.`
    return 'A pick requires the odds and market support to favour the same player.'
  }
  if (pick) {
    if (agree === 3) return `The odds and the provider both favour ${pick}, with ${supportShare} of market support behind them.`
    if (priceTeam === pick && supportTeam === pick) {
      const other = provider ? `The provider picks ${provider}.` : 'The provider has no pick.'
      return `Odds favour ${pick}, with ${supportShare} of market support. ${other}`
    }
    if (priceTeam === pick) {
      const other = supportTeam ? `Support favours ${supportTeam}.` : support ? 'Support is closely split.' : 'Support data is incomplete.'
      return `The provider and the odds both favour ${pick}. ${other}`
    }
    const other = priceTeam ? `Odds favour ${priceTeam}.` : odds ? 'Odds are nearly even.' : 'No reliable odds pair is available.'
    return `The provider picks ${pick}, backed by ${supportShare} of market support. ${other}`
  }

  if (signals.length === 2) {
    if (!provider) return `Odds favour ${priceTeam}, while support favours ${supportTeam}. A provider pick would break the tie.`
    if (priceTeam) return `Odds favour ${priceTeam}, but the provider picks ${provider}. Either side needs ${SUPPORT_MIN}% support to lead.`
    return `Market support favours ${supportTeam} at ${supportShare}, but the provider picks ${provider}. Odds implying at least ${ODDS_MIN}% for either side would break the tie.`
  }
  if (signals.length === 1) {
    if (priceTeam) return `Odds favour ${priceTeam}. A matching provider pick or ${SUPPORT_MIN}% support would confirm the lean.`
    if (supportTeam) return `Market support favours ${supportTeam} at ${supportShare}. The odds or provider need to agree for a pick.`
    return `The provider picks ${provider}. Confirmation requires ${SUPPORT_MIN}% support or an implied probability of ${ODDS_MIN}% for that side.`
  }
  if (odds || support) return 'No clear lead. A pick needs two signals pointing to the same side.'
  return 'A pick needs two signals from odds, measured support and the provider prediction.'
}

function ShareBar({ metric, names }) {
  const [left, right] = metric.shares.map(percent)
  return <div className="cr-metric" role="img" aria-label={metric.label + ', ' + names[0] + ' ' + left + ', ' + names[1] + ' ' + right}>
    <div><strong>{left}</strong><span>{metric.label}</span><strong>{right}</strong></div>
    <div className="cr-track" aria-hidden="true">
      {metric.shares.map((share, i) => <i key={i} style={{ flexGrow: share }} />)}
    </div>
  </div>
}

function strength(score) {
  if (score >= 70) return 'Very strong'
  if (score >= 35) return 'Strong'
  if (score >= 15) return 'Moderate'
  return score >= 5 ? 'Weak' : 'Very weak'
}

function CombinedScore({ forecast, predictedWinner, ended }) {
  const { names, combined, mismatch } = forecast
  const [period, setPeriod] = useState(null)
  // Start on a usable reading, then respect an explicit choice across refreshes.
  const showPre = combined.started && (period ? period === 'pre' : Boolean(combined.pre))
  const result = showPre ? combined.pre : combined.latest
  const leader = names[result?.leader]
  const compare = leader && names.includes(predictedWinner)
  return <div className="cr-combined" role="group" aria-label="Combined Score">
    <div className="cr-score-summary">
      <div className="cr-score-title">
        <TrendingDown size={16} aria-hidden="true" />Combined Score
        {combined.started && <div className="cr-score-period" role="group" aria-label="Combined Score period">
          <button type="button" aria-pressed={showPre} onClick={()=>setPeriod('pre')}>Pre-match</button>
          <button type="button" aria-pressed={!showPre} onClick={()=>setPeriod('latest')}>{ended ? 'Final' : 'Latest'}</button>
        </div>}
      </div>
      {!result ? <p>{mismatch ? 'Unavailable due to a volume mismatch.'
        : 'Needs two clear price readings at different times for each side.'}</p>
        : leader ? <p><b>{leader}</b> leads{compare && (leader === predictedWinner
          ? ' · Matches predicted winner' : ' · Differs from predicted winner')}</p>
        : <p>{result.sides[0].score > 0 ? 'Both sides have the same score.' : 'Neither side’s odds shortened.'}</p>}
    </div>
    {result && <div className="cr-score-pair">
      {result.sides.map(({ opening, current, share, score }, i) =>
        <div key={names[i]} className={i === result.leader ? 'is-leading' : ''}>
          <b>{names[i]}</b>
          <div><strong>{score > 0 && score < 0.01 ? '<0.01' : score.toFixed(2)}</strong>
            {i === result.leader && <span>{strength(score)}</span>}
          </div>
          <small><span>{opening} → {current}</span> · <span>{percent(share)} matched</span></small>
        </div>)}
    </div>}
  </div>
}

export function ForecastMethod({ tennis, canResearch }) {
  return <div className="cr-method">
    <p>{canResearch ? 'Two of three signals must favour the same side for a market pick.' : 'A market pick requires agreement between odds and support.'} {tennis
      ? 'Predicted winner follows the separate tennis rules for this tournament.'
      : 'The Predicted winner card uses the league’s P&L rule.'}</p>
    <ol>
      <li><b>Odds</b> · We divide each inverse back price by the sum of both inverse prices. A side needs at least {ODDS_MIN}%. If quotes are missing, both back trades must fall within {TRADE_MINUTES} minutes of the reading. We skip pairs whose implied total falls outside 90–110%.</li>
      <li><b>Support</b> · A side needs at least {SUPPORT_MIN}% of measured support. We use the first usable pair from {canResearch && 'true support, '}net support or back volume plus the opponent’s lay volume. Only one support measure counts.</li>
      {canResearch && <li><b>Provider</b> · The provider’s pick counts only when it names one of the two sides.</li>}
    </ol>
    <p><b>Combined Score</b> estimates price movement from the first and last recorded trades for each side.
      Shorter odds score (1 / latest − 1 / first) × matched share (%) × log₁₀(1 + total volume), with a minimum volume of 1.
      Unchanged or longer odds score zero. Pre-match excludes trades from the scheduled start onwards.
      The latest or final score includes all trades through the selected reading.</p>
    <p>Scores below 5 are very weak, 5 to under 15 weak, 15 to under 35 moderate, 35 to under 70 strong and 70+ very strong.
      These bands describe market movement. The score has no vote in either prediction.</p>
    <p>Bet share shows how bets are split between the two sides. {canResearch && 'Each saved reading uses the data available at that time.'}</p>
  </div>
}

export default function MarketSignals({ forecast, ended, tennis, canResearch, predictedWinner }) {
  if (forecast.unsupported) return <p className="cr-unsupported">A market pick needs two distinct sides and no draw selection. You can still explore the recorded data below.</p>
  const { names, side, pick, agree, signals, support, odds, load, change, trap, mismatch } = forecast
  const metrics = [odds, support, load].filter(Boolean)
  const watch = !ended && pickThreshold(forecast)
  const status = pick ? (agree === 3 ? 'All 3 agree' : signals.length === 3 ? '2 of 3 agree' : '2 signals agree')
    : signals.length === 2 ? 'Split signals' : signals.length ? '1 signal' : null
  return <>
    <div className="cr-analysis" data-side={side}>
      <div className="cr-verdict">
        <div className="cr-kicker">{ended ? 'Final market lean' : 'Market pick'}
          {status && <span className="cr-agreement">{status}</span>}
        </div>
        <h3>{pick || (signals.length || metrics.length ? 'No clear pick' : 'Waiting for data')}</h3>
        <p>{explanation(forecast, canResearch)}</p>
        {watch && <p className="cr-watch"><Eye size={15} aria-hidden="true" />
          <span>If other signals hold, the pick stays with {pick} at <b>{watch.minimum}% {watch.label}</b> or above.</span>
        </p>}
      </div>
      {metrics.length > 0 && <div className="cr-chart" aria-label={tennis ? 'Player comparison' : 'Team comparison'}>
        <div className="cr-legend">{names.map(name => <strong key={name}>{name}</strong>)}</div>
        {metrics.map(metric => <ShareBar key={metric.label} metric={metric} names={names} />)}
      </div>}
    </div>
    <CombinedScore forecast={forecast} predictedWinner={predictedWinner} ended={ended} />
    {(change || trap || mismatch) && <div className="cr-notes">
      {change && <p><ArrowUpRight size={16} aria-hidden="true" /><span><b>{change.team}</b> gained <b>{change.points.toFixed(1)} percentage points</b> of support since {change.stage}.</span></p>}
      {trap && <p className="cr-caution"><TriangleAlert size={15} aria-hidden="true" />The provider flags {trap} trap risk.</p>}
      {mismatch && <p className="cr-caution"><TriangleAlert size={15} aria-hidden="true" />Trade sizes differ from reported volume. Trade-based signals were excluded.</p>}
    </div>}
  </>
}

import { ArrowUpRight, Eye, TriangleAlert } from 'lucide-react'
import { ODDS_MIN, SUPPORT_MIN, TRADE_MINUTES, pickThreshold } from '../utils/marketForecast'

const percent = value => value.toFixed(1) + '%'

function explanation({ names, signals, pick, agree, odds, support, provider }) {
  const priceTeam = names[odds?.side]
  const supportTeam = names[support?.side]
  const supportShare = supportTeam && percent(support.shares[support.side])
  if (pick) {
    if (agree === 3) return `The odds and the provider both favour ${pick}, with ${supportShare} of market support behind them.`
    if (priceTeam === pick && supportTeam === pick) {
      const other = provider ? `The provider picks ${provider}.` : 'The provider has no pick.'
      return `${pick} lead on odds and hold ${supportShare} of support. ${other}`
    }
    if (priceTeam === pick) {
      const other = supportTeam ? `Support favours ${supportTeam}.` : support ? 'Support is closely split.' : 'Support data is incomplete.'
      return `The provider and the odds both favour ${pick}. ${other}`
    }
    const other = priceTeam ? `Odds favour ${priceTeam}.` : odds ? 'Odds are nearly even.' : 'No reliable odds pair is available.'
    return `${pick} have ${supportShare} of support and the provider’s pick. ${other}`
  }

  if (signals.length === 2) {
    if (!provider) return `Odds favour ${priceTeam}, while support favours ${supportTeam}. A provider pick would break the tie.`
    if (priceTeam) return `Odds favour ${priceTeam}, but the provider picks ${provider}. Either team needs ${SUPPORT_MIN}% support to lead.`
    return `${supportTeam} hold ${supportShare} of support, but the provider picks ${provider}. Odds implying at least ${ODDS_MIN}% for either side would break the tie.`
  }
  if (signals.length === 1) {
    if (priceTeam) return `Odds favour ${priceTeam}. A matching provider pick or ${SUPPORT_MIN}% support would confirm the lean.`
    if (supportTeam) return `${supportTeam} hold ${supportShare} of support. The odds or provider need to agree for a pick.`
    return `The provider picks ${provider}. That team needs ${SUPPORT_MIN}% support or an implied probability of ${ODDS_MIN}% to confirm the pick.`
  }
  if (odds || support) return 'No side has a clear lead. A pick needs two signals pointing to the same team.'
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

export function ForecastMethod() {
  return <div className="cr-method">
    <p>Two of three signals must favour the same team for a market pick. Agreement counts those signals. The Predicted winner card uses the league’s P&amp;L rule.</p>
    <ol>
      <li><b>Odds</b> · We divide each inverse back price by the sum of both inverse prices. A side needs at least {ODDS_MIN}%. If quotes are missing, both back trades must fall within {TRADE_MINUTES} minutes of the reading. We skip pairs whose implied total falls outside 90–110%.</li>
      <li><b>Support</b> · A side needs at least {SUPPORT_MIN}% of measured support. We use the first usable pair from true support, net support or back volume plus the opponent’s lay volume. Only one support measure counts.</li>
      <li><b>Provider</b> · The provider’s pick counts only when it names one of the two teams.</li>
    </ol>
    <p>Bet share, changes since the previous checkpoint and trap warnings add context only. Each saved reading uses the data available at that time.</p>
  </div>
}

export default function MarketSignals({ forecast, ended }) {
  if (forecast.unsupported) return <p className="cr-unsupported">A market pick needs two teams and no draw selection. You can still explore the recorded data below.</p>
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
        <p>{explanation(forecast)}</p>
        {watch && <p className="cr-watch"><Eye size={15} aria-hidden="true" />
          <span>If other signals hold, {pick} need at least <b>{watch.minimum}% {watch.label}</b> to keep the pick.</span>
        </p>}
      </div>
      {metrics.length > 0 && <div className="cr-chart" aria-label="Team comparison">
        <div className="cr-legend">{names.map(name => <strong key={name}>{name}</strong>)}</div>
        {metrics.map(metric => <ShareBar key={metric.label} metric={metric} names={names} />)}
      </div>}
    </div>
    {(change || trap || mismatch) && <div className="cr-notes">
      {change && <p><ArrowUpRight size={16} aria-hidden="true" /><span><b>{change.team}</b> gained <b>{change.points.toFixed(1)} percentage points</b> of support since {change.stage}.</span></p>}
      {trap && <p className="cr-caution"><TriangleAlert size={15} aria-hidden="true" />The provider flags {trap} trap risk.</p>}
      {mismatch && <p className="cr-caution"><TriangleAlert size={15} aria-hidden="true" />Trade sizes differ from reported volume. Trade-based signals were excluded.</p>}
    </div>}
  </>
}

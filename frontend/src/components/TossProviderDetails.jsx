import { ChevronDown, Clock3, Scale } from 'lucide-react'
import { finiteNumber } from '../utils/bookiePl'
import './TossProviderDetails.css'

const format = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 })
const text = value => typeof value === 'string' && value.trim() ? value.trim() : '—'
const amount = (value, suffix = '') => {
  const n = finiteNumber(value)
  return n == null ? '—' : format.format(n) + suffix
}

export default function TossProviderDetails({ reading }) {
  const { signals = {}, teams } = reading
  const prediction = signals.prediction
  const trap = signals.trap
  const items = [
    ['Bookie favourite', text(signals.bookieFavouriteOutcome)],
    ['Most betted team', text(signals.mostBettedTeam || signals.moreBettedTeam)],
    ['Risk team', text(signals.riskTeam)],
    ['Market trap', text(trap?.level ?? trap), trap?.reason],
    ['Support confidence', amount(signals.supportConfidence, '%')],
    ['Provider prediction', text(prediction?.prediction ?? prediction), prediction?.pattern],
  ]
  const details = [
    ['Support money', (_, key) => amount(reading.supportMetrics?.[key]?.supportMoney)],
    ['Support %', (_, key) => amount(reading.supportMetrics?.[key]?.support, '%')],
    ['True market load %', (_, key) => amount(reading.trueMarketLoad?.[key]?.supportPercentage, '%')],
    ['Average odds', i => amount(reading.syntheticSupport?.[i ? 'teamB' : 'teamA']?.averageOdds)],
    ['Average size', i => amount(reading.syntheticSupport?.[i ? 'teamB' : 'teamA']?.averageSize)],
    ['Back exposure', (_, key) => amount(reading.bookmakerExposure?.[key]?.backExposure)],
    ['Lay exposure', (_, key) => amount(reading.bookmakerExposure?.[key]?.layExposure)],
  ]
  const periods = [
    ['P&L', (_, key) => amount(reading.threeMinPnl?.[key])],
    ['Total bets', (_, key) => amount(reading.threeMinTotalBets?.[key])],
    ['Back volume', (_, key) => amount(reading.threeMinVolume?.[key]?.back)],
    ['Lay volume', (_, key) => amount(reading.threeMinVolume?.[key]?.lay)],
    ['Total volume', (_, key) => amount(reading.threeMinVolume?.[key]?.total)],
  ]
  const table = (label, rows) => <div className="cr-scroll">
    <table aria-label={label}>
      <thead><tr><th>{label}</th>{teams.map(t => <th key={t.name}>{t.name}</th>)}</tr></thead>
      <tbody>{rows.map(([name, value]) => <tr key={name}>
        <th scope="row">{name}</th>
        {teams.map((t, i) => <td key={t.name}>{value(i, 'team' + (i + 1))}</td>)}
      </tr>)}</tbody>
    </table>
  </div>
  return <>
    <section className="cr-toss-provider" aria-label="Provider signals">
      <h4>Provider signals</h4>
      <dl>{items.map(([label, value, note]) => <div key={label}>
        <dt>{label}</dt><dd>{value}</dd>
        {typeof note === 'string' && note && <dd className="cr-toss-note">{note}</dd>}
      </div>)}</dl>
      {typeof prediction?.reason === 'string' && <p>{prediction.reason}</p>}
    </section>
    <details className="cr-more">
      <summary><Scale size={16} aria-hidden="true" />Support and exposure<ChevronDown size={16} aria-hidden="true" /></summary>
      {table('Metric', details)}
    </details>
    <details className="cr-more">
      <summary><Clock3 size={16} aria-hidden="true" />3-minute data<ChevronDown size={16} aria-hidden="true" /></summary>
      {table('Provider reading', periods)}
      <p>A dash means the provider has not reported that value for this reading.</p>
    </details>
  </>
}

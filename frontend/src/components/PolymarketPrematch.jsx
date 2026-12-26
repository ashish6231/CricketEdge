import { useEffect, useRef, useState } from 'react'
import { Activity, ArrowUpRight, Trophy } from 'lucide-react'
import { useMarketBranding } from '../lib/marketBranding'
import { CRICKET_CHECKPOINTS } from '../../../server/shared/polymarketPrematch.mjs'
import study from '../utils/polymarketStudy.json'
import { amount, percent, price, stamp, title, signalLabels, skipLabels } from '../utils/polymarketDisplay'

const rate = ({ hits, n }) => n ? percent(100 * hits / n) : '—'
const metrics = {
  favourite: 'Price favourite', strong: 'Favourite at 60% or more', weaker: 'Favourite below 60%',
  rising: 'Largest price rise', shares: 'More shares traded', buys: 'More BUY shares', net: 'Higher net BUY',
}

function TimingReview({ timing }) {
  const { all, validation, bands } = timing
  const last = all.slots.at(-1)
  const test = validation?.slots.at(-1)
  return <div className="poly-audit">
    <h3>How early did the pick improve?</h3>
    <div className="poly-bands poly-times">
      {[{ seconds: -300, hits: all.before }, ...all.slots].map(t => <div key={t.seconds}
        className={t.seconds === timing.selection?.earliest ? 'is-strong' : ''}>
        <b>{t.seconds < 0 ? 'Pre-match' : '+' + t.seconds / 60 + ' min'}</b>
        <strong>{rate({ hits: t.hits, n: all.n })}</strong>
        <span>{t.hits}/{all.n} correct</span>
      </div>)}
    </div>
    <p>Same {all.n} matches at every cutoff. At +{last.seconds / 60} minutes, {last.gained} misses became hits and {last.lost} hits became misses.
      {' '}{all.n - last.paired} kept the pre-match pick because there was no clear update.</p>
    <p><b>Close calls</b> went from {bands.close.before} to {bands.close.after} correct in {bands.close.n} matches.
      {' '}Strong picks went from {bands.strong.before} to {bands.strong.after} in {bands.strong.n}.</p>
    {timing.selection && <p>Checked every 30 seconds for 30 minutes. The earliest time within one percentage point of the best development score was +{timing.selection.earliest / 60} min.</p>}
    {test && <p>On {validation.n} separate matches the score moved from {validation.before} to {test.hits} correct. The best time may vary by league.</p>}
  </div>
}

function CricketAudit({ sample }) {
  const { all, bands, noPick, predictions, validation } = sample
  return <div className="poly-audit">
    <div className="poly-audit-head">
      <h3>Pre-match · Strong predictions and market leans</h3>
      <span>{all.n - all.hits} misses · {sample.resolved - all.n} no picks · {sample.total - sample.resolved} unsettled</span>
    </div>
    <div className="poly-bands">
      {Object.entries(bands).filter(([, item]) => item.n).map(([key, item]) =>
        <div key={key} className={'is-' + key}>
          <b>{signalLabels[key]}</b><strong>{rate(item)}</strong>
          <span>{item.hits}/{item.n} correct · {item.n - item.hits} misses</span>
        </div>)}
    </div>
    <p>Only {predictions.n} of {all.n} picks met the strong criteria. The remaining {all.n - predictions.n} are market leans.
      {' '}Strong picks need at least 70% in both the full history and the last five trades, with no conflicting recent price.</p>
    {validation?.all.n > 0 && <p><b>Separate historical sample</b> · {validation.predictions.hits}/{validation.predictions.n} strong predictions correct
      and {validation.all.hits}/{validation.all.n} correct across all picks.
      {' '}Switching teams on late price disagreements corrected {validation.switchTest.fixed} and spoiled {validation.switchTest.lost} picks in a separate test.</p>}
    {!!Object.keys(noPick).length && <p><b>No pick</b> · {Object.entries(noPick).map(([key, n]) => skipLabels[key] + ' ' + n).join(' · ')}</p>}
    {sample.misses?.length > 0 && <MissReview misses={sample.misses} />}
  </div>
}

function MissReview({ misses }) {
  const { source } = useMarketBranding()
  const [query, setQuery] = useState('')
  const [band, setBand] = useState('')
  const [limit, setLimit] = useState(6)
  const term = query.trim().toLowerCase()
  const matches = misses.filter(m => (!band || band === m.band)
    && [m.pick, m.winner, m.league].some(value => value.toLowerCase().includes(term))).reverse()
  return <details className="poly-leagues poly-miss-review">
    <summary>Review {misses.length} missed picks</summary>
    <div className="poly-miss-filter">
      <input type="search" placeholder="Find team or league" aria-label="Find team or league in missed picks"
        value={query} onChange={e => { setQuery(e.target.value); setLimit(6) }} />
      <select aria-label="Filter missed picks by signal" value={band} onChange={e => { setBand(e.target.value); setLimit(6) }}>
        <option value="">All signals</option>
        {Object.entries(signalLabels).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select>
    </div>
    <p aria-live="polite">Showing {Math.min(limit, matches.length)} of {matches.length} misses</p>
    {matches.slice(0, limit).map(m => <article key={m.slug}>
      <div>
        <span>{stamp(m.start)} · {m.league}</span>
        <div><b>{signalLabels[m.band]}</b> · Picked {m.pick} · <strong>{m.winner} won</strong></div>
        <span>Winner at {percent(m.probability)}{m.change != null && ' (' + (m.change > 0 ? '+' : '') + amount(m.change) + ' pts)'}
          {m.shares && ' · Led in shares'}{m.net && ' · Led in net BUY'}</span>
        {m.opening && <div className="poly-miss-updates">{m.opening.map((pick, i) => <b key={i}>
          +{CRICKET_CHECKPOINTS[i] / 60} min {pick ? pick === m.winner ? 'Hit' : 'Miss' : '—'}
        </b>)}</div>}
      </div>
      {source && <a href={'https://polymarket.com/event/' + encodeURIComponent(m.slug)} target="_blank" rel="noopener noreferrer"
        aria-label={'Open ' + m.slug + ' on ' + source}><ArrowUpRight size={17} /></a>}
    </article>)}
    {matches.length > limit && <button type="button" onClick={() => setLimit(n => n + 12)}>Show more misses</button>}
  </details>
}

export function Study({ sport }) {
  const { source } = useMarketBranding()
  const sample = study[sport]
  if (!sample) return null
  const { favourite, strong } = sample.factors
  const { sameMatches, winnerChange, toss, softened, strengthened } = sample
  const data = { ...sample.factors, weaker: sample.weaker }
  return <details className="poly-study">
    <summary><Activity size={16} /><strong>{title(sport)} {sample.timing ? 'prediction backtest' : 'pre-match backtest'}</strong>
      <span>{sample.timing ? <>Pre {rate({ hits: sample.timing.all.before, n: sample.timing.all.n })} · +{sample.timing.all.slots.at(-1).seconds / 60} min {rate({ hits: sample.timing.all.slots.at(-1).hits, n: sample.timing.all.n })}</> :
        sample.bands ? <>All {sample.all.hits}/{sample.all.n} · {rate(sample.all)} &nbsp; Strong {sample.predictions.hits}/{sample.predictions.n} · {rate(sample.predictions)}</> :
        <>{favourite.hits}/{favourite.n} favourites won · {rate(favourite)}</>}</span>
    </summary>
    {sample.timing && <TimingReview timing={sample.timing} />}
    {sample.bands && <CricketAudit sample={sample} />}
    <div className="poly-study-body">
      <div>
        <h3>{rate(strong)} of favourites priced at 60% or higher won</h3>
        <p>{sample.total} fixtures reviewed · {sample.resolved} settled · {favourite.n} clear picks.
          {' '}{source || 'Market'} snapshot from {stamp(sample.checkedAt)}. Results are descriptive and include historical replays.</p>
        <div className="poly-study-rows">
          {Object.entries(metrics).map(([key, label]) => <div key={key}>
            <span>{label}</span><b>{data[key].hits}/{data[key].n}</b>
            <span className="poly-track"><i style={{ width: rate(data[key]) }} /></span>
            <strong>{rate(data[key])}</strong>
          </div>)}
        </div>
      </div>
      <div>
        <h3>What did the winners have in common?</h3>
        <p>Of {winnerChange.n} winners with enough early and late trades, {winnerChange.down} fell in price, {winnerChange.up} rose and {winnerChange.n - winnerChange.up - winnerChange.down} were unchanged. {toss && 'The toss winner also won the match in ' + toss.hits + ' of ' + toss.n + ' settled pairs.'}</p>
        <p><b>Two-way favourites still priced at 60% or more</b> won {softened.hits}/{softened.n} when their price fell and {strengthened.hits}/{strengthened.n} when it rose. This small subgroup was identified after reviewing results.</p>
        <h4>Same {sameMatches.n} matches at every cutoff</h4>
        <div className="poly-window">{[60, 30, 15, 5].map(t => <div key={t}><small>−{t} min</small><b>{sameMatches.hits[t]}/{sameMatches.n}</b></div>)}</div>
        <p>Each row uses only matches with a reading for that factor. Prices use the last five trades. BUY and net BUY compare two-outcome contracts. Price moves compare the first and last five trades.</p>
        <p>These are market patterns. They cannot establish what caused a win.</p>
      </div>
    </div>
    <details className="poly-leagues">
      <summary>{sample.bands ? 'Pre-match picks' : 'Favourite results'} by league · {sample.leagues.length} leagues</summary>
      <div className="poly-table-wrap"><table aria-label="Backtest by league">
        <thead><tr><th>League</th><th>Correct</th><th>Picks</th><th>Hit rate</th></tr></thead>
        <tbody>{sample.leagues.map(item => <tr key={item.league}>
          <th>{item.league}</th><td>{item.hits}</td><td>{item.n}</td><td>{rate(item)}</td>
        </tr>)}</tbody>
      </table></div>
    </details>
  </details>
}

function Checkpoints({ pre, opening, active, onSelect, winner }) {
  const grid = useRef(null)
  const latest = opening.findLast(item => !item.provisional)
  useEffect(() => {
    // Keep the latest update in view without moving the surrounding page.
    grid.current.scrollTop = grid.current.scrollHeight
  }, [latest?.seconds])
  return <div className="poly-timeline">
    <div className="poly-timeline-head">
      <span>Prediction history · Every 10 min from match start</span>
      {opening.length > 3 && <div>
        <button type="button" onClick={() => { grid.current.scrollTop = 0; onSelect(pre) }}>Pre-match</button>
        <button type="button" onClick={() => { grid.current.scrollTop = grid.current.scrollHeight; onSelect(latest) }}>Latest</button>
      </div>}
    </div>
    <div className="poly-checkpoints" ref={grid} role="group" aria-label="Compare predictions">
      {[pre, ...opening].map(item => {
        const pending = item !== pre && item.provisional
        return <button key={item.seconds ?? 'pre'} type="button" disabled={pending}
          aria-pressed={active === item} onClick={() => onSelect(item)}>
          <small>{item === pre ? 'Pre · −5 min' : '+' + item.seconds / 60 + ' min'}</small>
          <b>{pending ? stamp(item.cutoff, true) : item.pick || 'No pick'}</b>
          {pending && <span>Next update</span>}
          {item.pick && <span>{percent(item.probability)}{winner && (item.pick === winner ? ' · Hit' : ' · Miss')}</span>}
        </button>
      })}
    </div>
  </div>
}

function OpeningRead({ pre, replay }) {
  const earlier = pre.rows?.find(row => row.name === replay.pick)
  const delta = earlier ? replay.probability - earlier.probability : null
  return <p>{pre.pick ? pre.pick === replay.pick ? 'Pre-match pick held' : 'Pick changed from ' + pre.pick : 'First pick since the pre-match cutoff'}
    {delta != null && <> · {delta > 0 ? '+' : ''}{amount(delta)} pts since pre-match</>}
    {' '}· {amount(replay.openingTrades)} trades since start</p>
}

export function Prediction({ market, history, toss }) {
  const { source, message } = useMarketBranding()
  const { replay: pre, opening, windows, retry, error } = history
  const [review, setReview] = useState(null)
  const latest = opening?.findLast(item => !item.provisional)
  const selected = review && review.at === latest?.seconds
    ? review.seconds == null ? pre : opening?.find(item => item.seconds === review.seconds)
    : null
  const replay = selected || (latest?.pick ? latest : pre)
  const inPlay = replay?.seconds != null
  const { winner } = market.analysis
  const lean = pre?.signal && !pre.signal.prediction
  const label = inPlay ? 'Predicted winner · +' + replay.seconds / 60 + ' min'
    : toss ? 'Pre-toss estimate' : lean ? 'Pre-match lean' : 'Pre-match prediction'
  const pick = replay?.pick
  const verdict = pick && winner ? (winner === pick ? 'Hit' : 'Miss') : null
  const resultLabel = toss ? 'Toss result' : 'Actual winner'
  const hasResult = winner || (!toss && market.state === 'finished')
  return <>
    <section className="poly-replay" aria-label={label}>
      <div>
        <small><Trophy size={14} />{label}{replay?.provisional ? ' · Provisional' : hasResult && ' · Replay'}
          {!inPlay && replay?.signal && <span className={'poly-verdict is-' + replay.signal.band}>{signalLabels[replay.signal.band]}</span>}
        </small>
        <h2>{pick || (error ? 'History unavailable' : replay ? 'No clear pick' : 'Reading trades…')}</h2>
        {pick && <p>{percent(replay.probability)} implied · {amount(replay.gap)} pts ahead</p>}
        {inPlay && pick && <OpeningRead pre={pre} replay={replay} />}
        {!inPlay && replay?.signal && !replay.grouped && <SignalRead replay={replay} />}
        {!inPlay && latest && !latest.pick && <p>+{latest.seconds / 60} min · {message(latest.reason)}</p>}
        {replay?.reason && <p>{message(replay.reason)}</p>}
        {error && <button type="button" onClick={retry}>Retry history</button>}
        {replay?.asOf && <p>{replay.provisional ? 'As of' : 'Cutoff'} {stamp(replay.asOf)} · {inPlay
          ? replay.seconds / 60 + ' min after scheduled start'
          : replay.minutes + ' min before start' + (replay.provisional ? ' at lock' : '')}</p>}
      </div>
      {hasResult && <div className="poly-result">
        <small>{resultLabel}{verdict && <span className={'poly-verdict is-' + verdict.toLowerCase()}>{verdict}</span>}</small>
        <h2>{winner || 'Unconfirmed'}</h2>
        <p>{source || 'Market'} settlement</p>
      </div>}
      {!!opening?.length && pre && <Checkpoints pre={pre} opening={opening} active={replay} winner={winner}
        onSelect={item => setReview(item === latest && item.pick ? null : { at: latest?.seconds, seconds: item.seconds })} />}
    </section>
    {replay?.rows && <section className="match-v2-card poly-evidence">
      <header className="match-v2-section-head">
        <h2>{inPlay ? 'Factors through +' + replay.seconds / 60 + ' min' : 'Pre-match factors'}</h2>
        <span>{amount(replay.totalTrades)} trades before cutoff</span>
      </header>
      <div className="poly-table-wrap">
        <table aria-label={inPlay ? 'Opening factors' : 'Pre-match factors'}>
          <thead><tr><th>Outcome</th><th>Implied</th><th>Odds</th><th>{inPlay ? 'From first 5 trades' : 'Change'}</th><th>Shares</th>
            {!replay.grouped && <><th>BUY</th><th>SELL</th><th>Net BUY</th></>}
          </tr></thead>
          <tbody>{replay.rows.map(r => <tr key={r.name}>
            <th>{r.name}</th><td><b>{percent(r.probability)}</b></td><td>{price(100 / r.probability)}</td>
            <td>{r.change == null ? '—' : (r.change > 0 ? '+' : '') + amount(r.change) + ' pts'}</td>
            <td>{amount(r.shares)}</td>
            {!replay.grouped && <><td className="poly-buy">{amount(r.buy)}</td><td className="poly-sell">{amount(r.sell)}</td><td>{amount(r.net)}</td></>}
          </tr>)}</tbody>
        </table>
      </div>
      {!inPlay && windows?.length > 0 && <div className="poly-window">
        {windows.map(w => <div key={w.minutes}><small>−{w.minutes} min</small><b>{w.pick || 'No pick'}</b>
          {w.pick && <span>{percent(w.probability)}</span>}</div>)}
      </div>}
      {winner && <WinnerFactors winner={winner} replay={replay} />}
      <details>
        <summary>How this estimate was made</summary>
        <p>Historical replays use only trades before the listed cutoff. Each contract needs five trades and a reading within the preceding hour.
          The median of the last five prices gives each outcome’s implied chance after normalization. The leader needs a two-point gap.
          Price change compares separate first and last sets of five trades. Volume and BUY activity are comparisons only.
          {opening && ' In-play predictions use pre-match trades and require at least one trade per contract between the scheduled start and the cutoff. Without a clear update, the pre-match pick remains the reference. Later trades and results never enter these readings.'}
          {!inPlay && replay.signal && !replay.grouped && ' A strong cricket prediction needs at least 70% in both the full history and the last five trades, with separate opening and closing groups. The latest timestamp and the last 30 minutes must not favour the opponent. The 30-minute reading needs five trades. Other leads remain visible as leans.'}
          {replay.grouped && ' For three-way matches the share counts include both Yes and No for each contract.'}
          {toss && ' Toss time is not supplied. We use one hour before the scheduled match as a proxy. A fair toss is random.'}</p>
      </details>
    </section>}
  </>
}

function SignalRead({ replay }) {
  const { signal, factors, rows } = replay
  const { history, latest, recent, band } = signal
  const leader = rows.find(row => row.name === factors.favourite)
  const contrary = latest < 50 ? 'latest price' : recent != null && recent < 50 ? '30-minute median' : history < 50 ? 'full median' : null
  const reason = contrary ? 'The ' + contrary + ' favoured the other team.'
    : band === 'strong' ? 'Both medians cleared the 70% threshold.'
      : leader.change == null ? 'Too few separate trades to confirm the trend.'
        : band === 'close' ? 'The favourite was below 60%.' : 'Only a moderate lead across the two medians.'
  return <><p>{reason}</p><p>Full median {percent(history)} · Last 30 min {percent(recent)} · Latest {percent(latest)}</p></>
}

function WinnerFactors({ winner, replay }) {
  const row = replay.rows.find(r => r.name === winner)
  if (!row) return null
  const favourite = replay.factors.favourite ?? replay.pick
  const facts = [favourite ? favourite === winner ? 'was the price favourite' : 'was behind the favourite at cutoff' : 'had no clear price advantage']
  if (row.change) facts.push((row.change > 0 ? 'rose ' : 'fell ') + amount(Math.abs(row.change)) + ' points')
  if (replay.factors.shares) facts.push(replay.factors.shares === winner ? 'led in traded shares' : 'trailed in traded shares')
  const missed = replay.signal && replay.pick !== winner
  return <p className="poly-read">{missed && <><b>Miss review</b> · </>}<b>{winner}</b> {facts.join(' · ')}.
    {missed && <> The winner was priced at {percent(row.probability)}. {replay.seconds == null && replay.signal.band === 'strong'
        ? 'The winner beat a sustained favourite.' : 'The price lead did not hold.'}</>}
  </p>
}

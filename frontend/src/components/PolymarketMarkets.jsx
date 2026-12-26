import { useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { useMarketBranding } from '../lib/marketBranding'
import { cents, money, price, percent, stamp, title, teamIndex } from '../utils/polymarketDisplay'
import PolymarketActivity from './PolymarketActivity'
import { usePrematch } from '../utils/usePolymarketPrematch'
import { Prediction, Study } from './PolymarketPrematch'

function MarketOverview({ market, teams, status }) {
  return <section className="match-v2-card">
    <header className="match-v2-section-head">
      <h2>{market.analysis.winner ? 'Settled market' : 'Market overview'}</h2>
      <span>{status} · <strong>{money(market.matched)}</strong>{market.partial && market.matched != null ? '+ reported' : ''} volume</span>
    </header>
    <div className={'match-market-cards' + (market.outcomes.length === 3 ? ' has-three' : '')}>
      {market.outcomes.map(row => {
        const index = teamIndex(row, teams)
        return <article key={row.name} className={'match-market-team team-' + index}>
          <header className="match-market-team-name">
            <span>{row.name.split(/\s+/).map(word => word[0]).join('').slice(0, 2).toUpperCase()}</span><h3>{row.name}</h3>
          </header>
          <div className="match-market-team-stats has-three">
            <div className="is-back"><small>Odds</small><strong>{price(row.odds)}</strong></div>
            <div><small>Price</small><strong>{cents(row.price)}</strong></div>
            <div><small>{market.analysis.winner ? 'Result' : 'Implied'}</small><strong>{market.analysis.winner
              ? market.analysis.winner === row.name ? 'Won' : 'Lost' : percent(row.probability)}</strong></div>
          </div>
          <div className="match-market-team-bar"><span className={'poly-team-' + index} style={{ width: (row.probability ?? 0) + '%' }} /></div>
        </article>
      })}
    </div>
  </section>
}

function Contracts({ group, market, selected, onSelect }) {
  if (market?.binary) return <div className="poly-contracts">
    <strong>Contract</strong>
    <div className="poly-switch" role="group" aria-label="Match contract">
      {group.map(item => <button type="button" key={item.id} aria-pressed={item === selected}
        onClick={() => onSelect(item.id)}>{item.contract}</button>)}
    </div>
  </div>
  if (market) return null
  return <section className="match-v2-card">
    <div className="match-v2-section-head">
      <h2>{selected.kind === 'session' ? 'Innings lines' : 'Other markets'}</h2>
      <span>Select a market for trades and depth</span>
    </div>
    <div className="poly-lines">
      {group.map(item => <button className="poly-line" type="button" key={item.id} aria-pressed={item === selected}
        onClick={() => onSelect(item.id)}>
        <strong>{item.name}</strong>
        {item.runners.map(r => <span key={r.name}>{r.name} <b>{cents(r.price)} · {price(r.odds)}</b></span>)}
        <small>{item.status} · {money(item.volume)} volume</small>
      </button>)}
    </div>
  </section>
}

export default function PolymarketMarkets({ data, sport, view = 'match' }) {
  const { source } = useMarketBranding()
  const { markets, summary } = data
  const history = usePrematch(sport, data, view)
  const [contractId, setContractId] = useState('')
  const group = markets.filter(market => market.kind === view)
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
  const selected = group.find(m => m.id === contractId) || group[0]
  const market = view === 'toss' ? summary.toss : view === 'match' ? summary : null
  return <div className="poly-detail">
    <header className="match-page-heading">
      <div><span className="match-eyebrow">{summary.league}</span>
        <h1>{summary.teams[0]} <span>vs</span> {summary.teams[1]}</h1></div>
      <div className="match-schedule">{title(summary.state)} · {stamp(summary.start)}
        {summary.score && <strong> · {summary.score} {summary.period}</strong>}
      </div>
    </header>
    <div className="match-v2-shell">
      {!selected ? <p className="poly-empty">{source || 'The feed'} hasn’t supplied {view === 'other' ? 'additional markets' : 'a ' + view + ' market'} for this match.</p> : <>
        {market && <>
          <Prediction market={market} history={history} toss={view === 'toss'} />
          {view === 'match' && <Study sport={sport} />}
          <MarketOverview market={market} teams={summary.teams} status={selected.status} />
        </>}
        <Contracts group={group} selected={selected} market={market} onSelect={setContractId} />
        <div className="poly-contract-meta">
          <strong>{market?.binary ? selected.contract + ' · Yes / No' : selected.name}</strong>
          {selected.liquidity != null && <span>{money(selected.liquidity)} liquidity</span>}
          {selected.spread != null && selected.status === 'Open' && <span>{cents(selected.spread)} spread</span>}
          {source && <a href={'https://polymarket.com/event/' + encodeURIComponent(summary.slug)} target="_blank" rel="noopener noreferrer">
            {source} <ArrowUpRight size={13} />
          </a>}
        </div>
        <PolymarketActivity key={selected.id} sport={sport} summary={summary} market={market} contract={selected}
          before={history.before?.[selected.id]} />
      </>}
    </div>
  </div>
}

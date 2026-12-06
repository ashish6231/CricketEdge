import { ChevronRight } from 'lucide-react'
import { getTossMarketSummary } from '../../../server/utils/tossMarketSummary.mjs'
import { formatTossAmount as marketAmount, formatTossMoney } from '../utils/tossMarketDisplay'
import { getRealTossWinner } from '../utils/tossMarketStatus'

export default function TossMarketCard({match,onOpen,isLive=false,isEnded=false,startLabel='',countdown,cardId}) {
  const market=match.tossLoad || getTossMarketSummary(match.snapshot,match)
  const teams=[market.team1,market.team2]
  const realTossWinner = isEnded ? getRealTossWinner(match, teams.map(team => team.name)) : null
  const hasMarketData = teams.some(team => team.money != null || team.odds != null)
  return (
    <article id={cardId} className="toss-exchange-card fc-card" role="link" tabIndex={0}
      aria-label={`Open ${match.matchName} toss market`} onClick={onOpen}
      onKeyDown={event=>{if(event.target===event.currentTarget && (event.key==='Enter' || event.key===' ')){event.preventDefault();onOpen?.()}}}>
      <div className="fc-head">
        <div className="fc-meta">
          <span className="match-league">{match.competitionName || 'Toss market'}</span>
          <span className="match-schedule" title={startLabel}>{!isLive && !isEnded && countdown ? `In ${countdown}` : startLabel}</span>
        </div>
        <span className={`match-status toss-status-pill ${isLive ? 'is-live' : isEnded ? 'is-completed' : 'is-upcoming'}`}>
          {isLive && <span className="status-dot" />}{isLive ? 'Live' : isEnded ? 'Completed' : 'Upcoming'}
        </span>
      </div>

      <div className="fc-rows" aria-live="polite">
        {teams.map((team, index) => (
          <div className="fc-row" key={`${index}-${team.name}`}>
            <div className="fc-team">
              <span className={`fc-dot ${index === 0 ? 'is-t1' : 'is-t2'}`} aria-hidden="true" />
              <strong className="fc-name">{team.name}</strong>
              {team.money != null && <span className="fc-score" title={`${team.name} matched volume`}>{formatTossMoney(team.money)} matched</span>}
            </div>
            <div className="fc-quote">
              <span className="fc-odds" title={`${team.name} toss odds`}>{team.odds == null ? '—' : Number(team.odds).toFixed(2)}</span>
              {team.liquidity != null && <small title={`${team.name} available liquidity ${formatTossMoney(team.liquidity)}`}>€{marketAmount(team.liquidity)} available</small>}
            </div>
          </div>
        ))}
      </div>

      <div className="match-card-bottom fc-foot">
        <span className="fc-foot-left">
          {market.totalMatched == null
            ? (hasMarketData ? 'Matched total unavailable' : 'Waiting for market data')
            : <span title={formatTossMoney(market.totalMatched)}>€{marketAmount(market.totalMatched)} matched</span>}
          {realTossWinner && <span className="fc-winner">Toss winner <strong>{realTossWinner}</strong></span>}
        </span>
        <span className="fc-foot-right"><span className="fc-open-txt">View toss</span><ChevronRight size={14} aria-hidden="true" /></span>
      </div>
    </article>
  )
}

import React from 'react'
import { orderCrexTeamsByInnings } from '../utils/crexScore'

/**
 * Clean HTML formatting tags from string
 */
function stripHtml(str) {
  if (!str) return ''
  return str
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/<[^>]*>?/gm, '')
    .trim()
}

/**
 * Pad single digit numbers to two digits (e.g. 4 -> "04", 5 -> "05")
 */
export function formatRateBox(val) {
  if (val === null || val === undefined || val === '' || val === '—') return '—'
  const str = String(val).trim()
  const num = Number(str)
  if (!isNaN(num) && Number.isInteger(num)) {
    return str.padStart(2, '0')
  }
  if (/^\d$/.test(str)) {
    return '0' + str
  }
  return str
}

function resolveRateDisplay(rateVal, decimalVal) {
  if (rateVal !== null && rateVal !== undefined && rateVal !== '' && rateVal !== '—') {
    return formatRateBox(rateVal)
  }
  const dec = Number(decimalVal)
  if (Number.isFinite(dec) && dec > 1) {
    if (dec < 2) {
      return formatRateBox(Math.round((dec - 1) * 100))
    }
    return dec.toFixed(2)
  }
  return '—'
}

/**
 * Brown cricket ball icon with diagonal stitched seam as per user reference
 */
export function CricketBallIcon({ size = 15, className = '' }) {
  return (
    <span
      className={`inline-flex items-center justify-center flex-shrink-0 ${className}`}
      style={{ width: size, height: size }}
      title="Live Rate"
    >
      <svg
        viewBox="0 0 20 20"
        width={size}
        height={size}
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="overflow-visible drop-shadow-sm"
      >
        <circle cx="10" cy="10" r="9.5" fill="#9c4a16" />
        <line
          x1="3.5"
          y1="16.5"
          x2="16.5"
          y2="3.5"
          stroke="#ffffff"
          strokeWidth="1.3"
          strokeDasharray="1.8 1.2"
        />
        <line
          x1="4.5"
          y1="15.5"
          x2="15.5"
          y2="4.5"
          stroke="#fde68a"
          strokeWidth="0.5"
          strokeDasharray="1.8 1.2"
          opacity="0.8"
        />
      </svg>
    </span>
  )
}

/**
 * Theme-aware live rate widget:
 * [Team Name] [Cricket Ball Icon]    [ Back ]  [ Lay ]
 */
export function MarketRateDisplay({
  team,
  rate,
  rate2,
  back = null,
  lay = null,
  size = 'md',
  className = '',
}) {
  const hasRate = (rate !== null && rate !== undefined && rate !== '') ||
    (rate2 !== null && rate2 !== undefined && rate2 !== '') ||
    (back !== null && back !== undefined && back !== '') ||
    (lay !== null && lay !== undefined && lay !== '')
  if (!hasRate && !team) return null

  const backBox = resolveRateDisplay(rate, back)
  const laySource = rate2 != null && rate2 !== '' ? rate2 : rate
  const layBox = resolveRateDisplay(laySource, lay ?? back)

  return (
    <div className={`crex-rate-widget is-${size} ${className}`}>
      <div className="crex-rate-widget-team">
        <CricketBallIcon size={size === 'sm' ? 13 : size === 'lg' ? 17 : 15} />
        {team && <span className="crex-rate-widget-name">{team}</span>}
      </div>

      <div className="crex-rate-widget-boxes">
        <span className="crex-rate-widget-box is-back">
          <small>Back</small>
          <strong>{backBox}</strong>
        </span>
        <span className="crex-rate-widget-box is-lay">
          <small>Lay</small>
          <strong>{layBox}</strong>
        </span>
      </div>
    </div>
  )
}

/**
 * Format CREX outcome text (e.g. 'Caught Out', 'Over', 'Ball', '4', '6', '1', '2', 'Dot Ball')
 */
export function formatCrexOutcome(val, isRunning = false) {
  if (isRunning) return 'Ball'
  if (val === null || val === undefined || val === '' || val === '—') return 'Ball'
  const str = String(val).trim()

  // Match completion or stoppage
  if (/(won by|won the|match drawn|match tied|no result|innings break|concluded)/i.test(str)) {
    return 'Wicket'
  }
  // Toss or non-delivery phrases should never appear as delivery outcome
  if (/opt to|chose to|elected to|won toss|toss|yet to begin/i.test(str)) {
    return 'Ball'
  }

  if (/^over$/i.test(str)) return 'Over'
  if (/^ball/i.test(str)) return 'Ball'

  // Dismissals
  if (/^caught out/i.test(str)) return 'Caught Out'
  if (/^bowled/i.test(str)) return 'Bowled'
  if (/^lbw/i.test(str)) return 'LBW'
  if (/^run out/i.test(str)) return 'Run Out'
  if (/^stumped/i.test(str)) return 'Stumped'
  if (/^w$/i.test(str) || /^wicket/i.test(str) || /^out$/i.test(str)) return 'Wicket'

  // Boundaries
  if (/^four$/i.test(str) || str === '4') return '4'
  if (/^six$/i.test(str) || str === '6') return '6'

  // Extras
  if (/^wide/i.test(str) || /^wd/i.test(str) || /^\d*wd$/i.test(str)) return 'Wide'
  if (/^no ball/i.test(str) || /^nb/i.test(str) || /^\d*nb$/i.test(str)) return 'No Ball'
  if (/^leg bye/i.test(str) || /^lb/i.test(str) || /lb$/i.test(str)) return 'Leg Bye'
  if (/^bye/i.test(str) || /^b$/i.test(str)) return 'Bye'

  // Dots & Running Runs
  if (str === '0' || /^dot/i.test(str)) return 'Dot Ball'
  if (str === '1' || /^1\s*run/i.test(str) || /^single/i.test(str)) return '1 Run'
  if (str === '2' || /^2\s*runs/i.test(str) || /^double/i.test(str)) return '2 Runs'
  if (str === '3' || /^3\s*runs/i.test(str) || /^triple/i.test(str)) return '3 Runs'
  if (str === '5' || /^5\s*runs/i.test(str)) return '5 Runs'
  if (str === '7' || /^7\s*runs/i.test(str)) return '7 Runs'

  return str
}

/**
 * Real-time Running Ball Outcome Badge (Light & Dark theme aware)
 */
export function RunningBallBadge({ runningBall, size = 'md', className = '' }) {
  if (!runningBall) return null

  let rawOutcome = typeof runningBall === 'object'
    ? (runningBall.outcomeText || runningBall.status || runningBall.runs || '')
    : String(runningBall)
  if (/opt to|chose to|elected to|won toss|toss|yet to begin/i.test(String(rawOutcome))) {
    const balls = runningBall?.currentOverBalls || []
    rawOutcome = balls.length > 0 ? balls[balls.length - 1] : 'Ball'
  }
  const outcomeStr = String(rawOutcome).trim()
  if (!outcomeStr || outcomeStr === '—') return null

  const isRunning = typeof runningBall === 'object' && (runningBall.isRunning || /^ball/i.test(outcomeStr))
  const displayText = formatCrexOutcome(outcomeStr, isRunning)
  const isWicket = !isRunning && (outcomeStr === 'W' || outcomeStr === 'w' || /wicket|caught|bowled|lbw|run out|stumped/i.test(outcomeStr))
  const isSix = !isRunning && (outcomeStr === '6' || /^six$/i.test(outcomeStr))
  const isFour = !isRunning && (outcomeStr === '4' || /^four$/i.test(outcomeStr))
  const tone = isRunning ? 'running' : isWicket ? 'wicket' : isSix ? 'six' : isFour ? 'four' : 'normal'

  return (
    <div
      className={`crex-running-badge is-${size} is-${tone} ${className}`}
      title={`Live Delivery: ${displayText}`}
    >
      {isRunning && <span className="crex-running-dot" />}
      <span>{displayText}</span>
    </div>
  )
}

/**
 * Top Scorecard Hero Banner for MatchDetail
 */
export function CrexScorecardBanner({ crexData, t1, t2, matchInPlay = false }) {
  if (!crexData) return null

  const sc = crexData.scorecard || {}
  const co = crexData.odds || {}
  const runningBall = crexData.runningBall || sc.runningBall || null

  // Only mark completed if we have a full scorecard (has team scores or batters) — prevents
  // stale lightweight crex from match list triggering false "completed" flash on live matches
  const hasFullScorecard = Boolean(sc.team1 || sc.team2 || sc.batters?.length > 0 || sc.bowler)
  // If the match is known to be in-play from Betfair data, never show completed
  const isCompleted = !matchInPlay && hasFullScorecard && (
    sc.status === 'completed' || crexData.status === 'completed' ||
    /won by|won the|match drawn|tied|no result/i.test(sc.statusEquation || sc.matchResult || '')
  )
  const isLive = matchInPlay || (!isCompleted && (sc.status === 'live' || crexData.status === 'live'))
  const matchResultText = sc.matchResult || sc.statusEquation || crexData.statusText || 'Match Completed'

  const hasOdds = (co?.rate !== null && co?.rate !== undefined && co?.rate !== '') ||
                  (co?.rate2 !== null && co?.rate2 !== undefined && co?.rate2 !== '') ||
                  (co?.back !== null && co?.back !== undefined && co?.back !== '') ||
                  (co?.lay !== null && co?.lay !== undefined && co?.lay !== '')
  const decimalFromRate = value => {
    const rate = Number(value)
    return Number.isFinite(rate) && rate > 0 ? (1 + rate / 100).toFixed(2) : null
  }
  const decimalBack = co.back || decimalFromRate(co.rate)
  const decimalLay = co.lay || decimalFromRate(co.rate2 != null && co.rate2 !== '' ? co.rate2 : co.rate)
  const backBoxDisplay = resolveRateDisplay(co.rate, co.back)
  const layBoxDisplay = resolveRateDisplay(co.rate2 != null && co.rate2 !== '' ? co.rate2 : co.rate, co.lay ?? co.back)

  // Active over balls: prioritize currentOverBalls, fallback to latest over from lastovers
  const displayBalls = (runningBall?.currentOverBalls && runningBall.currentOverBalls.length > 0)
    ? runningBall.currentOverBalls
    : (sc?.lastovers && sc.lastovers.length > 0 ? (sc.lastovers[sc.lastovers.length - 1]?.balls || []) : [])

  // Resolve outcome text, strictly ensuring toss comments don't displace delivery outcomes
  let outcomeCandidate = runningBall?.outcomeText || runningBall?.runs || runningBall?.status || ''
  if (/opt to|chose to|elected to|won toss|toss|yet to begin/i.test(String(outcomeCandidate))) {
    outcomeCandidate = displayBalls.length > 0 ? displayBalls[displayBalls.length - 1] : (isLive ? 'Ball' : 'Wicket')
  }
  const outcomeVal = outcomeCandidate || (displayBalls.length > 0 ? displayBalls[displayBalls.length - 1] : (isLive ? 'Ball' : 'Wicket'))
  const isRunning = runningBall?.isRunning || /^ball/i.test(String(outcomeVal))
  const outcomeFormatted = formatCrexOutcome(outcomeVal, isRunning)
  const isFour = !isRunning && (outcomeVal === '4' || /^four$/i.test(String(outcomeVal)))
  const isSix = !isRunning && (outcomeVal === '6' || /^six$/i.test(String(outcomeVal)))
  const isWicket = !isRunning && (outcomeVal === 'W' || outcomeVal === 'w' || /wicket|caught|bowled|lbw|run out|stumped/i.test(String(outcomeVal)))

  const teams = orderCrexTeamsByInnings(crexData, t1, t2)
  const status = isLive ? 'live' : isCompleted ? 'completed' : 'upcoming'
  const deliveryTone = isRunning ? 'running' : isWicket ? 'wicket' : isSix ? 'six' : isFour ? 'four' : 'normal'
  const statusText = isCompleted ? sc.statusEquation && sc.statusEquation !== matchResultText ? sc.statusEquation : null : sc.statusEquation

  return (
    <section className="crex-scorecard" aria-label="Live match scorecard">
      <header className="crex-scorecard-header">
        <div className="crex-match-status">
          <span className={`crex-status-pill is-${status}`}><span />{status}</span>
          <span className="crex-series-name">{crexData.seriesName || 'Live Match'}</span>
        </div>
        <dl className="crex-match-rates">
          {[["Target", sc.target], ["CRR", sc.crr], ["RRR", sc.rrr]].filter(([, value]) => value != null && value !== '').map(([label, value]) => (
            <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
          ))}
        </dl>
      </header>

      <div className="crex-teams-grid">
        {teams.map((team, index) => {
          const score = String(team.score || 'Yet to bat')
          const scoreParts = score.match(/^(.*?)\s+\(?([0-9]+\.[0-9]+)\)?(?:\s*(?:ov|overs))?$/i)
          return <div key={index} className={`crex-team-score team-${index}`}>
            <div className="crex-team-name">
              {team.flag ? <img src={team.flag} alt="" width="28" height="20" loading="lazy" decoding="async" /> : <span className="crex-team-initials">{(team.shortName || team.name).slice(0, 2)}</span>}
              <h2>{team.name}</h2>
            </div>
            <div className="crex-score-value"><strong className={/yet to bat/i.test(score) ? 'is-waiting' : ''}>{scoreParts ? scoreParts[1] : score}</strong>
              {scoreParts && <span>{scoreParts[2]} <small>overs</small></span>}
            </div>
          </div>
        })}
      </div>

      <div className="crex-live-details">
      {(isLive || isCompleted || runningBall) && <div className="crex-delivery-strip">
        <div className="crex-over-summary"><span className="crex-section-label">{isCompleted ? 'Last over' : 'Recent balls'}</span>
          <div className="crex-over-balls" aria-label="Recent deliveries">
            {displayBalls.length > 0 ? displayBalls.map((ball, index) => {
              const value = String(ball)
              const tone = /^w$/i.test(value) ? 'wicket' : value === '6' ? 'six' : value === '4' ? 'four' : /wd|nb|lb/i.test(value) ? 'extra' : value === '0' ? 'dot' : 'run'
              return <span key={index} className={`crex-ball is-${tone} ${index === displayBalls.length - 1 ? 'is-latest' : ''}`} aria-label={`${value}${index === displayBalls.length - 1 ? ', latest delivery' : ''}`}>{value}</span>
            }) : <span className="crex-between-overs">Between overs</span>}
          </div>
        </div>
        <div className={`crex-delivery-result is-${isCompleted ? 'completed' : deliveryTone}`}>
          <span className="crex-section-label">{isCompleted ? 'Result' : isRunning ? 'Live delivery' : 'Last delivery'}</span>
          <strong>
            {!isCompleted && isRunning && <span className="crex-running-dot" />}
            <span>{isCompleted ? matchResultText : outcomeFormatted}</span>
          </strong>
        </div>
      </div>}

      {(hasOdds || statusText) && <div className="crex-match-context">
        {hasOdds && <div className="crex-market-rate">
          <div className="crex-rate-main">
            <span className="crex-rate-team"><CricketBallIcon size={12} />{co.rateTeam || sc.team1?.name || t1}</span>
            <span className="crex-rate-values" aria-label={`CREX back ${backBoxDisplay}, lay ${layBoxDisplay}`}>
              <span className="crex-rate-box"><small>Back</small><strong>{backBoxDisplay}</strong></span>
              <span className="crex-rate-box is-lay"><small>Lay</small><strong>{layBoxDisplay}</strong></span>
            </span>
          </div>
          <div className="crex-rate-footer">
            {statusText && <p className="crex-status-equation">{statusText}</p>}
            {(decimalBack || decimalLay) && <span className="crex-rate-decimal">Decimal <strong>{decimalBack || '—'}</strong><span>/</span><strong>{decimalLay || decimalBack || '—'}</strong></span>}
          </div>
        </div>}
        {!hasOdds && statusText && <p className="crex-status-equation">{statusText}</p>}
      </div>}
      </div>

      {(sc.batters?.length > 0 || sc.bowler) && <div className="crex-players-grid">
        {sc.batters?.length > 0 && <div className="crex-batters">
          <span className="crex-section-label">Batting</span>
          <div className="crex-batter-list">{sc.batters.map((batter, index) => <div key={index} className={`crex-player ${batter.onStrike ? 'on-strike' : ''}`}>
            <span className="crex-player-name" title={batter.onStrike ? 'On strike' : undefined}>{batter.name}{batter.onStrike && <span className="crex-striker" aria-label="On strike">*</span>}</span>
            <span className="crex-player-figures"><strong>{batter.runs ?? '—'}</strong><span>({batter.balls ?? '—'})</span></span>
          </div>)}</div>
        </div>}
        {sc.bowler && <div className="crex-bowling">
          <span className="crex-section-label">Bowling</span>
          <div className="crex-player"><span className="crex-player-name">{sc.bowler.name}</span>
            <span className="crex-player-figures"><strong>{sc.bowler.wicketsRuns || '—'}</strong><span>{sc.bowler.overs != null ? `${sc.bowler.overs} ov` : '—'}</span></span>
          </div>
        </div>}
      </div>}
    </section>
  )
}

/**
 * Dedicated Live & Ball-by-Ball Commentary Tab
 */
export const CrexLiveTab = React.memo(function CrexLiveTab({ crexData, t1, t2 }) {
  if (!crexData) return null

  const sc = crexData.scorecard || {}
  const co = crexData.odds || {}
  const ballFeeds = crexData.ballFeeds || []
  const runningBall = crexData.runningBall || sc.runningBall || null
  const hasRunningBall = Boolean(runningBall && (runningBall.outcomeText || runningBall.runs || runningBall.status))

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      {/* Left Column (2 cols): Ball-by-Ball Commentary Timeline */}
      <div className="lg:col-span-2 crex-live-card p-4 space-y-3">
        <div className="crex-live-card-head">
          <div className="flex items-center gap-2 min-w-0">
            <span className="crex-live-beacon" />
            <h3 className="font-bold text-sm md:text-base text-text-primary flex items-center gap-1.5 truncate">
              Ball-by-Ball Live Commentary
            </h3>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {hasRunningBall && (
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-text-muted font-semibold hidden sm:inline">Ball:</span>
                <RunningBallBadge runningBall={runningBall} size="md" />
              </div>
            )}
            <span className="crex-live-count-pill">
              {ballFeeds.length} deliveries
            </span>
          </div>
        </div>

        {/* Current Active Over Progression Strip */}
        {hasRunningBall && (
          <div className="crex-over-strip">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-bold text-text-secondary">
                This Over{runningBall.over ? ` (${runningBall.over})` : ''}:
              </span>
              {runningBall.currentOverBalls && runningBall.currentOverBalls.length > 0 ? (
                <div className="flex items-center gap-1.5 flex-wrap">
                  {runningBall.currentOverBalls.map((b, bIdx) => {
                    const val = String(b)
                    const isLatest = bIdx === runningBall.currentOverBalls.length - 1
                    const tone = /^w$/i.test(val)
                      ? 'wicket'
                      : val === '6'
                      ? 'six'
                      : val === '4'
                      ? 'four'
                      : /wd|nb|lb/i.test(val)
                      ? 'extra'
                      : val === '0'
                      ? 'dot'
                      : 'run'
                    return (
                      <span
                        key={bIdx}
                        className={`crex-ball is-${tone} ${isLatest ? 'is-latest' : ''}`}
                      >
                        {val}
                      </span>
                    )
                  })}
                </div>
              ) : (
                <span className="text-xs text-text-muted italic">Between overs</span>
              )}
            </div>

            <RunningBallBadge runningBall={runningBall} size="sm" />
          </div>
        )}

        {ballFeeds.length > 0 ? (
          <div className="crex-feed-list">
            {ballFeeds.map((feed, idx) => {
              const isW = feed.isWicket
              const is4 = feed.isFour
              const is6 = feed.isSix
              const tone = isW ? 'wicket' : is6 ? 'six' : is4 ? 'four' : feed.runs === '0' ? 'dot' : 'run'
              return (
                <div key={feed.id || idx} className="crex-feed-row group">
                  <div className="flex flex-col items-center shrink-0 w-12 text-center gap-1">
                    {feed.over && (
                      <span className="text-[11px] font-mono font-bold text-text-muted">
                        {feed.over}
                      </span>
                    )}
                    {feed.runs !== '' && (
                      <span className={`crex-ball is-${tone}`}>
                        {feed.runs}
                      </span>
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-text-primary group-hover:text-primary transition-colors">
                        {feed.bowlerBatter || (isW ? 'WICKET!' : (is4 ? 'FOUR!' : (is6 ? 'SIX!' : 'Delivery')))}
                      </span>
                      {feed.score && (
                        <span className="text-xs font-mono font-bold text-emerald-500">
                          {feed.score}
                        </span>
                      )}
                    </div>
                    {feed.commentary && (
                      <p className="text-xs text-text-secondary mt-1 leading-relaxed">
                        {stripHtml(feed.commentary)}
                      </p>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        ) : (
          <div className="p-8 text-center text-text-muted text-xs">
            Live commentary is warming up for this fixture...
          </div>
        )}
      </div>

      {/* Right Column (1 col): Live Rates & Sessions Desk */}
      <div className="space-y-4">
        <div className="crex-live-card p-4">
          <h4 className="text-[11px] font-bold text-text-muted uppercase tracking-wider mb-3">
            Live Market Rates
          </h4>
          <div className="crex-rate-panel">
            <MarketRateDisplay
              team={co?.rateTeam || sc?.team1?.name || t1 || 'Favorite'}
              rate={co?.rate}
              rate2={co?.rate2}
              back={co?.back}
              lay={co?.lay}
              size="lg"
            />
            {co?.session_min && co?.session_max && (
              <div className="crex-rate-panel-row">
                <span>Session ({co.session_overs || 6} Ov):</span>
                <span className="font-mono font-bold text-emerald-500">{co.session_min} - {co.session_max}</span>
              </div>
            )}
            {co?.lambi && (
              <div className="crex-rate-panel-row">
                <span>Lambi:</span>
                <span className="font-mono font-bold text-purple-500">{co.lambi} {co.lambi2 ? `- ${co.lambi2}` : ''}</span>
              </div>
            )}
          </div>
        </div>

        {/* Session Lines Table */}
        {co?.sessionTable && co.sessionTable.length > 0 ? (
          <div className="crex-live-card p-4">
            <h4 className="text-[11px] font-bold text-text-muted uppercase tracking-wider mb-3">
              Session Lines Desk
            </h4>
            <div className="overflow-x-auto">
              <table className="crex-session-table">
                <thead>
                  <tr>
                    <th>Overs</th>
                    <th className="text-center">Settled</th>
                    <th className="text-right">Min - Max</th>
                  </tr>
                </thead>
                <tbody>
                  {co.sessionTable.map((row, idx) => (
                    <tr key={idx}>
                      <td className="font-bold text-text-primary">{row.over} Ov</td>
                      <td className="text-center text-emerald-500 font-bold">{row.settled}</td>
                      <td className="text-right text-text-secondary font-semibold">{row.min} - {row.max}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="crex-live-card p-4 text-center text-xs text-text-muted">
            Session lines will appear as soon as the session opens.
          </div>
        )}
      </div>
    </div>
  )
})

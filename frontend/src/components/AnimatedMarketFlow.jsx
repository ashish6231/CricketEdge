import { useEffect, useMemo, useRef, useState } from 'react'
import { Activity, ArrowDownLeft, ArrowUpRight, Pause, Play, Sparkles, TrendingUp } from 'lucide-react'
import MatchPredictionCard from './MatchPredictionCard'
import { finiteNumber, tradeSide, tradeTimestamp } from '../utils/bookiePl'

const formatAmount = (val) => {
  if (val === null || val === undefined) return '—'
  const num = Number(val)
  if (!Number.isFinite(num)) return '—'
  if (num === 0) return '0.00'
  const abs = Math.abs(num)
  if (abs >= 10000000) return `${num < 0 ? '-' : ''}${(abs / 10000000).toFixed(2)}Cr`
  if (abs >= 100000) return `${num < 0 ? '-' : ''}${(abs / 100000).toFixed(2)}L`
  if (abs >= 1000) return `${num < 0 ? '-' : ''}${(abs / 1000).toFixed(2)}k`
  return num.toFixed(2)
}

const formatSignedMoney = (n) => {
  if (n == null || !Number.isFinite(Number(n))) return '—'
  const num = Number(n)
  return `${num >= 0 ? '+' : '−'}€${formatAmount(Math.abs(num))}`
}

const formatOdds = (val) => {
  const n = Number(val)
  return Number.isFinite(n) && n > 1 ? n.toFixed(2) : '—'
}

const formatBets = (val) => {
  const n = finiteNumber(val)
  return n == null ? '—' : n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

const MAX_RECENT_BETS = 12

const formatBetTime = (ts) => {
  if (ts == null || !Number.isFinite(ts) || ts <= 0) return ''
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true })
}

const tradeKey = (teamName, side, trade, index) => {
  const ts = tradeTimestamp(trade) ?? index
  const price = finiteNumber(trade?.price) ?? 0
  const size = finiteNumber(trade?.size) ?? 0
  return `${teamName}:${side}:${ts}:${price}:${size}`
}

// 4 channels x 3 multi-line cubic Bezier curves inside open corridors of viewBox 0 0 1000 280
// Grid columns are 28% (t1) | 11% (open) | 22% (center) | 11% (open) | 28% (t2)
const CHANNEL_PATHS = {
  't1-back': [
    'M 390 116 C 345 116, 325 82, 280 82',
    'M 390 122 C 345 122, 325 92, 280 92',
    'M 390 128 C 345 128, 325 102, 280 102',
  ],
  't1-lay': [
    'M 390 152 C 345 152, 325 176, 280 176',
    'M 390 158 C 345 158, 325 186, 280 186',
    'M 390 164 C 345 164, 325 196, 280 196',
  ],
  't2-back': [
    'M 610 116 C 655 116, 675 82, 720 82',
    'M 610 122 C 655 122, 675 92, 720 92',
    'M 610 128 C 655 128, 675 102, 720 102',
  ],
  't2-lay': [
    'M 610 152 C 655 152, 675 176, 720 176',
    'M 610 158 C 655 158, 675 186, 720 186',
    'M 610 164 C 655 164, 675 196, 720 196',
  ],
}

const PORT_DOTS = [
  { x: 280, y: 92, side: 'back' },
  { x: 280, y: 186, side: 'lay' },
  { x: 390, y: 122, side: 'back' },
  { x: 390, y: 158, side: 'lay' },
  { x: 610, y: 122, side: 'back' },
  { x: 610, y: 158, side: 'lay' },
  { x: 720, y: 92, side: 'back' },
  { x: 720, y: 186, side: 'lay' },
]

export default function AnimatedMarketFlow({
  snapshot,
  t1,
  t2,
  isToss = false,
  prediction = null,
  predictionLabel = 'Predicted winner',
  pendingPredictionMessage = '',
  pendingRuleDirection = null,
  t1Odds = {},
  t2Odds = {},
  pl1 = null,
  pl2 = null,
  am1 = {},
  am2 = {},
  marketProviderTotals = [null, null],
  marketMoney1 = 0,
  marketMoney2 = 0,
  marketMoneyTotal = 0,
  marketMoneyPct1 = 50,
  marketMoneyPct2 = 50,
  t1Trades = [],
  t2Trades = [],
}) {
  const [paused, setPaused] = useState(false)
  const [pulses, setPulses] = useState([])
  const [flashChannels, setFlashChannels] = useState({})
  const trackerRef = useRef(null)
  const pulseCounterRef = useRef(0)

  const t1Back = finiteNumber(am1?.back) ?? 0
  const t1Lay = finiteNumber(am1?.lay) ?? 0
  const t2Back = finiteNumber(am2?.back) ?? 0
  const t2Lay = finiteNumber(am2?.lay) ?? 0

  const totalBackAll = t1Back + t2Back
  const totalLayAll = t1Lay + t2Lay
  const totalBLAll = totalBackAll + totalLayAll

  const t1BL = t1Back + t1Lay
  const t2BL = t2Back + t2Lay
  const t1BackPct = t1BL > 0 ? (t1Back / t1BL) * 100 : 50
  const t2BackPct = t2BL > 0 ? (t2Back / t2BL) * 100 : 50

  // Dynamic line thickness per channel (1.6px .. 4.4px)
  const channelWeight = (val) => {
    if (totalBLAll <= 0) return 2
    const share = val / totalBLAll
    return Math.max(1.6, Math.min(4.4, 1.5 + share * 6))
  }

  const collectTradesByTeam = useMemo(() => {
    const extract = (trades, teamName, teamKey) => (Array.isArray(trades) ? trades : [])
      .map((trade, index) => {
        const side = tradeSide(trade)
        const size = finiteNumber(trade?.size)
        const price = finiteNumber(trade?.price)
        if (!side || size == null || size <= 0 || price == null || price <= 1) return null
        return {
          key: tradeKey(teamName, side, trade, index),
          teamKey,
          channel: `${teamKey}-${side}`,
          teamName,
          side,
          amount: size,
          price,
          ts: tradeTimestamp(trade),
        }
      })
      .filter(Boolean)
      .sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0))

    return {
      t1: extract(t1Trades, t1, 't1'),
      t2: extract(t2Trades, t2, 't2'),
    }
  }, [t1Trades, t2Trades, t1, t2])

  const [recentBetsByTeam, setRecentBetsByTeam] = useState(() => ({
    t1: collectTradesByTeam.t1.slice(0, MAX_RECENT_BETS),
    t2: collectTradesByTeam.t2.slice(0, MAX_RECENT_BETS),
  }))

  const matchIdentity = `${snapshot?.matchId || ''}|${t1}|${t2}|${isToss ? 'toss' : 'match'}`

  useEffect(() => {
    const prev = trackerRef.current
    const isNewMatch = !prev || prev.matchIdentity !== matchIdentity
    const allCurrent = [...collectTradesByTeam.t1, ...collectTradesByTeam.t2]

    if (isNewMatch) {
      const seenKeys = new Set(allCurrent.map(item => item.key))
      trackerRef.current = {
        matchIdentity,
        seenKeys,
        t1Back,
        t1Lay,
        t2Back,
        t2Lay,
      }
      setRecentBetsByTeam({
        t1: collectTradesByTeam.t1.slice(0, MAX_RECENT_BETS),
        t2: collectTradesByTeam.t2.slice(0, MAX_RECENT_BETS),
      })
      setPulses([])
      setFlashChannels({})
      return
    }

    const incoming = []
    for (const item of allCurrent) {
      if (!prev.seenKeys.has(item.key)) {
        prev.seenKeys.add(item.key)
        incoming.push(item)
      }
    }

    // If no granular trade objects arrived, fall back to positive Back/Lay volume deltas
    if (incoming.length === 0) {
      const deltas = [
        { teamKey: 't1', channel: 't1-back', teamName: t1, side: 'back', delta: t1Back - prev.t1Back, price: t1Odds?.back },
        { teamKey: 't1', channel: 't1-lay', teamName: t1, side: 'lay', delta: t1Lay - prev.t1Lay, price: t1Odds?.lay },
        { teamKey: 't2', channel: 't2-back', teamName: t2, side: 'back', delta: t2Back - prev.t2Back, price: t2Odds?.back },
        { teamKey: 't2', channel: 't2-lay', teamName: t2, side: 'lay', delta: t2Lay - prev.t2Lay, price: t2Odds?.lay },
      ]
      for (const d of deltas) {
        if (d.delta > 0.01) {
          incoming.push({
            key: `delta-${d.channel}-${Date.now()}-${d.delta.toFixed(2)}`,
            teamKey: d.teamKey,
            channel: d.channel,
            teamName: d.teamName,
            side: d.side,
            amount: d.delta,
            price: finiteNumber(d.price),
            ts: Date.now(),
          })
        }
      }
    }

    prev.t1Back = t1Back
    prev.t1Lay = t1Lay
    prev.t2Back = t2Back
    prev.t2Lay = t2Lay

    if (incoming.length > 0) {
      const batch = incoming.slice(0, 8).map((item) => {
        pulseCounterRef.current += 1
        return {
          ...item,
          id: `pulse-${pulseCounterRef.current}`,
          lane: pulseCounterRef.current % 3,
        }
      })

      const t1Incoming = batch.filter(b => b.teamKey === 't1')
      const t2Incoming = batch.filter(b => b.teamKey === 't2')

      setPulses(curr => [...curr.slice(-14), ...batch])
      setRecentBetsByTeam(curr => ({
        t1: t1Incoming.length ? [...t1Incoming, ...curr.t1].slice(0, MAX_RECENT_BETS) : curr.t1,
        t2: t2Incoming.length ? [...t2Incoming, ...curr.t2].slice(0, MAX_RECENT_BETS) : curr.t2,
      }))

      const now = Date.now()
      setFlashChannels(curr => {
        const next = { ...curr }
        for (const item of batch) next[item.channel] = now
        return next
      })

      const cleanupTimer = setTimeout(() => {
        const ids = new Set(batch.map(b => b.id))
        setPulses(curr => curr.filter(p => !ids.has(p.id)))
      }, 1700)

      const flashTimer = setTimeout(() => {
        setFlashChannels(curr => {
          const next = { ...curr }
          for (const item of batch) {
            if (next[item.channel] === now) delete next[item.channel]
          }
          return next
        })
      }, 1100)

      return () => {
        clearTimeout(cleanupTimer)
        clearTimeout(flashTimer)
      }
    }
  }, [matchIdentity, collectTradesByTeam, t1Back, t1Lay, t2Back, t2Lay, t1, t2, t1Odds?.back, t1Odds?.lay, t2Odds?.back, t2Odds?.lay])

  const triggerReplayPulse = () => {
    const samples = [recentBetsByTeam.t1[0], recentBetsByTeam.t2[0]].filter(Boolean)
    const candidates = samples.length ? samples : [
      t1Back > 0 ? { channel: 't1-back', teamName: t1, side: 'back', amount: Math.min(t1Back, 250), price: t1Odds?.back } : null,
      t1Lay > 0 ? { channel: 't1-lay', teamName: t1, side: 'lay', amount: Math.min(t1Lay, 250), price: t1Odds?.lay } : null,
      t2Back > 0 ? { channel: 't2-back', teamName: t2, side: 'back', amount: Math.min(t2Back, 250), price: t2Odds?.back } : null,
      t2Lay > 0 ? { channel: 't2-lay', teamName: t2, side: 'lay', amount: Math.min(t2Lay, 250), price: t2Odds?.lay } : null,
    ].filter(Boolean)

    if (!candidates.length) return
    const batch = candidates.map((item) => {
      pulseCounterRef.current += 1
      return {
        ...item,
        id: `replay-${pulseCounterRef.current}`,
        lane: pulseCounterRef.current % 3,
      }
    })
    setPulses(curr => [...curr.slice(-12), ...batch])
    const now = Date.now()
    setFlashChannels(curr => {
      const next = { ...curr }
      for (const item of batch) next[item.channel] = now
      return next
    })
    setTimeout(() => {
      const ids = new Set(batch.map(b => b.id))
      setPulses(curr => curr.filter(p => !ids.has(p.id)))
    }, 1700)
    setTimeout(() => {
      setFlashChannels(curr => {
        const next = { ...curr }
        for (const item of batch) {
          if (next[item.channel] === now) delete next[item.channel]
        }
        return next
      })
    }, 1100)
  }

  const team1Predicted = Boolean(prediction?.winnerName && prediction.winnerName.toLowerCase() === String(t1 || '').toLowerCase())
  const team2Predicted = Boolean(prediction?.winnerName && prediction.winnerName.toLowerCase() === String(t2 || '').toLowerCase())

  const renderTeamSide = (sideKey) => {
    const isFirst = sideKey === 't1'
    const teamName = isFirst ? t1 : t2
    const backVal = isFirst ? t1Back : t2Back
    const layVal = isFirst ? t1Lay : t2Lay
    const odds = isFirst ? t1Odds : t2Odds
    const pl = isFirst ? pl1 : pl2
    const bets = isFirst ? marketProviderTotals[0] : marketProviderTotals[1]
    const matched = isFirst ? marketMoney1 : marketMoney2
    const matchedPct = isFirst ? marketMoneyPct1 : marketMoneyPct2
    const backPct = isFirst ? t1BackPct : t2BackPct
    const isPredicted = isFirst ? team1Predicted : team2Predicted
    const backFlashing = Boolean(flashChannels[`${sideKey}-back`])
    const layFlashing = Boolean(flashChannels[`${sideKey}-lay`])
    const initials = String(teamName || '').split(/\s+/).map(w => w[0]).join('').slice(0, 3)

    return (
      <article className={`flow-team-column ${isFirst ? 'is-team-1' : 'is-team-2'}${isPredicted ? ' is-predicted' : ''}`}>
        <header className="flow-team-header">
          <div className="flow-team-title">
            <span className="flow-team-badge">{initials}</span>
            <div>
              <h3>{teamName}</h3>
              <span className="flow-team-sub">
                Matched €{formatAmount(matched)} ({marketMoneyTotal > 0 ? `${matchedPct.toFixed(0)}%` : '—'})
              </span>
            </div>
          </div>
          {isPredicted && <span className="flow-predicted-pill">Predicted</span>}
        </header>

        <div className={`flow-port-card is-back${backFlashing ? ' is-pulsing' : ''}`} data-channel={`${sideKey}-back`}>
          <div className="flow-port-top">
            <span className="flow-port-label">
              <ArrowDownLeft size={13} aria-hidden="true" />
              BACK SIDE
            </span>
            <span className="flow-port-odds">Odds {formatOdds(odds?.back)}</span>
          </div>
          <div className="flow-port-value">
            <strong>€{formatAmount(backVal)}</strong>
            <small>Total Back · {backPct.toFixed(0)}%</small>
          </div>
          <div className="flow-port-meter" aria-hidden="true">
            <span style={{ width: `${Math.max(4, Math.min(100, backPct))}%` }} />
          </div>
        </div>

        <div className={`flow-port-card is-lay${layFlashing ? ' is-pulsing' : ''}`} data-channel={`${sideKey}-lay`}>
          <div className="flow-port-top">
            <span className="flow-port-label">
              <ArrowUpRight size={13} aria-hidden="true" />
              LAY SIDE
            </span>
            <span className="flow-port-odds">Odds {formatOdds(odds?.lay)}</span>
          </div>
          <div className="flow-port-value">
            <strong>€{formatAmount(layVal)}</strong>
            <small>Total Lay · {(100 - backPct).toFixed(0)}%</small>
          </div>
          <div className="flow-port-meter" aria-hidden="true">
            <span style={{ width: `${Math.max(4, Math.min(100, 100 - backPct))}%` }} />
          </div>
        </div>

        <footer className="flow-team-stats">
          <div>
            <small>{isToss ? 'Total PL' : 'Bookie P/L'}</small>
            <strong className={pl == null ? 'text-text-muted' : pl >= 0 ? 'text-profit' : 'text-loss'}>
              {formatSignedMoney(pl)}
            </strong>
          </div>
          <div>
            <small>Total Bets</small>
            <strong>{formatBets(bets)}</strong>
          </div>
        </footer>
      </article>
    )
  }

  return (
    <section className={`flow-stage-shell${paused ? ' is-paused' : ''}`} aria-label="Animated live Back and Lay market flow">
      <div className="flow-stage-topbar">
        <div className="flow-stage-heading">
          <span className="flow-live-badge">
            <Activity size={13} aria-hidden="true" />
            Live Back &amp; Lay Flow
          </span>
          <span className="flow-stage-totals">
            Market Back <strong>€{formatAmount(totalBackAll)}</strong> · Lay <strong>€{formatAmount(totalLayAll)}</strong>
          </span>
        </div>
        <div className="flow-stage-controls">
          <button
            type="button"
            className="flow-control-btn"
            onClick={triggerReplayPulse}
            title="Pulse latest bet movement across lines"
          >
            <Sparkles size={13} aria-hidden="true" />
            <span>Pulse Flow</span>
          </button>
          <button
            type="button"
            className="flow-control-btn"
            onClick={() => setPaused(p => !p)}
          >
            {paused ? <Play size={13} aria-hidden="true" /> : <Pause size={13} aria-hidden="true" />}
            <span>{paused ? 'Play flow' : 'Pause flow'}</span>
          </button>
        </div>
      </div>

      <div className="flow-stage-canvas">
        {/* SVG Multi-line Back & Lay Streams in open corridors between Center Core and Both Teams */}
        <svg className="flow-lines-svg" viewBox="0 0 1000 280" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <filter id="flow-glow-back" x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="2.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <filter id="flow-glow-lay" x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="2.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {Object.entries(CHANNEL_PATHS).map(([channel, paths]) => {
            const isBack = channel.endsWith('-back')
            const val = channel === 't1-back' ? t1Back
              : channel === 't1-lay' ? t1Lay
                : channel === 't2-back' ? t2Back
                  : t2Lay
            const strokeW = channelWeight(val)
            const isFlashing = Boolean(flashChannels[channel])

            return (
              <g key={channel} className={`flow-bundle ${isBack ? 'is-back' : 'is-lay'}${isFlashing ? ' is-active' : ''}`}>
                {paths.map((d, laneIdx) => (
                  <g key={laneIdx}>
                    <path
                      d={d}
                      className="flow-track-base"
                      strokeWidth={laneIdx === 1 ? strokeW + 1.2 : strokeW * 0.85}
                    />
                    <path
                      d={d}
                      className={`flow-stream-line lane-${laneIdx} ${isBack ? 'dir-out' : laneIdx === 1 ? 'dir-out' : 'dir-in'}`}
                      strokeWidth={laneIdx === 1 ? strokeW : Math.max(1.2, strokeW * 0.72)}
                      filter={isFlashing ? (isBack ? 'url(#flow-glow-back)' : 'url(#flow-glow-lay)') : undefined}
                    />
                  </g>
                ))}
              </g>
            )
          })}

          {PORT_DOTS.map((dot, idx) => (
            <circle key={idx} cx={dot.x} cy={dot.y} r="4" className={`flow-port-dot is-${dot.side}`} />
          ))}

          {/* Animated Bet Burst Particles travelling along exact Bezier paths */}
          {!paused && pulses.map((pulse) => {
            const paths = CHANNEL_PATHS[pulse.channel] || CHANNEL_PATHS['t1-back']
            const pathD = paths[pulse.lane % paths.length]
            const isBack = pulse.side === 'back'
            const keyPoints = isBack ? '0;1' : '1;0'
            return (
              <g key={pulse.id} className={`flow-particle ${isBack ? 'is-back' : 'is-lay'}`}>
                <circle r="7" opacity="0.32">
                  <animateMotion dur="1.15s" repeatCount="1" fill="freeze" path={pathD} keyPoints={keyPoints} keyTimes="0;1" calcMode="linear" />
                </circle>
                <circle r="4">
                  <animateMotion dur="1.15s" repeatCount="1" fill="freeze" path={pathD} keyPoints={keyPoints} keyTimes="0;1" calcMode="linear" />
                </circle>
              </g>
            )
          })}
        </svg>

        <div className="flow-slot-t1">{renderTeamSide('t1')}</div>

        {/* Center Exchange Core: Prediction + Total Matched + Back/Lay Split */}
        <div className="flow-center-hub">
          <div className="flow-hub-prediction">
            <MatchPredictionCard
              prediction={prediction}
              label={predictionLabel}
              pendingMessage={pendingPredictionMessage}
              pendingRuleDirection={pendingRuleDirection}
              ariaLabel={isToss ? 'Toss winner prediction' : 'Match winner prediction'}
            />
          </div>

          <div className="flow-hub-core-card">
            <div className="flow-hub-core-head">
              <span>Exchange Core</span>
              <strong>€{formatAmount(marketMoneyTotal)}</strong>
            </div>
            <div className="flow-hub-split-bar" aria-label={`Back ${totalBLAll > 0 ? Math.round((totalBackAll / totalBLAll) * 100) : 50}% vs Lay ${totalBLAll > 0 ? Math.round((totalLayAll / totalBLAll) * 100) : 50}%`}>
              <span
                className="is-back"
                style={{ width: `${totalBLAll > 0 ? (totalBackAll / totalBLAll) * 100 : 50}%` }}
              />
              <span
                className="is-lay"
                style={{ width: `${totalBLAll > 0 ? (totalLayAll / totalBLAll) * 100 : 50}%` }}
              />
            </div>
            <div className="flow-hub-split-labels">
              <span className="is-back">Back €{formatAmount(totalBackAll)}</span>
              <span className="is-lay">Lay €{formatAmount(totalLayAll)}</span>
            </div>
          </div>
        </div>

        <div className="flow-slot-t2">{renderTeamSide('t2')}</div>
      </div>

      {/* Separate Per-Team Live Bet Streams (Last 10-12 Bets Each) */}
      <div className="flow-bet-columns" aria-live="polite" aria-label="Recent Back and Lay bets per team">
        {[
          { key: 't1', name: t1, bets: recentBetsByTeam.t1 },
          { key: 't2', name: t2, bets: recentBetsByTeam.t2 },
        ].map(teamStream => (
          <div key={teamStream.key} className={`flow-bet-ticker is-${teamStream.key}`}>
            <div className="flow-bet-ticker-head">
              <TrendingUp size={12} aria-hidden="true" />
              <span className="flow-bet-ticker-title">{teamStream.name} · Last Bets</span>
              {teamStream.bets.length > 0 && <small className="flow-bet-ticker-count">Last {teamStream.bets.length}</small>}
            </div>
            {teamStream.bets.length > 0 ? (
              <ul className="flow-bet-ticker-list">
                {teamStream.bets.slice(0, MAX_RECENT_BETS).map((bet, idx) => {
                  const betTime = formatBetTime(bet.ts)
                  return (
                    <li key={bet.id || bet.key || idx} className={`flow-bet-chip is-${bet.side}`}>
                      <span className="flow-bet-side">{bet.side === 'back' ? 'BACK →' : '← LAY'}</span>
                      {betTime && (
                        <time
                          className="flow-bet-time"
                          dateTime={new Date(bet.ts).toISOString()}
                          title={new Date(bet.ts).toLocaleString('en-IN')}
                        >
                          {betTime}
                        </time>
                      )}
                      <strong>+€{formatAmount(bet.amount)}</strong>
                      {bet.price != null && <small className="flow-bet-odds">@{formatOdds(bet.price)}</small>}
                    </li>
                  )
                })}
              </ul>
            ) : (
              <p className="flow-bet-ticker-empty">Waiting for {teamStream.name} bets…</p>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}

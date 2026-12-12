import { useMemo } from 'react'
import { Activity, AlertTriangle, ShieldAlert, TrendingUp } from 'lucide-react'
import { analyzeLiveFlip } from '../utils/liveFlipAnalyzer'

const verdictIcon = (tone) => {
  if (tone === 'bounce') return ShieldAlert
  if (tone === 'flip') return TrendingUp
  if (tone === 'watch') return AlertTriangle
  return Activity
}

export default function LiveFlipRadar({
  snapshot,
  t1,
  t2,
  t1GraphData,
  t2GraphData,
  t1Odds,
  t2Odds,
  counterpartyScenarios,
  pl1,
  pl2,
  backersPnl,
  providerTotals,
  marketMoney,
  stakes,
}) {
  const analysis = useMemo(() => analyzeLiveFlip({
    snapshot,
    t1,
    t2,
    t1Graph: t1GraphData,
    t2Graph: t2GraphData,
    t1Odds,
    t2Odds,
    bookieScenarios: counterpartyScenarios,
    bookiePl1: pl1,
    bookiePl2: pl2,
    backersPnl,
    providerTotals,
    marketMoney,
    stakes,
  }), [snapshot, t1, t2, t1GraphData, t2GraphData, t1Odds, t2Odds, counterpartyScenarios, pl1, pl2, backersPnl, providerTotals, marketMoney, stakes])

  const VerdictIcon = verdictIcon(analysis.verdictTone)

  return (
    <section className="match-v2-card match-flip-radar" aria-label="Live Rate Aur Flip Guide">
      <header className="match-flip-head">
        <div className="match-flip-title">
          <span className={`match-flip-badge is-${analysis.verdictTone}`}>
            <VerdictIcon size={18} aria-hidden="true" />
            <span>{analysis.headline}</span>
          </span>
          <p className="match-flip-subheadline">{analysis.subHeadline}</p>
        </div>

        <span className="match-flip-confidence">
          Data Level: <strong>{analysis.confidence}</strong>
        </span>
      </header>

      <div className="match-flip-answers">
        {/* Flip vs Bounce */}
        <article className="match-flip-answer">
          <div className="match-flip-answer-top">
            <small>Flip Hoga Ya Wapas Bounce?</small>
            <strong className={`match-flip-status-word is-${analysis.verdictTone}`}>
              {analysis.flipGuidance.statusWord}
            </strong>
          </div>
          <div className="match-flip-meter" aria-hidden="true">
            <span className="is-flip" style={{ width: `${analysis.flipScore}%` }} />
            <span className="is-bounce" style={{ width: `${analysis.bounceRiskPct}%` }} />
          </div>
          <div className="match-flip-meter-labels">
            <span className="is-flip-score">Real Flip {analysis.flipScore}%</span>
            <span className="is-bounce-score">Bounce {analysis.bounceRiskPct}%</span>
          </div>
          <p className="match-flip-answer-note">{analysis.flipGuidance.triggerText}</p>
        </article>
      </div>
    </section>
  )
}

import { Activity, AlertTriangle, BarChart2, CheckCircle2 } from 'lucide-react'
import { predictTossV4FromSnapshot } from '../utils/tossPredictionV4'

const fmtScore = value => value == null ? '—' : Number(value).toFixed(2)
const fmtFactorPct = value => value == null ? '—' : `${(Number(value) * 100).toFixed(1)}%`

const CONFIDENCE_TONE = {
  'Very Strong': 'is-lean',
  Strong: 'is-lean',
  Moderate: 'is-warn',
  Low: 'is-neutral',
  'Very Low': 'is-neutral',
}

export default function TossMarketAnalyzerCard({ snapshot, liveOdds = null }) {
  if (!snapshot) return null

  const report = predictTossV4FromSnapshot(snapshot, { liveOdds })
  if (!report) return null

  const teams = Object.keys(report.score || {})
  const [teamA, teamB] = teams
  const scoreA = teamA ? report.score[teamA] : null
  const scoreB = teamB ? report.score[teamB] : null
  const badgeTone = CONFIDENCE_TONE[report.confidence] || 'is-neutral'

  return (
    <section className="match-v2-card toss-analyzer-card" aria-label="Toss Prediction Algorithm V4.0">
      <header className="match-v2-section-head">
        <div>
          <h2 className="flex items-center gap-1.5">
            <Activity size={14} className="text-emerald-700" aria-hidden="true" />
            Toss Prediction Algorithm V4.0
          </h2>
          <p>Two-regime book physics (tight-book conviction &amp; compression vs price-skewed VW consensus)</p>
        </div>
        <span className={`toss-analyzer-badge ${badgeTone}`}>
          {report.confidence} · {report.dataCoverage}% coverage
        </span>
      </header>

      {teamA && teamB && (
        <div className="toss-analyzer-probs" aria-label="Toss V4.0 team scores">
          <div className="toss-analyzer-prob-row">
            <div>
              <small>{teamA} Score</small>
              <strong>{fmtScore(scoreA)}</strong>
            </div>
            <div className="text-center">
              <small>Forced Pick</small>
              <strong className="inline-flex items-center gap-1 text-emerald-700">
                <CheckCircle2 size={13} aria-hidden="true" /> {report.prediction}
              </strong>
            </div>
            <div className="text-right">
              <small>{teamB} Score</small>
              <strong>{fmtScore(scoreB)}</strong>
            </div>
          </div>
          <div className="toss-analyzer-prob-bar" role="img" aria-label={`${teamA} ${fmtScore(scoreA)} vs ${teamB} ${fmtScore(scoreB)}`}>
            <span className="is-a" style={{ width: `${Math.max(0, Math.min(100, scoreA ?? 50))}%` }} />
            <span className="is-b" style={{ width: `${Math.max(0, Math.min(100, scoreB ?? 50))}%` }} />
          </div>
        </div>
      )}

      <div className="toss-analyzer-summary-grid">
        <div>
          <small>Forced Pick</small>
          <strong>{report.prediction}</strong>
        </div>
        <div>
          <small>Score Difference</small>
          <strong>{fmtScore(report.scoreDifference)} pts</strong>
        </div>
        <div>
          <small>Confidence</small>
          <strong>{report.confidence}</strong>
        </div>
        <div>
          <small>Data Coverage</small>
          <strong>{report.availableFactors}/{report.totalFactors} factors ({report.dataCoverage}%)</strong>
        </div>
      </div>

      {report.tieBreak && (
        <div className="toss-analyzer-meta-strip">
          <span><strong>Tie-break applied:</strong> {report.tieBreak}</span>
        </div>
      )}

      <details className="toss-analyzer-details" open>
        <summary>
          <span><BarChart2 size={14} aria-hidden="true" /> V4.0 Scoring Factors ({report.availableFactors}/{report.totalFactors} active)</span>
        </summary>
        <div className="toss-analyzer-params">
          {report.factors.map(factor => (
            <div className="toss-analyzer-param" key={factor.key}>
              <h4>{factor.label} ({factor.baseWeight}%)</h4>
              {factor.available ? (
                <>
                  <p>
                    {teamA}: <strong>{fmtFactorPct(factor.pA)}</strong> · {teamB}: <strong>{fmtFactorPct(factor.pB)}</strong>
                  </p>
                  <small>Effective weight: {factor.effectiveWeight}%</small>
                </>
              ) : (
                <small>Unavailable — weight renormalized across active factors</small>
              )}
            </div>
          ))}
        </div>
      </details>

      <p className="toss-analyzer-warning">
        <AlertTriangle size={12} aria-hidden="true" />
        <span>{report.warning}</span>
      </p>
    </section>
  )
}

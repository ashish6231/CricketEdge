import { Trophy } from 'lucide-react'

export default function MatchPredictionCard({ prediction, label = 'Predicted winner', ariaLabel = 'Match winner prediction' }) {
  if (!prediction?.winnerName) return null
  const direction = prediction.ruleDirection === 'profit'
    ? 'profit'
    : prediction.ruleDirection === 'loss'
      ? 'loss'
      : null
  return (
    <section className="match-v2-prediction" aria-label={ariaLabel}>
      <div className="match-v2-prediction-summary">
        <div className="match-v2-pick"><Trophy size={18} /><div>
          <small>
            {label}
            {direction && (
              <span className={`match-pnl-rule-tag is-${direction}`}>
                {direction === 'profit' ? 'Profit' : 'Loss'}
              </span>
            )}
          </small>
          <h2>{prediction.winnerName}</h2>
        </div></div>
      </div>
    </section>
  )
}

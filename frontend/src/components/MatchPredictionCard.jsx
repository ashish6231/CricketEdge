import { ArrowDown, ArrowUp, Trophy } from 'lucide-react'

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
            {direction === 'profit' && (
              <span className="match-pnl-rule-icon is-profit" aria-label="Profit">
                <ArrowUp size={12} strokeWidth={2.5} aria-hidden="true" />
              </span>
            )}
            {direction === 'loss' && (
              <span className="match-pnl-rule-icon is-loss" aria-label="Loss">
                <ArrowDown size={12} strokeWidth={2.5} aria-hidden="true" />
              </span>
            )}
          </small>
          <h2>{prediction.winnerName}</h2>
        </div></div>
      </div>
    </section>
  )
}

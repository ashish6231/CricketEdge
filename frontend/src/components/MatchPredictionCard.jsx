import { ArrowDown, ArrowUp, Clock, Trophy } from 'lucide-react'

function RuleDirectionBadge({ direction }) {
  if (direction === 'profit') {
    return (
      <span className="match-pnl-rule-icon is-profit" aria-label="Profit">
        <ArrowUp size={12} strokeWidth={2.5} aria-hidden="true" />
      </span>
    )
  }
  if (direction === 'loss') {
    return (
      <span className="match-pnl-rule-icon is-loss" aria-label="Loss">
        <ArrowDown size={12} strokeWidth={2.5} aria-hidden="true" />
      </span>
    )
  }
  return null
}

export default function MatchPredictionCard({
  prediction,
  label = 'Predicted winner',
  pendingMessage = '',
  pendingRuleDirection = null,
  ariaLabel = 'Match winner prediction',
}) {
  const resolvedDirection = prediction?.ruleDirection || pendingRuleDirection
  const direction = resolvedDirection === 'profit'
    ? 'profit'
    : resolvedDirection === 'loss'
      ? 'loss'
      : null

  if (!prediction?.winnerName) {
    if (!pendingMessage) return null
    return (
      <section className="match-v2-prediction is-pending" aria-label={ariaLabel}>
        <div className="match-v2-prediction-summary">
          <div className="match-v2-pick"><Clock size={18} /><div>
            <small>{label}<RuleDirectionBadge direction={direction} /></small>
            <p className="match-v2-prediction-pending">{pendingMessage}</p>
          </div></div>
        </div>
      </section>
    )
  }

  return (
    <section className="match-v2-prediction" aria-label={ariaLabel}>
      <div className="match-v2-prediction-summary">
        <div className="match-v2-pick"><Trophy size={18} /><div>
          <small>{label}<RuleDirectionBadge direction={direction} /></small>
          <h2>{prediction.winnerName}</h2>
        </div></div>
      </div>
    </section>
  )
}

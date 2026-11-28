import { useMemo } from 'react'
import { AlertTriangle } from 'lucide-react'
import { evaluateBookieExposure, formatPnL } from '../utils/bookieExposure'

const formatGBP = value => value == null
  ? '—'
  : `£${Number(value).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export default function BookieExposureCard({ snapshot, outcomes = [] }) {
  const report = useMemo(
    () => evaluateBookieExposure(snapshot, outcomes),
    [snapshot, outcomes],
  )

  if (!snapshot || report.status === 'unavailable') return null

  const { status, rows, issues, totalTraded, flags } = report

  return (
    <div className="bookie-exposure-strip" aria-label="Bookie exposure">
      {flags.highVolumeMarket && (
        <div className="bookie-exposure-alert is-warn" role="status">
          <AlertTriangle size={14} aria-hidden="true" />
          <div>
            <strong>{flags.extremeMarket ? 'Very large market volume' : 'Large / skewed trade volume'} ({formatGBP(totalTraded)})</strong>
            <span>
              {' '}Odds at 2.00 neutralize ({(flags.at200Share * 100).toFixed(0)}% here), while large trades elsewhere
              {flags.maxLevel ? ` (peak ${formatGBP(flags.maxLevel.traded)} @ ${flags.maxLevel.price.toFixed(2)} on ${flags.maxLevel.selection})` : ''} can skew other ratios.
            </span>
          </div>
        </div>
      )}

      {status === 'incomplete' ? (
        <div className="bookie-exposure-alert is-danger" role="alert">
          <AlertTriangle size={14} aria-hidden="true" />
          <div>
            <strong>Snapshot check failed</strong>
            <span> {issues[0]} — partial scrape detected; exposure hidden until full Traded levels arrive.</span>
          </div>
        </div>
      ) : (
        <div className="bookie-exposure-outcomes" role="list" aria-label="Bookie exposure by outcome">
          {rows.map(row => {
            const isLoss = row.pnl < 0
            const isGain = row.pnl > 0
            return (
              <div
                className={`bookie-exposure-outcome ${isLoss ? 'is-loss' : isGain ? 'is-gain' : 'is-flat'}`}
                role="listitem"
                key={row.winner}
              >
                <div className="bookie-exposure-outcome-label">
                  <small>Outcome</small>
                  <strong>If {row.winner} wins</strong>
                </div>
                <div className="bookie-exposure-outcome-value">
                  <strong className={isLoss ? 'text-loss' : isGain ? 'text-profit' : 'text-text-muted'}>
                    {formatPnL(row.pnl)}
                  </strong>
                  <span className={`bookie-exposure-side ${isLoss ? 'is-loss' : isGain ? 'is-gain' : 'is-flat'}`}>
                    {isLoss ? 'Loss' : isGain ? 'Gain' : 'Flat'}
                  </span>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

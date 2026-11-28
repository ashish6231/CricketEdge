import { memo } from 'react'
import {
  BarChart,
  Bar,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { BarChart3, Zap } from 'lucide-react'
import { fmtRs, formatVolStr } from '../utils/sessionMetrics'

const CHART_MARGIN = { top: 8, right: 8, left: -14, bottom: 2 }

function PlGraphTooltip({ active, payload }) {
  if (!active || !payload?.length) return null
  const row = payload[0]?.payload
  if (!row) return null
  const profit = row.pl >= 0
  return (
    <div className="session-chart-tooltip">
      <div className="font-bold text-slate-900">{row.label} runs</div>
      <div className={`mt-0.5 text-xs font-extrabold tabular-nums ${row.pl === 0 ? 'text-slate-600' : profit ? 'text-emerald-700' : 'text-rose-700'}`}>
        {row.pl === 0 ? 'Break even' : profit ? 'Bookie Profit' : 'Bookie Loss'}: {fmtRs(row.pl)}
      </div>
    </div>
  )
}

function VolumeGraphTooltip({ active, payload }) {
  if (!active || !payload?.length) return null
  const row = payload[0]?.payload
  if (!row) return null
  return (
    <div className="session-chart-tooltip">
      <div className="font-bold text-slate-900">Line {row.price}</div>
      <div className="mt-1 space-y-0.5 text-[11px] tabular-nums">
        <div className="text-rose-700">NO: <strong>€{formatVolStr(row.no)}</strong> ({row.noBets || 0})</div>
        <div className="text-sky-700">YES: <strong>€{formatVolStr(row.yes)}</strong> ({row.yesBets || 0})</div>
        <div className="border-t border-slate-100 pt-0.5 text-slate-700">Total: <strong>€{formatVolStr(row.totalVol)}</strong></div>
      </div>
    </div>
  )
}

function OverSummaryTooltip({ active, payload }) {
  if (!active || !payload?.length) return null
  const row = payload[0]?.payload
  if (!row) return null
  return (
    <div className="session-chart-tooltip">
      <div className="font-bold text-slate-900">{row.over}</div>
      <div className="mt-1 space-y-0.5 text-[11px] tabular-nums">
        {row.mid != null && <div className="text-amber-700">Mid line: <strong>{row.mid}</strong></div>}
        {row.sweetSpot != null && (
          <div className="text-emerald-700">
            Sweet spot: <strong>{row.sweetSpot} runs</strong>{row.sweetPl != null ? ` (${fmtRs(row.sweetPl)})` : ''}
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * Interactive run-wise Bookie P/L bar chart (green = profit, red = loss),
 * restoring the previous Recharts visual curve with click-to-select runs.
 */
export const SessionPlBarChart = memo(function SessionPlBarChart({
  rows,
  activeScore,
  bestPlRow = null,
  marketMid = null,
  onSelect = null,
}) {
  if (!rows?.length) return null
  const activeEntry = rows.find(r => r.score === activeScore)
  const midLabel = marketMid != null
    ? rows.reduce((best, r) => (
      Math.abs(r.score - marketMid) < Math.abs(best.score - marketMid) ? r : best
    ), rows[0])?.label
    : null

  return (
    <div className="session-chart-box" aria-label="Bookie P/L across run scores">
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[10px] font-bold text-slate-600">
        <span className="inline-flex items-center gap-1 uppercase tracking-wide">
          <Zap size={11} className="text-amber-600" />
          Bookie P/L Graph by Runs
        </span>
        <div className="flex flex-wrap items-center gap-2.5 tabular-nums">
          {bestPlRow && (
            <span className="text-emerald-700">
              Best: {bestPlRow.score} runs ({fmtRs(bestPlRow.pl)})
            </span>
          )}
          <span className="text-emerald-700">■ Profit</span>
          <span className="text-rose-700">■ Loss</span>
        </div>
      </div>

      <div className="session-chart-frame is-tall">
        <ResponsiveContainer width="100%" height={175} minWidth={220}>
          <BarChart
            data={rows}
            margin={CHART_MARGIN}
            onClick={state => {
              const label = state?.activeLabel
              const clicked = rows.find(r => r.label === label)
              if (clicked && onSelect) onSelect(clicked.score)
            }}
          >
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
            <XAxis
              dataKey="label"
              stroke="#64748b"
              fontSize={10}
              tickLine={false}
              axisLine={{ stroke: '#cbd5e1' }}
              interval="preserveStartEnd"
            />
            <YAxis
              stroke="#64748b"
              fontSize={10}
              tickLine={false}
              axisLine={false}
              tickFormatter={v => (v === 0 ? '0' : `${v < 0 ? '-' : '+'}€${formatVolStr(Math.abs(v))}`)}
              width={48}
            />
            <Tooltip
              animationDuration={0}
              cursor={{ fill: 'rgba(148, 163, 184, 0.14)' }}
              content={<PlGraphTooltip />}
            />
            <ReferenceLine y={0} stroke="#94a3b8" strokeWidth={1.2} />
            {midLabel && (
              <ReferenceLine x={midLabel} stroke="#d97706" strokeDasharray="4 4" />
            )}
            {activeEntry && (
              <ReferenceLine x={activeEntry.label} stroke="#0f172a" strokeWidth={1.5} />
            )}
            <Bar dataKey="pl" radius={[3, 3, 0, 0]} isAnimationActive={false} className="cursor-pointer">
              {rows.map(row => {
                const isSelected = row.score === activeScore
                const fill = row.pl > 0
                  ? (isSelected ? '#059669' : '#10b981')
                  : row.pl < 0
                    ? (isSelected ? '#e11d48' : '#f43f5e')
                    : '#94a3b8'
                return (
                  <Cell
                    key={row.label}
                    fill={fill}
                    stroke={isSelected ? '#0f172a' : 'none'}
                    strokeWidth={isSelected ? 1.5 : 0}
                  />
                )
              })}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
})

/**
 * Stacked NO vs YES matched volume chart by run line.
 */
export const SessionVolumeByPriceChart = memo(function SessionVolumeByPriceChart({
  volumeChart,
  totalVol = 0,
}) {
  if (!volumeChart?.length) return null
  return (
    <div className="session-chart-box mt-2.5" aria-label="Matched volume by run line graph">
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[10px] font-bold text-slate-600">
        <span className="inline-flex items-center gap-1 uppercase tracking-wide">
          <BarChart3 size={11} className="text-sky-600" />
          Volume by Run Line (€{formatVolStr(totalVol)})
        </span>
        <div className="flex items-center gap-2.5">
          <span className="text-rose-700">■ NO (Under)</span>
          <span className="text-sky-700">■ YES (Over)</span>
        </div>
      </div>

      <div className="session-chart-frame">
        <ResponsiveContainer width="100%" height={145} minWidth={220}>
          <BarChart data={volumeChart} margin={CHART_MARGIN}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
            <XAxis
              dataKey="price"
              stroke="#64748b"
              fontSize={10}
              tickLine={false}
              axisLine={{ stroke: '#cbd5e1' }}
            />
            <YAxis
              stroke="#64748b"
              fontSize={10}
              tickLine={false}
              axisLine={false}
              tickFormatter={v => formatVolStr(v)}
              width={44}
            />
            <Tooltip
              animationDuration={0}
              cursor={{ fill: 'rgba(148, 163, 184, 0.14)' }}
              content={<VolumeGraphTooltip />}
            />
            <Bar dataKey="no" stackId="vol" fill="#f43f5e" isAnimationActive={false} />
            <Bar dataKey="yes" stackId="vol" fill="#0ea5e9" radius={[3, 3, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
})

/**
 * Over-wise summary bar chart across active overs in the innings.
 */
export const SessionOverSummaryChart = memo(function SessionOverSummaryChart({
  sessions,
  onSelectMarket = null,
}) {
  const overSessions = (sessions || []).filter(s => !s.isRunsLine && s.over > 0 && (s.marketMid != null || s.bestPlRow?.score != null))
  if (overSessions.length < 2) return null

  const data = overSessions
    .slice()
    .sort((a, b) => a.over - b.over)
    .map(s => ({
      over: `${s.over} Ov`,
      marketName: s.marketName,
      mid: s.marketMid,
      sweetSpot: s.bestPlRow?.score ?? null,
      sweetPl: s.bestPlRow?.pl ?? null,
    }))

  return (
    <section className="session-card" aria-label="Over-wise session summary graph">
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[10px] font-bold text-slate-600">
        <span className="inline-flex items-center gap-1 uppercase tracking-wide">
          <BarChart3 size={11} className="text-amber-600" />
          Over-wise Run Lines
        </span>
        <div className="flex items-center gap-2.5">
          <span className="text-amber-700">■ Mid line</span>
          {data.some(d => d.sweetSpot != null) && (
            <span className="text-emerald-700">■ Bookie sweet spot</span>
          )}
        </div>
      </div>

      <div className="session-chart-frame">
        <ResponsiveContainer width="100%" height={135} minWidth={220}>
          <BarChart
            data={data}
            margin={CHART_MARGIN}
            onClick={state => {
              const label = state?.activeLabel
              const clicked = data.find(d => d.over === label)
              if (clicked && onSelectMarket) onSelectMarket(clicked.marketName)
            }}
          >
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
            <XAxis
              dataKey="over"
              stroke="#64748b"
              fontSize={10}
              tickLine={false}
              axisLine={{ stroke: '#cbd5e1' }}
            />
            <YAxis stroke="#64748b" fontSize={10} tickLine={false} axisLine={false} width={38} />
            <Tooltip
              animationDuration={0}
              cursor={{ fill: 'rgba(148, 163, 184, 0.14)' }}
              content={<OverSummaryTooltip />}
            />
            <Bar dataKey="mid" fill="#f59e0b" radius={[3, 3, 0, 0]} isAnimationActive={false} className="cursor-pointer" />
            <Bar dataKey="sweetSpot" fill="#10b981" radius={[3, 3, 0, 0]} isAnimationActive={false} className="cursor-pointer" />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </section>
  )
})

import { useState } from 'react'
import {
  ComposedChart,
  BarChart,
  Bar,
  LineChart,
  Line,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  Rectangle,
  ReferenceLine,
  ResponsiveContainer,
} from 'recharts'
import { bucketHistoryFlow, formatHistoryTime, formatHistoryTooltipTime, getHistoryTicks } from '../utils/priceVolumeHistory'

const money = value => value == null ? '—' : `€${Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const odds = value => value == null ? '—' : Number(value).toFixed(2)
const volumeTickFormat = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 })
const compactNum = value => {
  const num = Number(value) || 0
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`
  if (num >= 1_000) return `${(num / 1_000).toFixed(0)}k`
  return `${num.toFixed(0)}`
}

function HistoryChartTooltip({ active, payload, metricMode }) {
  if (!active || !payload?.length) return null
  const point = payload[0]?.payload
  if (!point) return null
  const isProb = metricMode === 'probability'
  return (
    <div className="bf-tooltip">
      <div className="bf-tooltip__time">{point.from == null ? formatHistoryTooltipTime(point.timestamp) : `${formatHistoryTooltipTime(point.from)} – ${formatHistoryTooltipTime(point.to)}`}</div>
      <div className="bf-tooltip__row">
        <span>{isProb ? '% Chance' : 'Price'}</span>
        <strong>{isProb ? `${point.probability.toFixed(1)}%` : odds(point.price)}</strong>
      </div>
      <div className="bf-tooltip__row">
        <span>Traded volume</span>
        <strong>{money(point.volume)}</strong>
      </div>
      {(point.backVol > 0 || point.layVol > 0) && (
        <>
          <div className="bf-tooltip__row">
            <span>Back / Lay</span>
            <strong>{money(point.backVol)} / {money(point.layVol)}</strong>
          </div>
          {point.cumBackPct != null && (
            <div className="bf-tooltip__row">
              <span>Window Back %</span>
              <strong>{point.cumBackPct.toFixed(1)}%</strong>
            </div>
          )}
        </>
      )}
    </div>
  )
}

export default function SelectionVolumeChart({
  view,
  priceBook,
  timeSeries,
  isToss = false,
  metricMode = 'odds',
  timeDomain,
  matchStart,
  bucketed = false,
}) {
  const [chartWidth, setChartWidth] = useState(null)
  const compact = chartWidth != null && chartWidth < 210

  if (view === 'betfair') {
    const isProb = metricMode === 'probability'
    const priceKey = isProb ? 'probability' : 'price'
    const plotWidth = Math.max(100, (chartWidth ?? 420) - 115)
    const fullHour = timeDomain[1] - timeDomain[0] === 60 * 60_000
    const binCount = fullHour ? 60 : Math.max(16, Math.min(120, Math.floor(plotWidth / 7)))
    const data = bucketed ? bucketHistoryFlow(timeSeries, timeDomain, binCount) : timeSeries
    const hasSideFlow = data.some(item => (item.backVol || 0) + (item.layVol || 0) > 0)
    const showDots = data.length <= 4
    const showDate = timeDomain[1] - timeDomain[0] >= 18 * 60 * 60 * 1000
    const axisColor = 'var(--color-text-secondary)'
    const priceColor = 'var(--price-volume-team-color, var(--color-back))'
    const barWidth = bucketed ? Math.max(2, plotWidth / binCount * 0.66) : timeSeries.length > 55 ? 2 : timeSeries.length > 16 ? 4 : 8
    const priceDomain = ([min, max]) => {
      if (bucketed && !isProb) return [1, max]
      const padding = Math.max(isProb ? 0.5 : 0.02, (max - min) * 0.06)
      return [Math.max(isProb ? 0 : 1, min - padding), isProb ? Math.min(100, max + padding) : max + padding]
    }

    return (
      <ResponsiveContainer width="100%" height="100%" onResize={setChartWidth}>
        <ComposedChart data={data} margin={{ top: 12, right: 4, left: 1, bottom: 0 }}>
          <CartesianGrid yAxisId="price" stroke="var(--color-border-light)" strokeDasharray="4 4" vertical={false} />
          <XAxis
            dataKey="timestamp"
            type="number"
            scale="time"
            domain={timeDomain}
            allowDataOverflow
            padding={{ left: 6, right: 6 }}
            ticks={getHistoryTicks(timeDomain, chartWidth > 420 ? 6 : 4)}
            tickFormatter={value => formatHistoryTime(value, showDate)}
            tick={{ fontSize: 10, fill: axisColor }}
            minTickGap={14}
            axisLine={{ stroke: 'var(--color-border-light)' }}
            tickLine={false}
            height={24}
          />
          <YAxis
            yAxisId="price"
            domain={priceDomain}
            allowDataOverflow
            width={46}
            axisLine={false}
            tickLine={false}
            tick={{ fontSize: 10, fill: priceColor, fontWeight: 600 }}
            tickFormatter={v => (isProb ? `${v.toFixed(1)}%` : odds(v))}
          />
          <YAxis
            yAxisId="vol"
            orientation="right"
            scale="linear"
            domain={[0, 'auto']}
            width={bucketed ? 'auto' : 34}
            axisLine={false}
            tickLine={false}
            tick={{ fontSize: 10, fill: axisColor, fontWeight: 600 }}
            tickFormatter={bucketed ? volumeTickFormat.format : compactNum}
          />
          <Tooltip content={<HistoryChartTooltip metricMode={metricMode} />} cursor={{ stroke: 'var(--color-border-light)', strokeDasharray: '3 3' }} />
          {bucketed && matchStart != null && matchStart >= timeDomain[0] && matchStart <= timeDomain[1] && (
            <ReferenceLine yAxisId="price" x={matchStart} stroke="var(--color-profit)" label={{ value: 'In Play', position: 'insideTopLeft', fill: 'var(--color-profit)', fontSize: 11 }} />
          )}
          {hasSideFlow ? (
            <>
              <Bar
                yAxisId="vol"
                stackId="flow"
                dataKey="backVol"
                name="Back"
                fill="var(--color-back)"
                fillOpacity={0.72}
                barSize={barWidth}
                shape={props => <Rectangle {...props} x={props.x + (props.width - barWidth) / 2} width={barWidth} />}
                isAnimationActive={false}
              />
              <Bar
                yAxisId="vol"
                stackId="flow"
                dataKey="layVol"
                name="Lay"
                fill="var(--color-lay)"
                fillOpacity={0.68}
                barSize={barWidth}
                shape={props => <Rectangle {...props} x={props.x + (props.width - barWidth) / 2} width={barWidth} />}
                isAnimationActive={false}
              />
            </>
          ) : (
            <Bar
              yAxisId="vol"
              dataKey="volume"
              name="Volume"
              fill="var(--price-volume-team-color, var(--color-primary-light))"
              fillOpacity={bucketed ? 0.62 : 0.48}
              minPointSize={bucketed ? 2 : 0}
              barSize={barWidth}
              // Closely timed trades can make Recharts shrink every bar to a fraction of a pixel.
              shape={props => <Rectangle {...props} x={props.x + (props.width - barWidth) / 2} width={barWidth} />}
              isAnimationActive={false}
            />
          )}
          {isProb && hasSideFlow && (
            <Line
              yAxisId="price"
              type="monotone"
              dataKey="cumBackPct"
              name="Back Load %"
              stroke="var(--color-profit)"
              strokeWidth={1.6}
              strokeDasharray="4 3"
              dot={false}
              connectNulls
              isAnimationActive={false}
            />
          )}
          <Line
            yAxisId="price"
            type="linear"
            dataKey={priceKey}
            name={isProb ? '% Chance' : 'Price'}
            stroke={priceColor}
            strokeWidth={2}
            dot={showDots ? { r: 2.5, fill: priceColor, strokeWidth: 0 } : false}
            activeDot={{ r: 4, fill: priceColor, stroke: 'var(--color-bg-card)', strokeWidth: 1.5 }}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    )
  }

  return (
    <ResponsiveContainer width="100%" height="100%" onResize={setChartWidth}>
      {view === 'volume' ? (
        <BarChart data={priceBook} margin={{ top: 8, right: 6, left: 0, bottom: 4 }}>
          <CartesianGrid stroke="#e2e8f0" vertical={false} />
          <XAxis
            dataKey="price"
            tickFormatter={odds}
            tick={{ fontSize: 10, fill: '#334155' }}
            axisLine={{ stroke: '#94a3b8' }}
            minTickGap={16}
          />
          <YAxis
            width={compact ? 27 : 38}
            tick={{ fontSize: 10, fill: '#334155' }}
            axisLine={{ stroke: '#94a3b8' }}
            tickFormatter={compactNum}
          />
          <Tooltip
            formatter={money}
            labelFormatter={v => `Odds: ${odds(v)}`}
            contentStyle={{ background: '#fff', border: '1px solid #cbd5e1', borderRadius: 6, fontSize: 11 }}
          />
          <Legend verticalAlign="top" height={24} wrapperStyle={{ fontSize: compact ? '8px' : '10px' }} />
          <Bar dataKey="back" name={isToss ? 'Back Matched' : 'To Back'} fill="#8dd0fa" stroke="#5bb6f5" strokeWidth={0.6} radius={[1, 1, 0, 0]} maxBarSize={24} />
          <Bar dataKey="lay" name={isToss ? 'Lay Matched' : 'To Lay'} fill="#f6c2c9" stroke="#ea9aa5" strokeWidth={0.6} radius={[1, 1, 0, 0]} maxBarSize={24} />
        </BarChart>
      ) : (
        <LineChart data={timeSeries} margin={{ top: 10, right: 6, left: 0, bottom: 6 }}>
          <CartesianGrid stroke="#e2e8f0" vertical={false} />
          <XAxis dataKey="time" tick={{ fontSize: 10 }} minTickGap={30} />
          <YAxis domain={['auto', 'auto']} width={48} tick={{ fontSize: 10 }} />
          <Tooltip formatter={odds} contentStyle={{ background: '#fff', border: '1px solid #cbd5e1', borderRadius: 6, fontSize: 11 }} />
          <Line type="stepAfter" dataKey="price" name="Price" stroke="#c8102e" dot={false} strokeWidth={1.6} />
        </LineChart>
      )}
    </ResponsiveContainer>
  )
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const IST_OFFSET = 330 * MINUTE
const tickIntervals = [MINUTE, 2 * MINUTE, 5 * MINUTE, 10 * MINUTE, 15 * MINUTE, 30 * MINUTE, HOUR, 2 * HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, DAY]

export const historyRanges = [
  { key: 'all', label: 'All Time' },
  { key: '10m', label: '10 min', duration: 10 * MINUTE },
  { key: '1h', label: '1h', duration: HOUR },
  { key: '3h', label: '3h', duration: 3 * HOUR },
  { key: '24h', label: '24h', duration: 24 * HOUR },
  { key: 'inPlay', label: 'In Play' },
]

export function groupHistoryTrades(timeSeries) {
  const points = []
  for (const trade of timeSeries) {
    const { timestamp, price, volume } = trade
    if (!(timestamp > 0 && timestamp <= 8.64e15 && price > 1 && volume > 0)) continue
    const previous = points.at(-1)
    // Retain the last reported price at each timestamp and count every stake at that time.
    const point = { timestamp, price, probability: 100 / price, volume }
    if (previous?.timestamp === timestamp) {
      point.volume += previous.volume
      points[points.length - 1] = point
    } else {
      points.push(point)
    }
  }
  return points
}

/** Group timed trades preserving executed Back/Lay split and cumulative Back share %. */
export function groupHistoryFlow(timeSeries) {
  const points = []
  for (const trade of timeSeries) {
    const { timestamp, price, volume, backVol: rawBack, layVol: rawLay, side } = trade
    if (!(timestamp > 0 && timestamp <= 8.64e15 && price > 1 && volume > 0)) continue
    const backVol = Number.isFinite(rawBack) ? rawBack : (side === 'back' ? volume : 0)
    const layVol = Number.isFinite(rawLay) ? rawLay : (side === 'lay' ? volume : 0)
    const previous = points.at(-1)
    const point = { timestamp, price, probability: 100 / price, volume, backVol, layVol }
    if (previous?.timestamp === timestamp) {
      point.volume += previous.volume
      point.backVol += previous.backVol
      point.layVol += previous.layVol
      points[points.length - 1] = point
    } else {
      points.push(point)
    }
  }
  let runBack = 0
  let runSides = 0
  for (const pt of points) {
    runBack += pt.backVol
    runSides += pt.backVol + pt.layVol
    pt.cumBackPct = runSides > 0 ? Number(((runBack / runSides) * 100).toFixed(1)) : null
  }
  return points
}

/** Bucket flow points over time, recomputing cumulative Back Load % inside the visible domain. */
export function bucketHistoryFlow(points, [start, end], count) {
  const bins = new Map()
  const span = (end - start) / count
  for (const point of points) {
    const index = Math.min(count - 1, Math.max(0, Math.floor((point.timestamp - start) / span)))
    const from = start + index * span
    const prev = bins.get(index)
    bins.set(index, {
      ...point,
      timestamp: from + span / 2,
      from,
      to: from + span,
      volume: (prev?.volume ?? 0) + point.volume,
      backVol: (prev?.backVol ?? 0) + (point.backVol ?? 0),
      layVol: (prev?.layVol ?? 0) + (point.layVol ?? 0),
    })
  }
  const ordered = [...bins.values()].sort((a, b) => a.timestamp - b.timestamp)
  let runBack = 0
  let runSides = 0
  for (const bin of ordered) {
    runBack += bin.backVol
    runSides += bin.backVol + bin.layVol
    bin.cumBackPct = runSides > 0 ? Number(((runBack / runSides) * 100).toFixed(1)) : null
  }
  return ordered
}

// The caller supplies chronologically sorted trades inside the inclusive visible window.
export function bucketHistory(points, [start, end], count) {
  const bins = new Map()
  const span = (end - start) / count
  for (const point of points) {
    const index = Math.min(count - 1, Math.floor((point.timestamp - start) / span))
    const from = start + index * span
    bins.set(index, {
      ...point,
      timestamp: from + span / 2,
      from,
      to: from + span,
      volume: (bins.get(index)?.volume ?? 0) + point.volume,
    })
  }
  return [...bins.values()]
}

export function getHistoryWindow(points, range, matchStart, marketEnd) {
  const duration = historyRanges.find(item => item.key === range)?.duration
  if (duration && marketEnd > 0) return [marketEnd - duration, marketEnd]
  const last = points.at(-1)?.timestamp
  if (last == null || (range === 'inPlay' && !(matchStart > 0 && matchStart <= last))) return null
  const first = points[0].timestamp
  const start = range === 'inPlay' ? matchStart : Math.max(first, last - (duration ?? Infinity))
  return [start, start === last ? last + MINUTE : last]
}

// Preserve the window width while panning and clamp both ends to the selected period.
export function fitHistoryWindow(window, bounds) {
  const width = Math.min(window[1] - window[0], bounds[1] - bounds[0])
  const start = Math.max(bounds[0], Math.min(window[0], bounds[1] - width))
  return [start, start + width]
}

export function moveHistoryWindow(window, bounds, action) {
  const width = window[1] - window[0]
  if (action === 'earlier' || action === 'later') {
    const offset = Math.round(width / 2) * (action === 'earlier' ? -1 : 1)
    return fitHistoryWindow([window[0] + offset, window[1] + offset], bounds)
  }
  const rangeWidth = bounds[1] - bounds[0]
  const targetWidth = action === 'zoomIn'
    ? Math.min(width, Math.max(MINUTE, Math.round(width / 2)))
    : Math.min(rangeWidth, width * 2)
  const start = window[0] + Math.floor((width - targetWidth) / 2)
  return fitHistoryWindow([start, start + targetWidth], bounds)
}

export function getHistoryTicks([start, end], tickCount) {
  const desiredInterval = (end - start) / tickCount
  const step = tickIntervals.find(interval => interval >= desiredInterval) ?? Math.ceil(desiredInterval / DAY) * DAY
  const first = Math.ceil((start + IST_OFFSET) / step) * step - IST_OFFSET
  const ticks = []
  for (let time = first; time <= end; time += step) ticks.push(time)
  return ticks
}

const timeOptions = { hourCycle: 'h23', timeZone: 'Asia/Kolkata' }
const clock = new Intl.DateTimeFormat('en-IN', { ...timeOptions, hour: '2-digit', minute: '2-digit' })
const datedClock = new Intl.DateTimeFormat('en-IN', { ...timeOptions, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
const tooltipClock = new Intl.DateTimeFormat('en-IN', { ...timeOptions, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' })

export const formatHistoryTime = (time, showDate) => (showDate ? datedClock : clock).format(time)
export const formatHistoryTooltipTime = time => `${tooltipClock.format(time)} IST`

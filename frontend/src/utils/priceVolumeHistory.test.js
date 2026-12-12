import test from 'node:test'
import assert from 'node:assert/strict'
import { bucketHistory, bucketHistoryFlow, formatHistoryTime, getHistoryTicks, getHistoryWindow, groupHistoryFlow, groupHistoryTrades, moveHistoryWindow } from './priceVolumeHistory.js'

const minute = 60_000
const end = Date.parse('2026-12-05T18:30:00Z')

test('combines stakes recorded at the same time and uses the last reported price', () => {
  const points = groupHistoryTrades([
    { timestamp: end - minute, price: 4, volume: 15 },
    { timestamp: end, price: 3, volume: 10 },
    { timestamp: end, price: 2.5, volume: 8 },
    { timestamp: end, price: 1, volume: 12 },
    { timestamp: end, price: 10, volume: 0 },
  ])
  assert.deepEqual(points, [
    { timestamp: end - minute, price: 4, probability: 25, volume: 15 },
    { timestamp: end, price: 2.5, probability: 40, volume: 18 },
  ])
})

test('filters retained history by duration and scheduled start', () => {
  const first = end - 30 * 60 * minute
  const points = [{ timestamp: first }, { timestamp: end }]
  assert.deepEqual(getHistoryWindow(points, 'all'), [first, end])
  assert.deepEqual(getHistoryWindow(points, '10m'), [end - 10 * minute, end])
  assert.deepEqual(getHistoryWindow(points, '3h'), [end - 180 * minute, end])
  assert.deepEqual(getHistoryWindow(points, '24h'), [end - 1440 * minute, end])
  assert.deepEqual(getHistoryWindow(points, 'inPlay', end - minute), [end - minute, end])
  assert.equal(getHistoryWindow(points, 'inPlay', end + minute), null)
  assert.equal(getHistoryWindow(points, 'inPlay'), null)
  assert.equal(getHistoryWindow([], 'all'), null)
  assert.deepEqual(getHistoryWindow([{ timestamp: end }], 'all'), [end, end + minute])
})

test('zooms around the current window and pans without leaving recorded history', () => {
  const start = end - 20 * minute
  const bounds = [start, end]
  const window = [end - 10 * minute, end]
  assert.deepEqual(moveHistoryWindow(window, bounds, 'zoomIn'), [end - 7.5 * minute, end - 2.5 * minute])
  assert.deepEqual(moveHistoryWindow(window, bounds, 'earlier'), [end - 15 * minute, end - 5 * minute])
  assert.deepEqual(moveHistoryWindow(window, bounds, 'later'), window)
  assert.deepEqual(moveHistoryWindow(window, bounds, 'zoomOut'), bounds)
  const shortest = [end - minute, end]
  assert.deepEqual(moveHistoryWindow(shortest, bounds, 'zoomIn'), shortest)
  assert.deepEqual(moveHistoryWindow([start, start + 6 * minute], bounds, 'earlier'), [start, start + 6 * minute])
})

test('ticks align to clock intervals in IST', () => {
  const start = Date.parse('2026-12-05T15:46:00Z')
  const ticks = getHistoryTicks([start, start + 180 * minute], 4)
  assert.deepEqual(ticks.map(time => formatHistoryTime(time, false)), ['22:00', '23:00', '00:00'])
})

test('one hour covers the same full market hour for quiet teams and short histories', () => {
  const hour = 60 * minute
  for (const points of [[], [{ timestamp: end - minute }], [{ timestamp: end - 2 * hour }]]) {
    const bounds = getHistoryWindow(points, '1h', null, end)
    assert.deepEqual(bounds, [end - hour, end])
    assert.deepEqual(moveHistoryWindow(bounds, bounds, 'earlier'), bounds)
    assert.deepEqual(moveHistoryWindow(bounds, bounds, 'zoomOut'), bounds)
  }
})

test('intervals sum recorded volume and keep the closing price, including the final trade', () => {
  const points = [0, 1, 10, 30].map((timestamp, index) => ({ timestamp, volume: 10, price: 2 + index }))
  const bins = bucketHistory(points, [0, 30], 3)
  assert.deepEqual(bins.map(({ price, volume, timestamp }) => [price, volume, timestamp]), [
    [3, 20, 5], [4, 10, 15], [5, 10, 25],
  ])
})

test('groupHistoryFlow and bucketHistoryFlow preserve Back/Lay split and cumulative Back Load %', () => {
  const flow = groupHistoryFlow([
    { timestamp: end - 2 * minute, price: 4, volume: 100, backVol: 100, layVol: 0, side: 'back' },
    { timestamp: end - minute, price: 2.5, volume: 100, backVol: 0, layVol: 100, side: 'lay' },
    { timestamp: end, price: 2.0, volume: 200, backVol: 200, layVol: 0, side: 'back' },
  ])
  assert.equal(flow[0].cumBackPct, 100)
  assert.equal(flow[1].cumBackPct, 50)
  assert.equal(flow[2].cumBackPct, 75)

  const bins = bucketHistoryFlow(flow, [end - 2 * minute, end], 2)
  assert.deepEqual(bins.map(b => [b.backVol, b.layVol, b.cumBackPct]), [
    [100, 0, 100],
    [200, 100, 75],
  ])
})

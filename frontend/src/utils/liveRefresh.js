import { isMatchEnded } from './matchTiming.js'
import { providerTimestamp } from '../../../server/utils/providerTotals.mjs'

export const LIVE_REFRESH_MS = 3000
export const snapshotTime = snapshot => providerTimestamp(snapshot?.serverTime) ?? providerTimestamp(snapshot?.observedAt)

// A socket can stay connected while a particular room stops sending data.
// Only a fresh message for this view postpones its next HTTP check.
export function watchLiveUpdates({
  load, apply, onError, onOlder, timeOf = snapshotTime, initial = null, initialMs = 250, intervalMs = LIVE_REFRESH_MS,
  page = document, events = window,
}) {
  let timer
  let stopped = false
  let pending = null
  let revision = 0
  let lastTime = timeOf(initial)
  const schedule = delay => {
    clearTimeout(timer)
    if (!stopped && !page.hidden) timer = setTimeout(check, delay)
  }
  function deliver(value, pushed) {
    if (stopped || !value) return
    const stamp = timeOf(value)
    if (stamp && lastTime && stamp < lastTime) return onOlder?.(value)
    const advances = !stamp || stamp !== lastTime
    if (stamp) lastTime = stamp
    if (pushed && advances) {
      revision++
      schedule(intervalMs)
    }
    apply(value)
  }
  async function check() {
    if (stopped || page.hidden) return
    // Start-to-start cadence, independent of network and rendering latency.
    // Skip a busy tick instead of queueing another large match response.
    schedule(intervalMs)
    if (pending) return
    const controller = new AbortController()
    pending = controller
    const atStart = revision
    try {
      const value = await load(controller.signal)
      if (stopped || controller.signal.aborted) return
      // A late request must not undo an intervening push.
      if (revision === atStart || timeOf(value) > lastTime) deliver(value, false)
      else onOlder?.(value)
    } catch (error) {
      if (!stopped && !controller.signal.aborted && revision === atStart) onError?.(error)
    } finally {
      if (pending === controller) pending = null
    }
  }
  function resume() {
    clearTimeout(timer)
    if (page.hidden) {
      pending?.abort()
      pending = null
    } else check()
  }
  function stop() {
    stopped = true
    pending?.abort()
    clearTimeout(timer)
    page.removeEventListener('visibilitychange', resume)
    events.removeEventListener('market-refresh', resume)
    events.removeEventListener('online', resume)
    events.removeEventListener('pageshow', resume)
  }
  page.addEventListener('visibilitychange', resume)
  events.addEventListener('market-refresh', resume)
  events.addEventListener('online', resume)
  events.addEventListener('pageshow', resume)
  schedule(initialMs)
  return { push: value => deliver(value, true), stop }
}

// Fixture lists and individual market snapshots advance independently.
// Keep a newer market across replicas without losing a new score or status.
export function mergeMarketCards(previous, incoming) {
  if (!previous?.length || !Array.isArray(incoming)) return incoming
  const byId = new Map(previous.map(row => [String(row.matchId), row]))
  return incoming.map(row => {
    const old = byId.get(String(row.matchId))
    if (!old?.snapshotAt || old.snapshotAt <= (row.snapshotAt || 0) || isMatchEnded(row)) return row
    const merged = { ...row, snapshotAt: old.snapshotAt }
    for (const key of ['totalMatched', 'runners', 'matchLoad', 'tossLoad', 'sessionCount', 'sessionDataReady']) {
      if (key in old) merged[key] = old[key]
    }
    return merged
  })
}

// A replica may have a newer price for one match even though it fetched
// the fixture list earlier. Keep the latest fixture order, status and score.
export function mergeMarketFeed(current, incoming, olderList = false) {
  if (!Array.isArray(incoming?.matches) || incoming.feedUnavailable) return olderList ? current : incoming
  if (!olderList) return { ...incoming, matches: mergeMarketCards(current?.matches, incoming.matches) }
  if (!current?.matches) return current
  const matches = mergeMarketCards(incoming.matches, current.matches)
  return matches.some((row, i) => row !== current.matches[i]) ? { ...current, matches } : current
}

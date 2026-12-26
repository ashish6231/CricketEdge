import { getCricketMatches, getSessionMatches, getTennisMatches, getTossMatches } from '../api'
import { getCachedFeed, rememberFeed, getSocket, releaseFeed, requestCricketFeed, requestSessionFeed, requestTennisFeed, requestTossFeed } from '../socket'
import { mergeMarketFeed, watchLiveUpdates } from '../utils/liveRefresh'
import { providerTimestamp } from '../../../server/utils/providerTotals.mjs'

const feeds = {
  cricket: [getCricketMatches, requestCricketFeed],
  tennis: [getTennisMatches, requestTennisFeed],
  toss: [getTossMatches, requestTossFeed],
  session: [getSessionMatches, requestSessionFeed],
}

export function watchMarketFeed(feed, apply, onError, detailId) {
  const socket = getSocket()
  const [load, subscribe] = feeds[feed]
  let current = getCachedFeed(feed)
  const unavailable = payload => payload?.feedUnavailable || !Array.isArray(payload?.matches)
    || (feed === 'cricket' && !payload.matches.length)
  function deliver(payload, olderList = false) {
    if (unavailable(payload)) {
      onError?.({ detail: 'Feed delayed. Retrying automatically.' })
      return
    }
    const next = mergeMarketFeed(current, payload, olderList)
    if (!next || next === current) return
    if (Array.isArray(next.matches) && !next.feedUnavailable) {
      current = next
      rememberFeed(feed, next)
      const stamp = next.matches.reduce((time, row) => Math.max(time, row.snapshotAt || 0),
        providerTimestamp(next.updatedAt) || 0)
      if (!detailId && stamp) window.dispatchEvent(new CustomEvent('data-refreshed', { detail: { time: new Date(stamp) } }))
    }
    apply(next)
  }
  const updates = watchLiveUpdates({
    initial: current,
    load: signal => feed === 'tennis' ? load(signal) : load(undefined, signal),
    timeOf: payload => unavailable(payload) ? null : providerTimestamp(payload.updatedAt),
    apply: deliver,
    onOlder: payload => deliver(payload, true),
    onError,
  })
  // Empty socket messages during startup must not postpone the HTTP retry.
  const onFeed = payload => unavailable(payload) ? deliver(payload) : updates.push(payload)
  socket.on(`${feed}:matches`, onFeed)
  subscribe()
  return () => {
    updates.stop()
    socket.off(`${feed}:matches`, onFeed)
    releaseFeed(feed)
  }
}

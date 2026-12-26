import { getCricketMatches, getSessionMatches, getTennisMatches, getTossMatches } from '../api'
import { getSocket, releaseFeed, requestCricketFeed, requestSessionFeed, requestTennisFeed, requestTossFeed } from '../socket'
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
  let current
  function deliver(payload, olderList = false) {
    const next = mergeMarketFeed(current, payload, olderList)
    if (!next || next === current) return
    if (Array.isArray(next.matches) && !next.feedUnavailable) {
      current = next
      const stamp = next.matches.reduce((time, row) => Math.max(time, row.snapshotAt || 0),
        providerTimestamp(next.updatedAt) || 0)
      if (!detailId && stamp) window.dispatchEvent(new CustomEvent('data-refreshed', { detail: { time: new Date(stamp) } }))
    }
    apply(next)
  }
  const updates = watchLiveUpdates({
    load,
    timeOf: payload => providerTimestamp(payload?.updatedAt),
    apply: deliver,
    onOlder: payload => deliver(payload, true),
    onError,
  })
  socket.on(`${feed}:matches`, updates.push)
  subscribe()
  return () => {
    updates.stop()
    socket.off(`${feed}:matches`, updates.push)
    releaseFeed(feed)
  }
}

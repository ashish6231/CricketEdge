import { getCricketMatches, getSessionMatches, getTennisMatches, getTossMatches } from '../api'
import { getSocket, releaseFeed, requestCricketFeed, requestSessionFeed, requestTennisFeed, requestTossFeed } from '../socket'
import { mergeMarketCards, watchLiveUpdates } from '../utils/liveRefresh'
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
  let previous
  const updates = watchLiveUpdates({
    load,
    timeOf: payload => providerTimestamp(payload?.updatedAt),
    apply(payload) {
      if (Array.isArray(payload.matches) && !payload.feedUnavailable) {
        const stamp = providerTimestamp(payload.updatedAt)
        if (!detailId && stamp) window.dispatchEvent(new CustomEvent('data-refreshed', { detail: { time: new Date(stamp) } }))
        previous = mergeMarketCards(previous, payload.matches)
        apply({ ...payload, matches: previous })
      } else apply(payload)
    },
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

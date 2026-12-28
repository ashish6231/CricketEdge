import { snapshotTime } from './utils/liveRefresh.js';
import { io } from 'socket.io-client';
import { isCompleteMatchBundle, hasMatchReadings } from './utils/matchBundle.js';
import { applyFeedDelta } from './utils/feedDelta.js';

let socket = null;
const activeFeeds = new Set();
const requestedFeeds = new Set();
const feedCache = new Map();
const staleFeedCache = new Map();

// Global prefetch cache — stores match bundles pushed by server on connect
// MatchDetail reads from this for instant zero-wait rendering
const matchBundleCache = new Map();

// sessionStorage keys
const SS_MATCHES_KEY = '_cx_matches';
const SS_BUNDLE_PREFIX = '_cx_b_';

// Session storage can outlive the signed-in account, including earlier market signals.
function hasPrivateSignals(bundle) {
  const snapshot = bundle?.cricket;
  return snapshot?.marketSignals || snapshot?.trueMarketLoad || snapshot?.syntheticSupport ||
    snapshot?.preMatchFlow || snapshot?.preMatchFlowClosed != null ||
    bundle?.toss?.marketSignals || bundle?.toss?.trueMarketLoad || bundle?.toss?.syntheticSupport;
}

// Parse only the requested detail. A page visit used to synchronously
// deserialize every stored trade history before React could paint.
const recentDetails = new Map();
export function rememberDetail(kind, id, value) {
  if (!value || value.error) return;
  const key = kind + ':' + id;
  const old = recentDetails.get(key);
  if (snapshotTime(old) && (snapshotTime(value) || 0) < snapshotTime(old)) return;
  recentDetails.delete(key);
  recentDetails.set(key, value);
  if (recentDetails.size > 12) recentDetails.delete(recentDetails.keys().next().value);
}
export function recentDetail(kind, id) {
  const direct = recentDetails.get(kind + ':' + id);
  const bundled = getMatchBundle(id)?.[kind];
  return !bundled || bundled.error || (direct && snapshotTime(direct) >= snapshotTime(bundled)) ? direct : bundled;
}

function persistBundle(matchId, bundle) {
  try {
    const key = String(matchId);
    if (hasPrivateSignals(bundle) || bundle.toss || bundle.session) {
      sessionStorage.removeItem(SS_BUNDLE_PREFIX + key);
      return;
    }
    const encoded = JSON.stringify(bundle);
    if (encoded.length > 350000) {
      sessionStorage.removeItem(SS_BUNDLE_PREFIX + key);
      return;
    }
    // Keep index of all stored matchIds
    const raw = sessionStorage.getItem(SS_MATCHES_KEY);
    const list = raw ? JSON.parse(raw) : [];
    const keys = [...list.filter(id => String(id) !== key), key];
    while (keys.length > 8) sessionStorage.removeItem(SS_BUNDLE_PREFIX + keys.shift());
    sessionStorage.setItem(SS_MATCHES_KEY, JSON.stringify(keys));
    sessionStorage.setItem(SS_BUNDLE_PREFIX + key, encoded);
  } catch { }
}

export function getMatchBundle(matchId) {
  const key = String(matchId);
  if (matchBundleCache.has(key)) return matchBundleCache.get(key);
  try {
    const raw = sessionStorage.getItem(SS_BUNDLE_PREFIX + key);
    if (!raw) return null;
    const value = JSON.parse(raw);
    if (hasPrivateSignals(value) || value?.toss || value?.session || value?._seeded || !isCompleteMatchBundle(value)) {
      sessionStorage.removeItem(SS_BUNDLE_PREFIX + key);
      return null;
    }
    matchBundleCache.set(key, value);
    return value;
  } catch { return null; }
}

export function setMatchBundle(matchId, bundle) {
  const previous = getMatchBundle(matchId);
  if (bundle === previous || !bundle || bundle.error) return bundle;
  let next = bundle;
  if (previous && !previous._seeded && Boolean(hasPrivateSignals(previous)) === Boolean(hasPrivateSignals(bundle))) {
    for (const field of ['cricket', 'toss', 'session', 'crex']) {
      const stamp = snapshotTime(bundle?.[field]);
      const prior = previous[field];
      if (!prior || prior.error) continue;
      const emptyHeader = field === 'cricket' && hasMatchReadings(prior) && !hasMatchReadings(bundle[field]);
      if (emptyHeader || bundle[field] == null || bundle[field].error || (stamp && stamp < snapshotTime(prior))) {
        next = { ...next, [field]: prior };
      }
    }
  }
  matchBundleCache.delete(String(matchId));
  matchBundleCache.set(String(matchId), next);
  while (matchBundleCache.size > 20) matchBundleCache.delete(matchBundleCache.keys().next().value);
  persistBundle(matchId, next);
  return next;
}

export function getSocket() {
  if (socket) return socket;

  const rawUrl = import.meta.env?.VITE_API_URL || '';
  const serverUrl = rawUrl ? rawUrl.replace(/\/api\/?$/, '').replace(/\/$/, '') : window.location.origin;

  const token = localStorage.getItem('auth_token')
    || (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('pending_token') : null)
    || null;

  socket = io(serverUrl, {
    // Avoid the polling handshake on normal networks; retain fallback for restricted ones.
    transports: ['websocket', 'polling'],
    tryAllTransports: true,
    autoConnect: typeof document === 'undefined' || !document.hidden,
    auth: { token, feedDeltas: true },
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 60000,
    // Exponential backoff factor
    randomizationFactor: 0.5,
    timeout: 20000,
    // Reuse existing connection — don't create new socket on hot reload
    forceNew: false,
  });

  socket.on('connect', () => {
    // Upgrade transport log only in dev
    if (import.meta.env.DEV) {
      console.log('🟢 Socket connected:', socket.id, '| transport:', socket.io.engine.transport.name);
    }
    requestedFeeds.clear();
    for (const feed of activeFeeds) requestFeed(feed);
    // Re-subscribe to any active match rooms (e.g. after tab resume)
    for (const [mid, sport] of activeSubscriptions.entries()) {
      socket.emit('match:subscribe', { matchId: mid, sport });
    }
  });

  socket.on('disconnect', () => requestedFeeds.clear());

  socket.on('connect_error', () => {
    if (!socket) return;
    socket.auth = {
      token: localStorage.getItem('auth_token') || null,
      feedDeltas: true,
    };
  });

  for (const feed of ['cricket', 'toss', 'tennis', 'session']) {
    socket.on(`${feed}:matches`, payload => {
      feedCache.set(feed, payload);
      if (!payload?.feedUnavailable && Array.isArray(payload?.matches) && !staleFeedCache.has(feed)) staleFeedCache.set(feed, payload);
    });
  }
  socket.on('feed:delta', delta => {
    if (!activeFeeds.has(delta?.feed)) return;
    const payload = applyFeedDelta(feedCache.get(delta.feed), delta);
    if (!payload) {
      socket.emit(`feed:${delta.feed}`, { force: true });
      return;
    }
    // Deliver the reconstructed snapshot locally through the same listeners as
    // a full feed. Calling emit() here would send it back across the network.
    for (const listener of socket.listeners(`${delta.feed}:matches`).slice()) listener(payload);
  });

  socket.io.engine?.on('upgrade', () => {
    if (import.meta.env.DEV) {
      console.log('⬆️ Transport upgraded to websocket');
    }
  });

  // Cache all prefetched match bundles pushed by server on connect
  socket.on('match:prefetch', (bundle) => {
    if (bundle?.matchId && isCompleteMatchBundle(bundle)) setMatchBundle(bundle.matchId, bundle);
  });

  // Also cache bundles received via normal subscribe flow
  socket.on('match:bundle', (bundle) => {
    if (bundle?.matchId && isCompleteMatchBundle(bundle)) setMatchBundle(bundle.matchId, bundle);
  });

  // List cards already travel in navigation state. Avoid serializing
  // every match into sessionStorage on every socket tick.
  return socket;
}

const activeSubscriptions = new Map();

// Automatic bandwidth saver: pause socket when tab is hidden (idle background users consume 0 bandwidth)
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (socket) {
        if (import.meta.env?.DEV) console.log('⏸️ [Socket] tab hidden -> disconnecting socket to save bandwidth');
        socket.disconnect();
      }
    } else {
      if (socket && !socket.connected) {
        if (import.meta.env?.DEV) console.log('▶️ [Socket] tab visible -> reconnecting socket');
        socket.connect();
      }
    }
  });
}

export function updateSocketAuth(token) {
  const accountChanged = !socket || socket.auth?.token !== token;
  if (accountChanged) {
    try {
      const keys = JSON.parse(sessionStorage.getItem(SS_MATCHES_KEY) || '[]');
      for (const key of keys) sessionStorage.removeItem(SS_BUNDLE_PREFIX + key);
      sessionStorage.removeItem(SS_MATCHES_KEY);
      sessionStorage.removeItem('_cx_matches_list');
    } catch { }
  }
  recentDetails.clear();
  feedCache.clear();
  staleFeedCache.clear();
  for (const [key, bundle] of matchBundleCache) {
    if (hasPrivateSignals(bundle) || accountChanged) matchBundleCache.delete(key);
  }
  if (!socket) return;
  socket.auth = { token, feedDeltas: true };
  if (document.hidden) return;
  // Only reconnect if currently connected — avoids double-connect on slow networks
  if (socket.connected) {
    socket.disconnect().connect();
  } else {
    socket.connect();
  }
}

export function subscribeMatch(matchId, sport = 'cricket') {
  const s = getSocket();
  if (s && matchId) {
    const mid = String(matchId);
    if (activeSubscriptions.get(mid) === sport) return;
    activeSubscriptions.set(mid, sport);
    if (s.connected) {
      s.emit('match:subscribe', { matchId: String(matchId), sport });
    }
  }
}

export function unsubscribeMatch(matchId) {
  activeSubscriptions.delete(String(matchId));
  const s = socket;
  if (s && matchId) {
    if (s.connected) {
      s.emit('match:unsubscribe', { matchId: String(matchId) });
    }
  }
}

function requestFeed(feed) {
  activeFeeds.add(feed);
  const s = getSocket();
  if (s.connected && !requestedFeeds.has(feed)) {
    requestedFeeds.add(feed);
    s.emit(`feed:${feed}`);
  }
}

export function requestCricketFeed() { requestFeed('cricket'); }
export function requestTossFeed() { requestFeed('toss'); }
export function requestTennisFeed() { requestFeed('tennis'); }
export function requestSessionFeed() { requestFeed('session'); }

export function rememberFeed(feed, payload) {
  // Keep the Socket.IO delta baseline independent of HTTP list snapshots.
  staleFeedCache.set(feed, payload);
}

export function getCachedFeed(feed) {
  return staleFeedCache.get(feed) || feedCache.get(feed) || null;
}

export function releaseFeed(feed) {
  if (!['cricket', 'toss', 'tennis', 'session'].includes(feed)) return;
  activeFeeds.delete(feed);
  requestedFeeds.delete(feed);
  feedCache.delete(feed);
  if (socket?.connected) socket.emit('feed:unsubscribe', feed);
}

import { snapshotTime } from './utils/liveRefresh.js';
import { io } from 'socket.io-client';
import { isCompleteMatchBundle } from './utils/matchBundle.js';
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
  return snapshot?.marketSignals || snapshot?.trueMarketLoad || snapshot?.syntheticSupport;
}

// Restore match bundles from sessionStorage into memory cache on module load
try {
  const raw = sessionStorage.getItem(SS_MATCHES_KEY);
  if (raw) {
    const list = JSON.parse(raw);
    if (Array.isArray(list)) {
      list.forEach(matchId => {
        const b = sessionStorage.getItem(SS_BUNDLE_PREFIX + matchId);
        if (!b) return;
        const bundle = JSON.parse(b);
        if (hasPrivateSignals(bundle)) sessionStorage.removeItem(SS_BUNDLE_PREFIX + matchId);
        else matchBundleCache.set(String(matchId), bundle);
      });
    }
  }
} catch { }

function persistBundle(matchId, bundle) {
  try {
    const key = String(matchId);
    if (hasPrivateSignals(bundle)) {
      sessionStorage.removeItem(SS_BUNDLE_PREFIX + key);
      return;
    }
    sessionStorage.setItem(SS_BUNDLE_PREFIX + key, JSON.stringify(bundle));
    // Keep index of all stored matchIds
    const raw = sessionStorage.getItem(SS_MATCHES_KEY);
    const list = raw ? JSON.parse(raw) : [];
    if (!list.includes(key)) {
      list.push(key);
      // Cap at 30 entries — remove oldest
      if (list.length > 30) list.splice(0, list.length - 30);
      sessionStorage.setItem(SS_MATCHES_KEY, JSON.stringify(list));
    }
  } catch { }
}

export function getMatchBundle(matchId) {
  return matchBundleCache.get(String(matchId)) || null;
}

export function setMatchBundle(matchId, bundle) {
  const previous = getMatchBundle(matchId);
  let next = bundle;
  if (previous && !previous._seeded && Boolean(hasPrivateSignals(previous)) === Boolean(hasPrivateSignals(bundle))) {
    for (const field of ['cricket', 'toss', 'session', 'crex']) {
      const stamp = snapshotTime(bundle?.[field]);
      if (stamp && stamp < snapshotTime(previous[field])) next = { ...next, [field]: previous[field] };
    }
  }
  matchBundleCache.set(String(matchId), next);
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
      staleFeedCache.set(feed, payload);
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

  // When cricket list arrives, seed bundle cache from each match's embedded snapshot
  socket.on('cricket:matches', (payload) => {
    const matches = payload?.matches || [];
    // Persist the full matches list for instant restore on next page load
    try {
      sessionStorage.setItem('_cx_matches_list', JSON.stringify(matches));
    } catch { }
    matches.forEach(m => {
      if (!m?.matchId) return;
      const existing = matchBundleCache.get(String(m.matchId));
      if (!existing || existing._seeded) {
        const bundle = {
          matchId: String(m.matchId),
          cricket: {
            ...(m.snapshot || {}),
            teamNames: m.snapshot?.teamNames || m.matchName?.split(' v ').map(s => s.trim()) || [],
            competitionName: m.competitionName || m.snapshot?.competitionName || '',
            startTime: m.startTime || m.snapshot?.startTime || null,
            inPlay: m.inPlay || false,
            status: m.status || '',
            totalMatched: m.totalMatched || 0,
            runners: m.runners || [],
            matchLoad: m.matchLoad || null,
          },
          toss: null,
          session: null,
          crex: m.crex || null,
          _seeded: true,
        };
        matchBundleCache.set(String(m.matchId), bundle);
        persistBundle(m.matchId, bundle);
      }
    });
  });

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
  for (const [key, bundle] of matchBundleCache) {
    if (hasPrivateSignals(bundle)) matchBundleCache.delete(key);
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

export function getCachedFeed(feed) {
  return feedCache.get(feed) || staleFeedCache.get(feed) || null;
}

export function releaseFeed(feed) {
  if (!['cricket', 'toss', 'tennis', 'session'].includes(feed)) return;
  activeFeeds.delete(feed);
  requestedFeeds.delete(feed);
  feedCache.delete(feed);
  if (socket?.connected) socket.emit('feed:unsubscribe', feed);
}

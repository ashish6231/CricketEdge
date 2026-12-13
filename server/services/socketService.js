/**
 * socketService.js
 * Manages WebSocket connections, room subscriptions, and real-time broadcasts.
 */

const { resolveBearerUser } = require('../middleware/auth');
const dataCache = require('./dataCache');
const matchPayloadService = require('./matchPayloadService');
const prisma = require('../db/prisma');
const { hasFeatureAccess } = require('../lib/subscriptionAccess');
const { isEndedMatch } = require('../lib/guestMatchAccess');
const { getSiteModeSync } = require('../lib/siteSettings');
const telegramService = require('./telegramService');
const { fingerprintMatchBundle, fingerprintBundleSection, fingerprintBundleSections, diffMatchBundle } = require('../utils/matchBundleFingerprint');
const { pickCrexListOdds } = require('../utils/payloadTrim');
const { snapshotFeed, diffFeed } = require('../utils/feedDelta');

async function passesTelegramGate(user) {
  if (!user || !telegramService.GATE_ENABLED) return true;
  if (user.role === 'admin' || user.role === 'superadmin') return true;
  if (!user.telegramId) return false;
  try {
    const check = await telegramService.checkMembership(user.telegramId);
    return Boolean(check?.isMember);
  } catch {
    return false;
  }
}

let _io = null;
let remoteDemand={ids:[],tennisIds:[],clients:0,feeds:[],at:0};
let demandPending=null;
function localDemand() {
  const rooms=_io?.sockets?.adapter?.rooms;
  const matches=[...(rooms||[])].filter(([room,sockets])=>room.startsWith('match:') && sockets.size).map(([room,sockets])=>{
    const matchId=room.slice(6);
    const sport=[...sockets].map(id=>_io.sockets.sockets.get(id)?.matchSports?.get(matchId)).find(Boolean)||'cricket';
    return {matchId,sport};
  });
  return {ids:matches.map(match=>match.matchId),tennisIds:matches.filter(match=>match.sport==='tennis').map(match=>match.matchId),
    clients:_io?.engine?.clientsCount||0,
    feeds:Object.keys(FEED_BUILDERS).filter(feed=>rooms?.get(`feed:${feed}`)?.size>0)};
}
async function refreshClusterDemand() {
  if(!process.env.REDIS_URL || !_io?.serverSideEmitWithAck)return;
  if(demandPending)return demandPending;
  demandPending=_io.serverSideEmitWithAck('worker:demand').then(replies=>{
    remoteDemand={ids:[...new Set(replies.flatMap(value=>value.ids||[]))],tennisIds:[...new Set(replies.flatMap(value=>value.tennisIds||[]))],clients:replies.reduce((sum,value)=>sum+(value.clients||0),0),
      feeds:[...new Set(replies.flatMap(value=>value.feeds||[]))],at:Date.now()};
  }).catch(()=>{if(Date.now()-remoteDemand.at>30000)remoteDemand={ids:[],tennisIds:[],clients:0,feeds:[],at:0}}).finally(()=>{demandPending=null});
  return demandPending;
}

// userId -> activeToken cache (updated on login/logout events)
const _activeTokenCache = new Map();
let _tokenCacheUpdatedAt = 0;

const _lastCrexLiveFps = new Map();
const _lastBundleFps = new Map();
const _lastBundleBroadcastAt = new Map();
const _bundleTrailingTimers = new Map();
const _bundleInFlight = new Map();
// Detail snapshots arrive on the worker's 10s cadence. A 60s send throttle
// made open match pages appear frozen even when newer data was already cached.
const MATCH_BUNDLE_BROADCAST_INTERVAL_MS = Math.max(5000, parseInt(process.env.MATCH_BUNDLE_BROADCAST_INTERVAL_MS, 10) || 5000);
const FEED_BUILDERS = {
  cricket: () => matchPayloadService.getCricketMatchesPayload(),
  toss: () => matchPayloadService.getTossMatchesPayload(),
  tennis: () => matchPayloadService.getTennisMatchesPayload(),
  session: () => matchPayloadService.getSessionMatchesPayload(),
};
const _feedInFlight = new Map();

function deliverFeed(socket, feed, next, force = false) {
  socket.feedStates ||= new Map();
  const previous = socket.feedStates.get(feed);
  const version = (previous?.version || 0) + 1;
  const delta = previous && !force ? diffFeed(previous.snapshot, next) : null;
  if (previous && !force && !delta) return;
  const full = { ...next.payload, version };
  const update = delta && { ...delta, feed, baseVersion: previous.version, version };
  if (socket.handshake.auth?.feedDeltas !== false && update &&
      Buffer.byteLength(JSON.stringify(update)) < Buffer.byteLength(JSON.stringify(full))) {
    socket.emit('feed:delta', update);
  } else {
    socket.emit(`${feed}:matches`, full);
  }
  socket.feedStates.set(feed, { snapshot: next, version });
}

async function publishFeed(feed, onlySocket = null, force = false) {
  // Coalesce overlapping ingestion events and subscription requests.
  let pending = _feedInFlight.get(feed);
  if (!pending) {
    pending = Promise.resolve().then(FEED_BUILDERS[feed]).then(snapshotFeed);
    _feedInFlight.set(feed, pending);
  }
  try {
    const snapshot = await pending;
    if (onlySocket) {
      if (onlySocket.connected && onlySocket.rooms.has(`feed:${feed}`)) deliverFeed(onlySocket, feed, snapshot, force);
    } else {
      const room = _io.sockets.adapter?.rooms?.get(`feed:${feed}`);
      for (const id of room || []) {
        const socket = _io.sockets.sockets.get(id);
        if (socket) deliverFeed(socket, feed, snapshot);
      }
    }
  } finally {
    if (_feedInFlight.get(feed) === pending) _feedInFlight.delete(feed);
  }
}

async function _refreshActiveTokenCache() {
  // Collect all authenticated userIds currently connected
  if (!_io) return;
  const userIds = new Set();
  for (const [, socket] of _io.sockets.sockets) {
    if (socket.userId) userIds.add(socket.userId);
  }
  if (!userIds.size) return;

  try {
    const rows = await prisma.user.findMany({
      where: { id: { in: [...userIds] } },
      select: { id: true, activeToken: true },
    });
    rows.forEach(r => _activeTokenCache.set(r.id, r.activeToken));
    _tokenCacheUpdatedAt = Date.now();
  } catch {}
}

function _checkSessionsAndKickStale() {
  if (!_io) return;
  for (const [, socket] of _io.sockets.sockets) {
    if (!socket.userId || !socket.token) continue;
    const activeToken = _activeTokenCache.get(socket.userId);
    if (activeToken === undefined) continue; // not in cache yet
    if (!activeToken || activeToken !== socket.token) {
      socket.emit('session:replaced', {
        code: 'SESSION_REPLACED',
        message: 'Aapka account kisi doosre device par login ho gaya hai. Yahan se logout ho gaya.',
      });
      socket.disconnect(true);
    }
  }
}

function init(io) {
  _io = io;
  for (const timer of _bundleTrailingTimers.values()) clearTimeout(timer);
  _bundleTrailingTimers.clear();
  _lastBundleBroadcastAt.clear();
  _lastBundleFps.clear();
  _bundleInFlight.clear();
  remoteDemand={ids:[],tennisIds:[],clients:0,feeds:[],at:0};
  io.on('worker:demand',done=>{if(typeof done==='function')done(localDemand())});
  io.on('worker:wake',()=>{
    refreshClusterDemand().then(()=>{
      if(process.env.INGESTION_ENABLED==='false')return;
      require('./scraper-crex').wakeUp?.();
      require('./scraper-tennisliveload').wakeUp?.();
    });
  });

  // 1. Auth middleware — require auth.token (never URL query string), allow explicit guests without token
  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token;
    if (token) {
      try {
        const result = await resolveBearerUser(token);
        if (!result.user) {
          return next(new Error(result.errorBody?.code || 'INVALID_TOKEN'));
        }
        socket.userId = result.user.id || result.user.userId;
        socket.token = token;
        socket.user = result.user;
        socket.join(`user:${socket.userId}`);
        if (socket.user.role === 'superadmin') socket.join('superadmins');
      } catch (err) {
        return next(new Error('AUTH_ERROR'));
      }
    } else {
      socket.user = null;
      socket.isGuest = true;
    }
    next();
  });

  // 2. Client connection & subscriptions
  io.on('connection', async (socket) => {
    if(process.env.REDIS_URL)io.serverSideEmit('worker:wake');
    // Wake up background workers if they were in idle sleep mode
    try {
      const crexWorker = require('./scraper-crex');
      const tllWorker = require('./scraper-tennisliveload');
      crexWorker.wakeUp?.();
      tllWorker.wakeUp?.();
    } catch {}

    // Match Room Subscription (When user opens MatchDetail)
    socket.on('match:subscribe', async (data) => {
      const matchId = typeof data === 'object' ? data?.matchId : data;
      const sport = typeof data === 'object' ? (data?.sport || 'cricket') : 'cricket';
      if (!matchId) return;
      socket.matchRequests ||= new Map();
      const requestKey = String(matchId);
      if (socket.matchRequests.has(requestKey) || socket.rooms.has(`match:${matchId}`)) return;
      const request = {};
      socket.matchRequests.set(requestKey, request);

      // Instantly deliver the latest cached bundle to this subscriber
      try {
        if (socket.token) socket.user = (await resolveBearerUser(socket.token)).user || null;
        if (!(await passesTelegramGate(socket.user))) {
          socket.emit('match:bundle', {
            error: 'telegram_required',
            code: socket.user?.telegramId ? 'LEFT_GROUP' : 'TELEGRAM_NOT_LINKED',
            message: 'Join @cricedge_online Telegram channel to access match details.',
            matchId: String(matchId),
          });
          return;
        }
        const bundle = await matchPayloadService.getMatchBundlePayload(matchId, socket.user, sport);
        if (!socket.connected || socket.matchRequests.get(requestKey) !== request) return;
        if (bundle?.error) {
          // If login or subscription is required, emit error directly and do not join room
          socket.emit('match:bundle', bundle);
          return;
        }

        const room = `match:${matchId}`;
        socket.matchSports ||= new Map();
        socket.matchSports.set(String(matchId), sport);
        const roomAlreadyActive = (_io.sockets.adapter?.rooms?.get(room)?.size || 0) > 0;
        socket.join(room);

        if (sport === 'session') {
          try {
            const sessionInfo = (dataCache.getSessionMatches?.() || []).find(match => String(match.matchId || match.id) === String(matchId));
            const cricketInfo = (dataCache.getCricketMatches?.() || []).find(match => String(match.matchId || match.id) === String(matchId));
            const endedSession = isEndedMatch(sessionInfo || cricketInfo);
            if (!endedSession || !bundle?.session) {
              const tllWorker = require('./scraper-tennisliveload');
              tllWorker.triggerImmediateSessionFetch?.(matchId, { coldEnded: endedSession });
            }
          } catch {}
        } else if (sport === 'tennis' && !roomAlreadyActive && process.env.INGESTION_ENABLED !== 'false') {
          try {
            const info = (dataCache.getTennisMatches?.() || []).find(match => String(match.matchId || match.id) === String(matchId));
            const endedTennis = isEndedMatch(info);
            if (!endedTennis || !bundle?.cricket) {
              const tllWorker = require('./scraper-tennisliveload');
              tllWorker.triggerImmediateTennisFetch?.(matchId, { coldEnded: endedTennis });
            }
          } catch {}
        } else if (sport === 'cricket' && !roomAlreadyActive && process.env.INGESTION_ENABLED !== 'false') {
          try {
            const info = (dataCache.getCricketMatches?.() || []).find(match => String(match.matchId) === String(matchId));
            const endedCricket = isEndedMatch(info);
            if (!endedCricket || !bundle?.cricket) {
              const tllWorker = require('./scraper-tennisliveload');
              tllWorker.triggerImmediateMatchFetch?.(matchId, {
                notifySubscribers: true,
                skipOdds: endedCricket,
                coldEnded: endedCricket,
              });
            }
          } catch {}
        }

        if (bundle) {
          socket.emit('match:bundle', bundle);
          const midKey = String(matchId);
          socket.lastBundleFingerprint = fingerprintMatchBundle(bundle);
          socket.lastBundleFingerprints ||= new Map();
          socket.lastBundleFingerprints.set(midKey, socket.lastBundleFingerprint);
          socket.lastBundleSections ||= new Map();
          socket.lastBundleSections.set(midKey, fingerprintBundleSections(bundle));
          // Start the room cadence only for its first subscriber. A later viewer
          // must not postpone the minute update for viewers already in the room.
          if (!roomAlreadyActive) {
            _lastBundleFps.set(midKey, socket.lastBundleFingerprint);
            _lastBundleBroadcastAt.set(midKey, Date.now());
          }
        }
      } catch (err) {
        socket.emit(`match:error:${matchId}`, { error: err.message });
      } finally {
        if (socket.matchRequests.get(requestKey) === request) socket.matchRequests.delete(requestKey);
      }
    });

    socket.on('match:unsubscribe', (data) => {
      const matchId = typeof data === 'object' ? data?.matchId : data;
      if (matchId) {
        const mid = String(matchId);
        socket.matchRequests?.delete(mid);
        socket.matchSports?.delete(mid);
        socket.lastBundleSections?.delete(mid);
        socket.lastBundleFingerprints?.delete(mid);
        socket.leave(`match:${matchId}`);
        if (!(_io?.sockets?.adapter?.rooms?.get(`match:${mid}`)?.size > 0)) {
          const timer = _bundleTrailingTimers.get(mid);
          if (timer) {
            clearTimeout(timer);
            _bundleTrailingTimers.delete(mid);
          }
        }
      }
    });

    for (const feed of Object.keys(FEED_BUILDERS)) {
      socket.on(`feed:${feed}`, async (options) => {
        const room = `feed:${feed}`;
        if (socket.rooms.has(room) && !options?.force) return;
        socket.join(room);
        try { await publishFeed(feed, socket, true); } catch {}
      });
    }

    socket.on('feed:unsubscribe', (feed) => {
      if (Object.hasOwn(FEED_BUILDERS, feed)) {
        socket.leave(`feed:${feed}`);
        socket.feedStates?.delete(feed);
      }
    });

  });

  console.log('⚡ SocketService initialized with real-time broadcasting channels');
}

/**
 * Sends a match room bundle only when user-visible data changed.
 * All ingestion paths use this function so overlapping Redis events cannot
 * broadcast the same large payload more than once.
 */
function broadcastMatchBundle(matchId, options = {}) {
  const mid = String(matchId || '');
  if (_bundleInFlight.has(mid)) return _bundleInFlight.get(mid);
  const pending = _broadcastMatchBundle(matchId, options).finally(() => {
    if (_bundleInFlight.get(mid) === pending) _bundleInFlight.delete(mid);
  });
  _bundleInFlight.set(mid, pending);
  return pending;
}

async function _broadcastMatchBundle(matchId, options = {}) {
  if (!_io || !matchId) return false;

  const mid = String(matchId);
  const roomName = `match:${mid}`;
  const room = _io.sockets.adapter?.rooms?.get(roomName);
  if (!room || room.size === 0) {
    const timer = _bundleTrailingTimers.get(mid);
    if (timer) {
      clearTimeout(timer);
      _bundleTrailingTimers.delete(mid);
    }
    return false;
  }

  const now = Date.now();
  const lastAt = _lastBundleBroadcastAt.get(mid) || 0;
  const elapsed = now - lastAt;
  if (!options.force && elapsed < MATCH_BUNDLE_BROADCAST_INTERVAL_MS) {
    if (!_bundleTrailingTimers.has(mid)) {
      const delay = Math.max(25, MATCH_BUNDLE_BROADCAST_INTERVAL_MS - elapsed);
      const timer = setTimeout(() => {
        _bundleTrailingTimers.delete(mid);
        broadcastMatchBundle(mid).catch(() => {});
      }, delay);
      timer.unref?.();
      _bundleTrailingTimers.set(mid, timer);
    }
    return false;
  }

  const existingTimer = _bundleTrailingTimers.get(mid);
  if (existingTimer) {
    clearTimeout(existingTimer);
    _bundleTrailingTimers.delete(mid);
  }
  const groups = new Map();
  let sent = false;
  await Promise.all([...room].map(async id => {
    const socket = _io.sockets.sockets.get(id);
    if (!socket) return;
    try {
      if (socket.token) socket.user = (await resolveBearerUser(socket.token)).user || null;
      const user = socket.user;
      if (!(await passesTelegramGate(user))) {
        socket.emit('match:bundle', {
          error: 'telegram_required',
          code: user?.telegramId ? 'LEFT_GROUP' : 'TELEGRAM_NOT_LINKED',
          message: 'Join @cricedge_online Telegram channel to access match details.',
          matchId: mid,
        });
        socket.leave(roomName);
        return;
      }
      const sport = socket.matchSports?.get(mid) || 'cricket';
      const key = JSON.stringify([sport, user?.role, user?.subPlanSlug, user?.subStatus, user?.subExpiresAt, Boolean(user)]);
      if (!groups.has(key)) groups.set(key, matchPayloadService.getMatchBundlePayload(mid, user, sport));
      const bundle = await groups.get(key);
      if (!bundle || !socket.connected || !socket.rooms.has(roomName)) return;
      if (bundle.error) {
        socket.emit('match:bundle', bundle);
        socket.leave(roomName);
        return;
      }
      const prevSections = socket.lastBundleSections?.get(mid) || null;
      const { payload: patch, sections: nextSections } = diffMatchBundle(prevSections, bundle);
      if (!patch) return;
      const supportsSectionDeltas = socket.handshake?.auth?.bundleDeltas === true;
      const outgoing = supportsSectionDeltas ? patch : bundle;
      const fp = fingerprintMatchBundle(bundle);
      socket.lastBundleFingerprint = fp;
      socket.lastBundleFingerprints ||= new Map();
      socket.lastBundleFingerprints.set(mid, fp);
      socket.lastBundleSections ||= new Map();
      socket.lastBundleSections.set(mid, nextSections);
      socket.emit('match:bundle', outgoing);
      sent = true;
    } catch { /* Retry authorization on the next update; do not send protected data. */ }
  }));
  if (sent) {
    _lastBundleBroadcastAt.set(mid, Date.now());
  }
  return sent;
}

async function mayReceiveDetailUpdate(socket, mid, feature) {
  if (socket.token) socket.user = (await resolveBearerUser(socket.token)).user || null;
  if (!(await passesTelegramGate(socket.user))) return false;
  const matches = feature === 'tennis' ? dataCache.getTennisMatches() : dataCache.getCricketMatches();
  const info = (matches || []).find(match => String(match.matchId) === mid);
  return isEndedMatch(info) || Boolean(socket.user && (getSiteModeSync() === 'free' || hasFeatureAccess(socket.user, feature)));
}

async function broadcastMatchOdds(matchId, odds) {
  if (!_io || !matchId || !odds) return;
  const mid = String(matchId);
  const room = _io.sockets.adapter?.rooms?.get(`match:${mid}`);
  if (!room || room.size === 0) return;
  await Promise.all([...room].map(async id => {
    const socket = _io.sockets.sockets.get(id);
    if (!socket) return;
    try {
      const sport = socket.matchSports?.get(mid) || 'cricket';
      const allowed = await mayReceiveDetailUpdate(socket, mid, sport === 'tennis' ? 'tennis' : 'cricket');
      if (allowed && socket.connected && socket.rooms.has(`match:${mid}`)) socket.emit('match:odds', { matchId: mid, odds });
    } catch { /* No protected updates while authorization is unavailable. */ }
  }));
}

function getConnectedClientsCount() {
  return (_io?.engine?.clientsCount || 0)+remoteDemand.clients;
}

function hasActiveFeedSubscribers(feed) {
  if (!_io) return false;
  if (!feed) return getConnectedClientsCount() > 0;
  const room = _io.sockets.adapter?.rooms?.get(`feed:${feed}`);
  return Boolean(room && room.size > 0) || remoteDemand.feeds.includes(feed);
}

/**
 * Broadcasts all match lists & updates active match rooms
 * Called whenever dataCache completes a tennisliveload poll cycle
 */
let _lastBroadcastPruneAt = 0;
/** Forgets broadcast bookkeeping for match rooms that have been empty for an hour. */
function pruneBroadcastState(now = Date.now()) {
  if (now - _lastBroadcastPruneAt < 10 * 60 * 1000) return;
  _lastBroadcastPruneAt = now;
  const rooms = _io?.sockets?.adapter?.rooms;
  for (const [mid, at] of _lastBundleBroadcastAt) {
    if (rooms?.get(`match:${mid}`)?.size || now - at < 60 * 60 * 1000) continue;
    _lastBundleBroadcastAt.delete(mid);
    _lastBundleFps.delete(mid);
    const timer = _bundleTrailingTimers.get(mid);
    if (timer) {
      clearTimeout(timer);
      _bundleTrailingTimers.delete(mid);
    }
  }
  for (const mid of _lastBundleFps.keys()) if (!_lastBundleBroadcastAt.has(mid)) _lastBundleFps.delete(mid);
  const listed = new Set((dataCache.getCricketMatches?.() || []).map(match => String(match.id || match.matchId)));
  for (const mid of _lastCrexLiveFps.keys()) if (!listed.has(mid)) _lastCrexLiveFps.delete(mid);
}

async function broadcastAllMatches() {
  if (!_io) return;
  try { pruneBroadcastState(); } catch { /* bookkeeping only */ }
  if (getConnectedClientsCount() === 0) return;

  const hasCricket = hasActiveFeedSubscribers('cricket');
  const hasToss = hasActiveFeedSubscribers('toss');
  const hasTennis = hasActiveFeedSubscribers('tennis');
  const hasSession = hasActiveFeedSubscribers('session');
  const activeRooms = getActiveSubscribedMatchIds();

  if (!hasCricket && !hasToss && !hasTennis && !hasSession && activeRooms.length === 0) return;

  try {
    await Promise.all([
      hasCricket ? publishFeed('cricket') : null,
      hasToss ? publishFeed('toss') : null,
      hasTennis ? publishFeed('tennis') : null,
      hasSession ? publishFeed('session') : null,
    ]);

    // Active Match Rooms Broadcast
    // Only compute bundles for rooms that have actual connected subscribers!
    if (activeRooms.length > 0) {
      for (const matchId of activeRooms) {
        try {
          await broadcastMatchBundle(matchId);
        } catch (e) {}
      }
    }
  } catch (err) {
    console.error('❌ Error broadcasting match updates over WebSocket:', err.message);
  }
}

/**
 * Broadcasts CREX live updates (ball-by-ball, scorecards)
 * Called whenever dataCache completes a crex poll cycle
 */
async function broadcastCrexUpdates() {
  if (!_io) return;
  if (getConnectedClientsCount() === 0) return;

  const hasCricket = hasActiveFeedSubscribers('cricket');
  const activeRooms = getActiveSubscribedMatchIds();
  if (!hasCricket && activeRooms.length === 0) return;

  try {
    const cricketMatches = dataCache.getCricketMatches();
    for (const m of cricketMatches) {
      const mid = String(m.id || m.matchId);
      const detail = dataCache.getCrexDetail(mid);
      if (!detail) continue;

      const scorecard = matchPayloadService.alignScorecardTeams(detail.scorecard, m.matchName) || detail.scorecard;

      const listOdds = pickCrexListOdds(detail.odds);
      const fp = `${scorecard?.team1?.score}_${scorecard?.team2?.score}_${scorecard?.runningBall || detail.runningBall}_${scorecard?.statusEquation || detail.statusText}_${JSON.stringify(listOdds || '')}`;
      if (fp === _lastCrexLiveFps.get(mid)) continue;
      _lastCrexLiveFps.set(mid, fp);

      const payload = {
        matchId: mid,
        score1: scorecard?.team1?.score || detail.score1 || null,
        score2: scorecard?.team2?.score || detail.score2 || null,
        statusText: scorecard?.statusEquation || scorecard?.matchResult || detail.statusText || null,
        runningBall: scorecard?.runningBall || detail.runningBall || null,
        odds: listOdds || null,
        team1Name: scorecard?.team1?.name || detail.team1Name || null,
        team2Name: scorecard?.team2?.name || detail.team2Name || null,
        team1Short: scorecard?.team1?.shortName || detail.team1Short || null,
        team2Short: scorecard?.team2?.shortName || detail.team2Short || null,
      };
      if (hasCricket) {
        (_io.local || _io).to('feed:cricket').emit('crex:live', payload);
      }

      const room = _io.sockets.adapter?.rooms?.get(`match:${mid}`);
      if (room?.size > 0) {
        await broadcastCrexForMatch(mid, {
          ...detail,
          scorecard,
        });
      }
    }
  } catch (err) {
    console.error('❌ Error broadcasting CREX updates over WebSocket:', err.message);
  }
}

function notifySessionReplaced(userId, newActiveToken) {
  // Invalidate cache so next broadcast cycle picks up the new token immediately
  if (userId) _activeTokenCache.delete(userId);

  if (!_io || !userId) return;
  const userRoom = `user:${userId}`;
  const room = _io.sockets.adapter?.rooms?.get(userRoom);
  if (!room) return;

  for (const socketId of room) {
    const s = _io.sockets.sockets.get(socketId);
    if (s && s.token && s.token !== newActiveToken) {
      s.emit('session:replaced', {
        code: 'SESSION_REPLACED',
        message: 'Aapka account kisi doosre device par login ho gaya hai. Yahan se logout ho gaya.',
      });
      s.leave(userRoom);
      s.disconnect(true);
    }
  }
}

function getIo() {
  return _io;
}

function getActiveSubscribedMatchIds(sport = null) {
  const ids = new Set(sport === 'tennis' ? remoteDemand.tennisIds : remoteDemand.ids);
  const rooms = _io?.sockets?.adapter?.rooms;
  if (rooms) {
    for (const [roomName, socketSet] of rooms.entries()) {
      if (!roomName.startsWith('match:') || socketSet.size === 0) continue;
      const matchId=roomName.slice(6);
      const roomSport=[...socketSet].map(id=>_io.sockets.sockets.get(id)?.matchSports?.get(matchId)).find(Boolean)||'cricket';
      if (!sport || roomSport===sport) ids.add(matchId);
    }
  }
  return Array.from(ids);
}

async function broadcastCrexForMatch(matchId, detail) {
  if (!_io || !matchId || !detail) return;
  const mid = String(matchId);
  const room = _io.sockets.adapter?.rooms?.get(`match:${mid}`);
  if (room?.size > 0) {
    const crexFp = fingerprintBundleSection(detail);
    await Promise.all([...room].map(async id => {
      const socket = _io.sockets.sockets.get(id);
      if (!socket) return;
      try {
        if (socket.lastBundleSections?.get(mid)?.crex === crexFp) return;
        if (await mayReceiveDetailUpdate(socket, mid, 'cricket') && socket.connected && socket.rooms.has(`match:${mid}`)) {
          socket.lastBundleSections ||= new Map();
          const sections = socket.lastBundleSections.get(mid) || {};
          socket.lastBundleSections.set(mid, { ...sections, crex: crexFp });
          socket.emit(`match:crex:${mid}`, detail);
        }
      } catch { /* Do not deliver private details when authorization fails. */ }
    }));
  }
}

module.exports = {
  init,
  getIo,
  getConnectedClientsCount,
  hasActiveFeedSubscribers,
  getActiveSubscribedMatchIds,
  refreshClusterDemand,
  broadcastMatchBundle,
  broadcastAllMatches,
  broadcastCrexUpdates,
  broadcastCrexForMatch,
  broadcastMatchOdds,
  notifySessionReplaced,
  MATCH_BUNDLE_BROADCAST_INTERVAL_MS,
};

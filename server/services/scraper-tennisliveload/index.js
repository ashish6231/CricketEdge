/**
 * services/scraper-tennisliveload/index.js
 * TennisLiveLoad Singleton Ingestion Worker
 *
 * Poll visible live markets every 3s. Background research keeps its own cadence.
 * Strictly guards execution with Redis singleton lock to prevent multi-device bans.
 * Emits raw ingestion payloads into the Normalizer Queue.
 */

const TennisLiveLoadAdapter = require('./adapter');
const session = require('./session');
const { getIngestQueue } = require('../normalizer/queue');
const { compactSessionPayload } = require('../../utils/sessionPayload');
const feedHealth = require('../feedHealth');
const { httpDemand } = require('../httpMarketDemand');
const { LIVE_REFRESH_MS, REFRESH_DUE_MS } = require('../liveSnapshot');
const {snapshotPollingPolicy,shouldCapturePreMatch,needsOpeningPoll}=require('../../utils/snapshotPolling');
const {capturePreMatchExposure}=require('../../utils/preMatchExposure.mjs');
const {providerStartTime}=require('../../utils/providerTotals.mjs');
const _completePreMatchCaptures=new Map();
const preMatchCaptureFeed = require('../cachedMarketFeed').createCachedMarketFeed({
  getCookie: () => session.isConnected() ? session.getCookies() : '',
});

const adapter = new TennisLiveLoadAdapter();
const { createTossSnapshotRefresher } = require('../tossSnapshotRefresher');
const tossSnapshotRefresher = createTossSnapshotRefresher({
  activeRefreshMs: REFRESH_DUE_MS,
  fetchSnapshot: async id => {
    const snapshot = await adapter.getTossSnapshot(id);
    if (snapshot && !snapshot.error) feedHealth.recordResult('toss', snapshot);
    return snapshot;
  },
  ingestSnapshot: (matchId, data, match) => getIngestQueue().add('ingest', {
    source: 'tll', type: 'toss:snapshot', observedAt: Date.now(), matchId, data,
    fixture: providerStartTime(match) ? {
      startTime: providerStartTime(match), status: match.status, inPlay: match.inPlay,
      marketStatus: match.marketStatus, runners: match.runners,
      competitionName: match.competitionName, actualWinner: match.actualWinner, tossText: match.tossText,
    } : undefined,
  }),
});
const _pollInterval = parseInt(process.env.TLL_POLL_INTERVAL_MS, 10) || 10000;
let _timer = null;
let _isRunning = false;
let lastCycleAt = 0;
let loadingSession = false;
const listReads = new Map();
const firstLists = new Set();
const { researchCadence, tennisObservation } = require('../cricketResearch');
let openingPoll = false;
let nextTennisCheck = Infinity;
let nextTossCheck = Infinity;
const tennisCheckpoints = new Map();
const _sessionDetailLastAttempt = new Map();
const _upcomingSnapshotLastAttempt = new Map();
const _tennisSnapshotLastAttempt = new Map();
const UPCOMING_SNAPSHOT_REFRESH_MS = parseInt(process.env.TLL_UPCOMING_SNAPSHOT_REFRESH_MS, 10) || 3 * 60 * 1000;
const LIVE_IDLE_SNAPSHOT_REFRESH_MS = Math.max(10000,parseInt(process.env.TLL_LIVE_IDLE_SNAPSHOT_REFRESH_MS,10)||60000);
const SESSION_LIVE_IDLE_REFRESH_MS = parseInt(process.env.TLL_SESSION_LIVE_IDLE_REFRESH_MS, 10) || 5 * 60 * 1000;
const SESSION_UPCOMING_REFRESH_MS = parseInt(process.env.TLL_SESSION_UPCOMING_REFRESH_MS, 10) || 30 * 60 * 1000;
const SESSION_ENDED_REFRESH_MS = parseInt(process.env.TLL_SESSION_ENDED_REFRESH_MS, 10) || 24 * 60 * 60 * 1000;
const SESSION_BACKGROUND_PER_CYCLE = parseInt(process.env.TLL_SESSION_BACKGROUND_PER_CYCLE, 10) || 2;

const { isEndedMatch, isLiveMatch } = require('../../shared/matchStatus');

const ATTEMPT_RETENTION_MS = 24 * 60 * 60 * 1000;
let _lastAttemptPruneAt = 0;
/** Evicts per-match polling bookkeeping for matches no provider list mentions anymore. */
function pruneAttemptMaps(lists, now = Date.now()) {
  if (now - _lastAttemptPruneAt < 10 * 60 * 1000) return;
  _lastAttemptPruneAt = now;
  const active = new Set();
  for (const list of lists) {
    const items = Array.isArray(list) ? list : Array.isArray(list?.matches) ? list.matches : [];
    for (const match of items) active.add(String(match?.matchId || match?.id || ''));
  }
  for (const map of [_sessionDetailLastAttempt, _upcomingSnapshotLastAttempt, _tennisSnapshotLastAttempt]) {
    for (const [id, at] of map) if (!active.has(id) && now - at > ATTEMPT_RETENTION_MS) map.delete(id);
  }
  // Values here are kickoff times, not attempt times; drop only unlisted matches.
  for (const id of _completePreMatchCaptures.keys()) if (!active.has(id)) _completePreMatchCaptures.delete(id);
  for (const id of tennisCheckpoints.keys()) if (!active.has(id)) tennisCheckpoints.delete(id);
}

function mergeLiveOdds(snapshot, liveOdds) {
  if (!snapshot || !Array.isArray(liveOdds?.runners) || !liveOdds.runners.length) return snapshot;
  const existing = Array.isArray(snapshot.runners) ? snapshot.runners : [];
  const normalizeName = value => String(value || '').trim().toLowerCase();
  const merged = liveOdds.runners.map(next => {
    const nextName = normalizeName(next.runnerName || next.name);
    const previous = existing.find(item => normalizeName(item.runnerName || item.name) === nextName);
    return { ...(previous || {}), ...next };
  });
  const liveNames = new Set(merged.map(item => normalizeName(item.runnerName || item.name)));
  for (const item of existing) {
    if (!liveNames.has(normalizeName(item.runnerName || item.name))) merged.push(item);
  }
  return { ...snapshot, runners: merged, liveOddsUpdatedAt: liveOdds.updatedAt || Date.now() };
}

async function refreshSessionDetails(sessionMatches, subscribedMatchIds, queue) {
  const now = Date.now();
  const list = Array.isArray(sessionMatches) ? sessionMatches : [];
  const liveTargets = [];
  const backgroundTargets = [];

  for (const match of list) {
    const matchId = String(match?.matchId || match?.id || '');
    if (!matchId || _pendingDirectSessionFetches.has(matchId)) continue;

    const lastAttempt = _sessionDetailLastAttempt.get(matchId) || 0;
    const subscribed = subscribedMatchIds.has(matchId);
    const live = isLiveMatch(match);
    const refreshMs = isEndedMatch(match)
      ? SESSION_ENDED_REFRESH_MS
      : subscribed
        ? REFRESH_DUE_MS
        : live
          ? SESSION_LIVE_IDLE_REFRESH_MS
          : SESSION_UPCOMING_REFRESH_MS;

    if (now - lastAttempt < refreshMs) continue;
    const target = { matchId, match, lastAttempt, refreshMs };
    if (live || subscribed) liveTargets.push(target);
    else backgroundTargets.push(target);
  }

  // Warm upcoming/completed cards gradually so list polling never creates a request spike.
  backgroundTargets.sort((a, b) => {
    // Completed matches have final matched money, so fill those once first.
    const tierA = isEndedMatch(a.match) ? 1 : 2;
    const tierB = isEndedMatch(b.match) ? 1 : 2;
    return tierA - tierB || a.lastAttempt - b.lastAttempt;
  });
  const targets = [...liveTargets, ...backgroundTargets.slice(0, SESSION_BACKGROUND_PER_CYCLE)];

  const batchSize = 5;
  for (let i = 0; i < targets.length; i += batchSize) {
    const batch = targets.slice(i, i + batchSize);
    await Promise.all(batch.map(async ({ matchId, refreshMs }) => {
      _sessionDetailLastAttempt.set(matchId, Date.now());
      try {
        const trades = await adapter.getSessionTrades(matchId);
        if (trades && !trades.error) {
          const notifySubscribers = subscribedMatchIds.has(matchId);
          await queue.add('ingest', {
            source: 'tll',
            type: 'session:trades',
            observedAt: Date.now(),
            matchId,
            data: compactSessionPayload(trades),
            notifySubscribers,
          });
        } else {
          _sessionDetailLastAttempt.set(matchId, Date.now() - refreshMs + 30 * 1000);
        }
      } catch {
        _sessionDetailLastAttempt.set(matchId, Date.now() - refreshMs + 30 * 1000);
      }
    }));
  }
}

function pollList(sport, fetchList, queue) {
  const read = (async () => {
    const result = await fetchList().catch(err => ({ error: err.message }));
    feedHealth.recordResult(sport, result);
    const items = sport === 'session' ? result?.matches ?? result : result;
    if (Array.isArray(items) && (items.length || sport === 'session' || sport === 'tennis')) {
      await queue.add('ingest', { source: 'tll', type: sport + ':matches', data: result });
      if (!firstLists.has(sport)) {
        firstLists.add(sport);
        console.log(`[TLL] First ${sport} list queued (${items.length} matches, ${Math.round(process.uptime() * 1000)} ms since start)`);
      }
    }
    return result;
  })().catch(error => {
    console.warn('[TLL] List ingest failed', sport, error.code || error.name);
    return { error: 'List ingest failed' };
  }).finally(() => listReads.delete(sport));
  listReads.set(sport, read);
  return read;
}

async function runPollCycle() {
  if (_isRunning) return;
  // If not lock holder, don't execute upstream calls
  if (!session.isSingletonLeader()) return;

  _isRunning = true;
  lastCycleAt = Date.now();
  try {
    const queue = getIngestQueue();

    // Publish each list immediately. Only snapshot scheduling needs all four.
    const [cricket, toss, sessionMatches, tennisMatches] = await Promise.all([
      pollList('cricket', () => adapter.getMatches(), queue),
      pollList('toss', () => adapter.getTossMatches(), queue),
      pollList('session', () => adapter.getSessionMatches(), queue),
      pollList('tennis', () => adapter.getTennisMatches(), queue),
    ]);
    feedHealth.persist().catch(() => {});

    // 2. Fetch snapshots for active matches (both live and upcoming) + subscribed matches
    let clientsCount = 0;
    let subscribedCricketIds = new Set();
    let subscribedSessionIds = new Set();
    let subscribedTossIds = new Set();
    let subscribedTennisMatchIds = new Set();
    let watchingCricketFeed = false;
    let watchingTossFeed = false;
    try {
      const socketService = require('../socketService');
      await socketService.refreshClusterDemand?.();
      if (typeof socketService.getActiveSubscribedMatchIds === 'function') {
        subscribedCricketIds = new Set(socketService.getActiveSubscribedMatchIds('cricket'));
        subscribedSessionIds = new Set([
          ...subscribedCricketIds,
          ...socketService.getActiveSubscribedMatchIds('session'),
        ]);
        subscribedTossIds = new Set(socketService.getActiveSubscribedMatchIds('toss'));
        subscribedTennisMatchIds = new Set(socketService.getActiveSubscribedMatchIds('tennis'));
      }
      clientsCount = socketService.getConnectedClientsCount?.() || 0;
      watchingCricketFeed = socketService.hasActiveFeedSubscribers?.('cricket') || false;
      watchingTossFeed = socketService.hasActiveFeedSubscribers?.('toss') || false;
    } catch {}

    watchingCricketFeed ||= httpDemand.watching('cricket');
    watchingTossFeed ||= httpDemand.watching('toss');
    const sessions = Array.isArray(sessionMatches) ? sessionMatches : sessionMatches?.matches;
    if (httpDemand.watching('session') && Array.isArray(sessions)) {
      for (const match of sessions) {
        if (isLiveMatch(match)) subscribedSessionIds.add(String(match.matchId || match.id));
      }
    }
    const normalizer = require('../normalizer/normalizer');
    const getBundleCached = id => normalizer.getMatchBundle?.(String(id)) || null;
    const hasAnySubscribed = subscribedCricketIds.size > 0 || subscribedSessionIds.size > 0
      || subscribedTossIds.size > 0 || subscribedTennisMatchIds.size > 0;

    // Pre-kickoff observations must survive even when nobody has opened the
    // match page. Use the existing session only for these background captures.
    const idle = clientsCount === 0 && !hasAnySubscribed && !httpDemand.active();

    // Capture short toss windows before the larger batches of cricket and tennis detail reads.
    const tossCheck = await tossSnapshotRefresher.refresh(toss, {
      subscribedIds: new Set([...subscribedCricketIds, ...subscribedTossIds]),
      watchingFeed: watchingTossFeed,
    });
    // A transient list failure must not erase a scheduled wake-up. Retain it
    // for at most one capture window, without fetching from an outdated list.
    if ((Array.isArray(toss) && toss.length) || Date.now() >= nextTossCheck + 60000) {
      nextTossCheck = tossCheck;
    }

    const openingIds = new Set();
    const activeCricket = (Array.isArray(cricket) ? cricket : [])
      .filter(m => {
        const mid = String(m.id || m.matchId || '');
        const sub = subscribedCricketIds.has(mid);
        const ended = isEndedMatch(m);
        if (ended && (!sub || Boolean(getBundleCached(mid)?.cricket))) return false;
        if (researchCadence(m) || needsOpeningPoll(m, getBundleCached(mid)?.cricket)) {
          openingIds.add(mid);
          return true;
        }
        // Keep opening observations running even when no page is open.
        const start = providerStartTime(m);
        const elapsed = start == null ? -1 : Date.now() - start;
        const collecting = !ended && elapsed >= 0 && elapsed <= 65 * 60000;
        return !idle || collecting || (_completePreMatchCaptures.get(mid) !== providerStartTime(m)
          && shouldCapturePreMatch(m, { includeStarted: true }));
      });

    openingPoll = openingIds.size > 0;
    for (const subMid of subscribedCricketIds) {
      const mid = String(subMid);
      if (!activeCricket.some(m => String(m.id || m.matchId) === mid)) {
        const cachedSnap = getBundleCached(mid)?.cricket;
        if (!isEndedMatch(cachedSnap)) activeCricket.push({ id: subMid, matchId: subMid });
      }
    }

    // Process in batches of 5 to avoid upstream rate limits
    const BATCH_SIZE = 5;
    for (let i = 0; i < activeCricket.length; i += BATCH_SIZE) {
      const batch = activeCricket.slice(i, i + BATCH_SIZE);
      await Promise.all(batch.map(async (m) => {
        const mid = m.id || m.matchId;
        if (_pendingDirectFetches.has(String(mid))) return;
        const cachedCricket = getBundleCached(mid)?.cricket;
        const ended = isEndedMatch(m) || isEndedMatch(cachedCricket);
        const isLiveOrSub = !ended && (m.inPlay || m.status === 'live' || m.status === 'in-play' || subscribedCricketIds.has(String(mid)));
        const capturePending = !ended
          && _completePreMatchCaptures.get(String(mid)) !== providerStartTime(m)
          && shouldCapturePreMatch(m, { includeStarted: true });
        const policy = snapshotPollingPolicy(ended ? { ...m, status: m.status || cachedCricket?.status } : m, {
          subscribed: subscribedCricketIds.has(String(mid)),
          hasSnapshot: Boolean(cachedCricket),
          liveIdleMs: watchingCricketFeed ? REFRESH_DUE_MS : LIVE_IDLE_SNAPSHOT_REFRESH_MS,
          upcomingMs: UPCOMING_SNAPSHOT_REFRESH_MS,
          capturePending,
        });

        const now = Date.now();
        const lastSnapshotFetch = _upcomingSnapshotLastAttempt.get(String(mid)) || 0;
        const cadence = researchCadence(m, now);
        const refreshMs = watchingCricketFeed && isLiveMatch(m)
          ? REFRESH_DUE_MS : cadence ? Math.min(policy.refreshMs, cadence) : policy.refreshMs;
        if (!(openingIds.has(String(mid)) && isLiveMatch(m)) && now - lastSnapshotFetch < refreshMs) {
          return;
        }
        _upcomingSnapshotLastAttempt.set(String(mid), now);

        try {
          const [rawSnapshot, liveOdds] = await Promise.all([
            idle ? preMatchCaptureFeed.getCricketSnapshot(mid) : adapter.getSnapshot(mid),
            !idle && isLiveOrSub ? adapter.getOdds(mid).catch(() => null) : Promise.resolve(null),
          ]);
          const snapshot = mergeLiveOdds(rawSnapshot, liveOdds);
          if (snapshot && !snapshot.error) {
            feedHealth.recordResult('cricket', snapshot);
            const capture=capturePreMatchExposure({...snapshot,startTime:providerStartTime(snapshot)??providerStartTime(m)},null,{now:Date.now()});
            await queue.add('ingest', {
              source: 'tll',
              type: 'cricket:snapshot',
              observedAt: Date.now(),
              fixture: m.startTime ? { startTime:m.startTime, status:m.status, inPlay:m.inPlay, competitionName:m.competitionName } : undefined,
              matchId: mid,
              data: snapshot,
            });
            if(capture.preMatchCapture?.state==='locked')_completePreMatchCaptures.set(String(mid),providerStartTime(capture));
          }
        } catch {}
      }));
    }

    // Tennis detail snapshots are polled like cricket: fast while subscribed,
    // slower for live matches in the background, and less often before start.
    const dueTennis = new Map();
    nextTennisCheck = Infinity;
    const activeTennis = (Array.isArray(tennisMatches) ? tennisMatches : [])
      .filter(match => {
        const mid = String(match.id || match.matchId || '');
        if (isEndedMatch(match)) {
          return subscribedTennisMatchIds.has(mid) && !getBundleCached(mid)?.cricket;
        }
        const { stage, nextAt } = tennisObservation(match);
        if (nextAt) nextTennisCheck = Math.min(nextTennisCheck, nextAt);
        const checkpoint = match.startTime + ':' + stage;
        if (stage && tennisCheckpoints.get(mid) !== checkpoint) dueTennis.set(mid, checkpoint);
        return dueTennis.has(mid) || subscribedTennisMatchIds.has(mid) || !idle;
      });
    for (const matchId of subscribedTennisMatchIds) {
      const mid = String(matchId);
      if (!activeTennis.some(match => String(match.id || match.matchId) === mid)) {
        const cachedSnap = getBundleCached(mid)?.cricket;
        if (!isEndedMatch(cachedSnap)) activeTennis.push({ id: matchId, matchId });
      }
    }

    for (let i = 0; i < activeTennis.length; i += BATCH_SIZE) {
      const batch = activeTennis.slice(i, i + BATCH_SIZE);
      await Promise.all(batch.map(async match => {
        const mid = String(match.id || match.matchId || '');
        if (!mid) return;
        const subscribed = subscribedTennisMatchIds.has(mid);
        const policy = snapshotPollingPolicy(match, {
          subscribed,
          hasSnapshot: Boolean(getBundleCached(mid)?.cricket),
          liveIdleMs: LIVE_IDLE_SNAPSHOT_REFRESH_MS,
          upcomingMs: UPCOMING_SNAPSHOT_REFRESH_MS,
        });
        const now = Date.now();
        if (!dueTennis.has(mid) && now - (_tennisSnapshotLastAttempt.get(mid) || 0) < policy.refreshMs) return;
        if (_pendingTennisFetches.has(mid)) return;
        _tennisSnapshotLastAttempt.set(mid, now);
        const captured = await triggerImmediateTennisFetch(mid, { fixture: match, includeOdds: subscribed || dueTennis.has(mid) });
        if (captured && dueTennis.has(mid)) tennisCheckpoints.set(mid, dueTennis.get(mid));
      }));
    }

    await refreshSessionDetails(sessions, subscribedSessionIds, queue);
    // Include detail snapshot polls in feed freshness, not just match-list calls.
    feedHealth.persist().catch(() => {});
    // Only prune with complete lists, otherwise a failed request would look like "no matches".
    if ([cricket, toss, sessionMatches, tennisMatches].every(list => list && !list.error)) {
      pruneAttemptMaps([cricket, toss, sessionMatches, tennisMatches]);
    }
  } catch (err) {
    console.error('❌ [TLL-Worker] poll cycle error:', err.message);
  } finally {
    _isRunning = false;
  }
}

function getEffectivePollInterval() {
  if (httpDemand.active()) return LIVE_REFRESH_MS;
  try {
    const socketService = require('../socketService');
    const clientsCount = socketService.getConnectedClientsCount?.() || 0;
    if (clientsCount === 0) {
      // Idle sleep mode: Nobody is looking at the site! (save 90% bandwidth)
      return openingPoll ? _pollInterval : 120000;
    }
    const subscribedMatchIds = socketService.getActiveSubscribedMatchIds?.() || [];
    if (subscribedMatchIds.length > 0 || ['cricket', 'tennis', 'toss', 'session']
      .some(feed => socketService.hasActiveFeedSubscribers?.(feed))) return LIVE_REFRESH_MS;
    if (openingPoll) return _pollInterval;
    const dataCache = require('../dataCache');
    const cricket = dataCache.getCricketMatches();
    const tennis = dataCache.getTennisMatches();
    const hasLive = [cricket, tennis].some(matches => Array.isArray(matches)
      && matches.some(m => m.inPlay || m.status === 'live' || m.status === 'in-play'));
    if (!hasLive) {
      // Quiet period: Visitors online, but all matches are upcoming/ended
      return 30000;
    }
    return _pollInterval;
  } catch {
    return _pollInterval;
  }
}

let _stopped = true;

async function pollTick() {
  if (_stopped) return;
  const startedAt = Date.now();
  await runPollCycle();
  if (_stopped) return;
  const cadence = getEffectivePollInterval();
  const nextInterval = cadence === LIVE_REFRESH_MS
    ? Math.max(250, LIVE_REFRESH_MS - (Date.now() - startedAt))
    : Math.min(cadence, Math.max(_pollInterval, nextTennisCheck - Date.now()));
  // Idle polls can be two minutes apart. Wake for expiry, Retry-After, or a
  // pending DB write even when there are no HTTP or socket viewers.
  const tossCheck = nextTossCheck <= startedAt ? startedAt + 15000 : nextTossCheck;
  const checkAt = Math.min(tossCheck, session.getNextSessionCheckAt?.() ?? Infinity);
  const delay = Math.min(nextInterval, Math.max(250, checkAt - Date.now()));
  _timer = setTimeout(pollTick, delay);
  _timer.unref?.();
}

async function noteHttpView(sport, matchId) {
  if (_stopped) return;
  const first = httpDemand.record(sport, matchId);
  // Requests can resume an instance before its idle timer has fired.
  const overdue = Date.now() - lastCycleAt >= LIVE_REFRESH_MS;
  if (first || overdue) wakeUp();
  const pending = listReads.get(sport);
  // Login recovery runs in the worker. HTTP clients should not queue behind it.
  if (matchId != null || !pending || session.isConnected?.() === false) return;
  const cache = require('../normalizer/normalizer');
  const cached = {
    cricket: cache.getCricketMatches, tennis: cache.getTennisMatches,
    session: cache.getSessionMatches, toss: cache.getTossMatches,
  }[sport]?.();
  if (cached?.length) return;

  // Bound cold reads to this feed. The in-memory queue normalizes on setImmediate.
  let timer;
  try {
    await Promise.race([pending, new Promise(resolve => { timer = setTimeout(resolve, 1500); })]);
    await new Promise(resolve => setImmediate(resolve));
  } finally {
    clearTimeout(timer);
  }
}

function wakeUp() {
  if (_stopped || _isRunning || loadingSession || !session.isSingletonLeader()) return;
  if (_timer) clearTimeout(_timer);
  pollTick().catch(() => {});
}

async function startPolling() {
  if (_stopped) return;
  loadingSession = true;
  try {
    // A first HTTP request may arrive before the singleton has read its session.
    const isLeader = await session.acquireSingletonLock(30000);
    if (_stopped) return;
    if (!isLeader) {
      console.warn('⏸️  [TLL-Worker] running in standby mode (waiting for lock)...');
      // A rolling deploy can outlive the initial lock wait. Standby polls
      // cannot run the feed or recover a session until they acquire the lock.
      _timer = setTimeout(startPolling, 10000);
      _timer.unref?.();
      return;
    }
    await session.loadSavedSession();
    console.log(`[TLL] Session lookup finished (${Math.round(process.uptime() * 1000)} ms since start)`);
  } finally {
    loadingSession = false;
  }

  // Start adaptive polling loop
  if (_timer) clearTimeout(_timer);
  pollTick().catch(() => {});
}

async function start() {
  console.log('🚀 [TLL-Worker] starting TennisLiveLoad ingestion service...');
  _stopped = false;
  return startPolling();
}

function stop() {
  _stopped = true;
  if (_timer) clearTimeout(_timer);
  _timer = null;
  console.log('⏹️  [TLL-Worker] stopped.');
}

if (require.main === module) {
  require('dotenv').config();
  start().catch(console.error);
}

const _pendingDirectFetches = new Map();
const _pendingDirectSessionFetches = new Map();
const _pendingTennisFetches = new Map();
const _coldEndedFetchAt = new Map();
const COLD_ENDED_RETRY_COOLDOWN_MS = 5 * 60 * 1000;

function canAttemptColdEndedFetch(key, isColdEnded) {
  if (!isColdEnded) return true;
  const lastAt = _coldEndedFetchAt.get(key) || 0;
  if (Date.now() - lastAt < COLD_ENDED_RETRY_COOLDOWN_MS) return false;
  _coldEndedFetchAt.set(key, Date.now());
  return true;
}

// On an instance with no Redis worker, queue.add only schedules a setImmediate.
// Finish normalization before a waiting HTTP request reads its refreshed bundle.
function saveDirectSnapshot(job) {
  job.observedAt ??= Date.now();
  const queue = getIngestQueue();
  return queue.isMock
    ? require('../normalizer/normalizer').processIngestJob({ data: job })
    : queue.add('ingest', job);
}

function triggerImmediateTennisFetch(matchId, options = {}) {
  if (!matchId) return Promise.resolve(null);
  const mid = String(matchId);
  if (_pendingTennisFetches.has(mid)) return _pendingTennisFetches.get(mid);
  if (!canAttemptColdEndedFetch(`tennis:${mid}`, options.coldEnded)) return Promise.resolve(null);

  const work = adapter.getTennisSnapshot(mid)
    .then(async snapshot => {
      if (snapshot && !snapshot.error) {
        const observedAt = Date.now();
        const match = options.fixture;
        const runners = Array.isArray(snapshot.runners) ? snapshot.runners : [];
        const players = snapshot.teamNames;
        if (options.includeOdds && Array.isArray(players) && players.length === 2 &&
            !isEndedMatch(match) && !isEndedMatch(snapshot) &&
            runners.filter(r => Number(r.back ?? r.backPrice ?? r.ex?.availableToBack?.[0]?.price) > 1).length < 2) {
          const odds = await adapter.getOdds(mid).catch(() => null);
          if (players.every(name => odds?.runners?.some(r => r.runnerName === name && r.back > 1))) {
            snapshot = mergeLiveOdds(snapshot, odds);
          }
        }
        feedHealth.recordResult('tennis', snapshot);
        await saveDirectSnapshot({
          source: 'tll',
          type: 'tennis:snapshot',
          observedAt,
          fixture: match?.startTime ? { startTime:match.startTime, status:match.status, inPlay:match.inPlay, competitionName:match.competitionName } : undefined,
          matchId: mid,
          data: snapshot,
        });
        return true;
      }
      return null;
    })
    .catch(() => null)
    .finally(() => {
      setTimeout(() => {
        if (_pendingTennisFetches.get(mid) === work) _pendingTennisFetches.delete(mid);
      }, 500).unref?.();
    });
  _pendingTennisFetches.set(mid, work);
  return work;
}

function triggerImmediateSessionFetch(matchId, options = {}) {
  if (!matchId) return Promise.resolve(null);
  const mid = String(matchId);
  if (_pendingDirectSessionFetches.has(mid)) return _pendingDirectSessionFetches.get(mid);
  if (!canAttemptColdEndedFetch(`session:${mid}`, options.coldEnded)) return Promise.resolve(null);

  const startedAt = Date.now();
  const work = adapter.getSessionTrades(mid)
    .then(async trades => {
      if (trades && !trades.error) {
        _sessionDetailLastAttempt.set(mid, startedAt);
        const data = compactSessionPayload(trades);
        await saveDirectSnapshot({
          source: 'tll',
          type: 'session:trades',
          matchId: mid,
          data,
          notifySubscribers: options.notifySubscribers !== false,
        });
        return data;
      }
      return null;
    })
    .catch(() => null)
    .finally(() => {
      setTimeout(() => {
        if (_pendingDirectSessionFetches.get(mid) === work) _pendingDirectSessionFetches.delete(mid);
      }, 500).unref?.();
    });
  _pendingDirectSessionFetches.set(mid, work);
  return work;
}

function triggerImmediateMatchFetch(matchId, options = {}) {
  if (!matchId) return Promise.resolve(null);
  const mid = String(matchId);
  if (_pendingDirectFetches.has(mid)) return _pendingDirectFetches.get(mid);
  if (!canAttemptColdEndedFetch(`cricket:${mid}`, options.coldEnded)) return Promise.resolve(null);

  const work = Promise.all([
    Promise.all([
      adapter.getSnapshot(mid),
      options.skipOdds ? Promise.resolve(null) : adapter.getOdds(mid).catch(() => null),
    ]).then(([rawSnapshot, liveOdds]) => {
      const snapshot = mergeLiveOdds(rawSnapshot, liveOdds);
      if (snapshot && !snapshot.error) {
        feedHealth.recordResult('cricket', snapshot);
        return saveDirectSnapshot({
          source: 'tll',
          type: 'cricket:snapshot',
          matchId: mid,
          data: snapshot,
        }).catch(() => null);
      }
      return null;
    }).catch(() => null),

    options.skipToss
      ? Promise.resolve(null)
      : adapter.getTossSnapshot(mid).then(tossSnap => {
          if (tossSnap && !tossSnap.error) {
            feedHealth.recordResult('toss', tossSnap);
            return saveDirectSnapshot({
              source: 'tll',
              type: 'toss:snapshot',
              matchId: mid,
              data: tossSnap,
            }).catch(() => null);
          }
          return null;
        }).catch(() => null),

    options.skipSession ? Promise.resolve(null) : triggerImmediateSessionFetch(mid, options),
  ]).finally(() => {
    feedHealth.persist().catch(() => {});
    setTimeout(() => {
      if (_pendingDirectFetches.get(mid) === work) _pendingDirectFetches.delete(mid);
    }, 500).unref?.();
  });
  _pendingDirectFetches.set(mid, work);
  return work;
}

module.exports = {
  adapter,
  session,
  start,
  stop,
  wakeUp,
  noteHttpView,
  triggerImmediateMatchFetch,
  triggerImmediateTennisFetch,
  triggerImmediateSessionFetch,
};

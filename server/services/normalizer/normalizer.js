/**
 * services/normalizer/normalizer.js
 * Ingestion Normalizer
 * Converts raw source streams from TennisLiveLoad and CREX into the unified schema,
 * writes live state to Redis, publishes updates to Redis Pub/Sub, and stores history in MariaDB.
 */

const { getRedisClient } = require('../../shared/redis');
const { getCacheRedisClient, REDIS_URL } = require('../../shared/redis');
const { createNormalizedMatch, createNormalizedOdds, mergeMatches } = require('../../shared/schema');
const crexService = require('../crexService');
const prisma = require('../../db/prisma');
const crypto = require('crypto');
const { compactSessionPayload } = require('../../utils/sessionPayload');
const { stripUnusedSnapshotFields, pickCrexListOdds } = require('../../utils/payloadTrim');
const { getDefaultProviderTotalStore } = require('../providerTotalStore');
const { isEndedMatch } = require('../../shared/matchStatus');
const ENDED_REDIS_TTL_SECONDS = 6 * 60 * 60;
const BUNDLE_RESYNC_INTERVAL_MS = 15000;
const LOCAL_INSTANCE_ID = crypto.randomBytes(2).toString('hex');
const LIST_PING_PAYLOAD = JSON.stringify({ o: LOCAL_INSTANCE_ID });
const bundleTtlSeconds = (matchInfo, snapshot) => (isEndedMatch(matchInfo) || isEndedMatch(snapshot) ? ENDED_REDIS_TTL_SECONDS : 120);

// In-memory caches for fast normalization & merging
let _cricketMatches = [];
let _tossMatches = [];
let _sessionMatches = [];
let _tennisMatches = [];
let _crexOverview = [];

let _cricketMatchesUpdatedAt = new Date().toISOString();
let _tossMatchesUpdatedAt = new Date().toISOString();
let _sessionMatchesUpdatedAt = new Date().toISOString();
let _tennisMatchesUpdatedAt = new Date().toISOString();

// Every per-match cache write records when the key was last refreshed so
// entries for matches that left all provider lists can be evicted later.
const _touchedAt = new Map();
class TouchedMap extends Map {
  set(key, value) {
    _touchedAt.set(String(key), Date.now());
    return super.set(key, value);
  }
}
const _cricketSnapshots = new TouchedMap();
const _crexDetails = new TouchedMap();
const _tossSnapshots = new TouchedMap();
const _sessionTrades = new TouchedMap();
const _sessionTradeFingerprints = new TouchedMap();
const _bundleReads = new Map();
const _bundleReadTimes = new Map();
const _locallyIngestedIds = new Set();
const CACHE_RETENTION_MS = Math.max(10 * 60 * 1000, parseInt(process.env.MATCH_CACHE_RETENTION_MS, 10) || 6 * 60 * 60 * 1000);
const CACHE_PRUNE_INTERVAL_MS = 10 * 60 * 1000;

function activeCacheKeys() {
  const keys = new Set();
  for (const list of [_cricketMatches, _tossMatches, _sessionMatches, _tennisMatches]) {
    for (const match of Array.isArray(list) ? list : []) {
      for (const key of [match?.matchId, match?.id, match?.crex?.crexMatchId, match?.crex?.slug]) {
        if (key != null && key !== '') keys.add(String(key));
      }
    }
  }
  return keys;
}

/**
 * Drops cached snapshots for matches that are no longer listed by any provider
 * feed and have not been refreshed within the retention window. Listed matches
 * (including completed ones still on the cards) are always kept.
 */
function pruneCaches({ now = Date.now(), retentionMs = CACHE_RETENTION_MS } = {}) {
  const active = activeCacheKeys();
  const maps = [_cricketSnapshots, _crexDetails, _tossSnapshots, _sessionTrades, _sessionTradeFingerprints];
  const keys = new Set(maps.flatMap(map => [...map.keys()].map(String)));
  let removed = 0;
  for (const key of keys) {
    if (active.has(key) || _bundleReads.has(key)) continue;
    if (now - (_touchedAt.get(key) || 0) <= retentionMs) continue;
    for (const map of maps) map.delete(key);
    _bundleReadTimes.delete(key);
    _locallyIngestedIds.delete(key);
    _touchedAt.delete(key);
    removed++;
  }
  for (const key of _touchedAt.keys()) if (!keys.has(key)) _touchedAt.delete(key);
  return removed;
}
setInterval(() => { try { pruneCaches(); } catch { /* best effort */ } }, CACHE_PRUNE_INTERVAL_MS).unref?.();
function applyCachedBundle(mid,bundle) {
  if(bundle?.cricket)_cricketSnapshots.set(mid,bundle.cricket);
  if(bundle?.toss)_tossSnapshots.set(mid,bundle.toss);
  if(bundle?.session)_sessionTrades.set(mid,bundle.session);
  if(bundle?.crex)_crexDetails.set(mid,bundle.crex);
}
async function syncCachedBundles(ids) {
  if(!REDIS_URL)return;
  const now=Date.now(),missing=[...new Set(ids.map(String))].filter(id=>!_locallyIngestedIds.has(id) && now-(_bundleReadTimes.get(id)||0)>BUNDLE_RESYNC_INTERVAL_MS);
  const {decodeCacheValue}=require('../../shared/redisCacheCodec');
  for(let offset=0;offset<missing.length;offset+=100) {
    const batch=missing.slice(offset,offset+100);
    try {
      const values=await getCacheRedisClient().mget(...batch.map(id=>`match:${id}:bundle`));
      values.forEach((raw,index)=>{if(raw)applyCachedBundle(batch[index],JSON.parse(decodeCacheValue(raw)))});
      batch.forEach(id=>_bundleReadTimes.set(id,now));
    }catch{}
  }
  if(_bundleReadTimes.size>2000)for(const [id,time] of _bundleReadTimes)if(now-time>120000)_bundleReadTimes.delete(id);
}

// API-only replicas mirror the ingest worker's Redis state without scraping or
// publishing it again. Local getters stay synchronous for card rendering.
async function syncCachedState() {
  if(!REDIS_URL)return;
  const keys=['matches:cricket','matches:toss','matches:session','matches:tennis','crex:overview'];
  const values=await Promise.all(keys.map(async key=>{
    try {const raw=await getCacheRedisClient().get(key);return raw?JSON.parse(raw):null}catch{return null}
  }));
  const list=value=>Array.isArray(value)?value:Array.isArray(value?.matches)?value.matches:null;
  if(list(values[0]))_cricketMatches=list(values[0]);
  if(values[0]?.updatedAt)_cricketMatchesUpdatedAt=values[0].updatedAt;
  if(list(values[1]))_tossMatches=list(values[1]);
  if(values[1]?.updatedAt)_tossMatchesUpdatedAt=values[1].updatedAt;
  if(list(values[2]))_sessionMatches=list(values[2]);
  if(values[2]?.updatedAt)_sessionMatchesUpdatedAt=values[2].updatedAt;
  if(list(values[3]))_tennisMatches=list(values[3]);
  if(values[3]?.updatedAt)_tennisMatchesUpdatedAt=values[3].updatedAt;
  if(list(values[4]))_crexOverview=list(values[4]);
}

async function syncCachedBundle(matchId,{force=false}={}) {
  if(!REDIS_URL)return;
  const mid=String(matchId);
  if(!force && Date.now()-(_bundleReadTimes.get(mid)||0)<2000)return;
  if(_bundleReads.has(mid))return _bundleReads.get(mid);
  const pending=(async()=>{
    try {
      const raw=await getCacheRedisClient().get(`match:${mid}:bundle`);
      if(!raw)return;
      applyCachedBundle(mid,JSON.parse(raw));
      _bundleReadTimes.set(mid,Date.now());
    }catch{}
  })().finally(()=>_bundleReads.delete(mid));
  _bundleReads.set(mid,pending);return pending;
}
let _crexOverviewFingerprint = null;
let _cricketMatchesFingerprint = null;
let _tossMatchesFingerprint = null;
let _tennisMatchesFingerprint = null;
let _sessionMatchesFingerprint = null;

function fingerprint(value) {
  return crypto.createHash('sha1').update(JSON.stringify(value)).digest('base64');
}

function buildCrexField(cm) {
  if (!cm) return null;
  return {
    matched: true,
    isReversed: Boolean(cm.isReversed),
    crexMatchId: cm.crexMatchId,
    slug: cm.slug,
    url: cm.url,
    team1Name: cm.team1Name,
    team1Short: cm.team1Short,
    team1Flag: cm.team1Flag,
    team2Name: cm.team2Name,
    team2Short: cm.team2Short,
    team2Flag: cm.team2Flag,
    score1: cm.score1 || null,
    score2: cm.score2 || null,
    status: cm.status,
    statusText: cm.statusText || '',
    venue: cm.venue,
    odds: cm.odds || null,
    runningBall: cm.runningBall || null,
  };
}

/**
 * Process incoming raw ingestion job
 */
async function processIngestJob(job) {
  const { source, type, matchId, data, notifySubscribers = false } = job.data || {};
  const redis = getRedisClient();

  if (type === 'cricket:matches' && Array.isArray(data)) {
    // 1. Normalize TennisLiveLoad matches and merge with active CREX overview
    const normalized = data.map(m => {
      const norm = createNormalizedMatch({ ...m, source: 'tennisliveload' });
      const cm = crexService.findCrexMatch(norm.matchName, _crexOverview, {
        startTime: norm.startTime,
        status: norm.status,
        inPlay: norm.inPlay,
      });
      if (cm) {
        norm.crex = buildCrexField(cm);
        norm.source = 'merged';
      }
      return norm;
    });

    const nextFingerprint = fingerprint(normalized);
    if (_cricketMatchesFingerprint === nextFingerprint) {
      await redis.expire?.('matches:cricket', 60);
      return;
    }
    _cricketMatchesFingerprint = nextFingerprint;
    _cricketMatches = normalized;
    _cricketMatchesUpdatedAt = new Date().toISOString();

    // Cache in Redis (60s TTL)
    await redis.set('matches:cricket', JSON.stringify({ matches: normalized,updatedAt:_cricketMatchesUpdatedAt }), 'EX', 60);

    // Pub/Sub carries invalidation signals; the bridge reads the local cache.
    // Sending another full copy here wastes egress to external Redis services.
    await redis.publish('cricket:matches', LIST_PING_PAYLOAD);
  }

  else if (type === 'crex:overview' && Array.isArray(data)) {
    const nextOverviewFingerprint = fingerprint(data);
    const overviewChanged = nextOverviewFingerprint !== _crexOverviewFingerprint;
    _crexOverview = data;
    if (!overviewChanged) return;
    _crexOverviewFingerprint = nextOverviewFingerprint;

    await redis.set('crex:overview', JSON.stringify(data), 'EX', 30);
    await redis.publish('crex:overview', LIST_PING_PAYLOAD);

    // Re-correlate cricket matches with fresh CREX data
    if (_cricketMatches.length > 0) {
      let updated = false;
      for (const m of _cricketMatches) {
        const cm = crexService.findCrexMatch(m.matchName, data, {
          startTime: m.startTime,
          status: m.status,
          inPlay: m.inPlay,
        });
        if (cm) {
          const nextCrex = buildCrexField(cm);
          if (fingerprint(m.crex) === fingerprint(nextCrex)) continue;
          m.crex = nextCrex;
          m.source = 'merged';
          updated = true;
        }
      }
      if (updated) {
        _cricketMatchesFingerprint = fingerprint(_cricketMatches);
        _cricketMatchesUpdatedAt = new Date().toISOString();
        await redis.set('matches:cricket', JSON.stringify({ matches: _cricketMatches,updatedAt:_cricketMatchesUpdatedAt }), 'EX', 60);
        await redis.publish('cricket:matches', LIST_PING_PAYLOAD);
      }
    }
  }

  else if (type === 'toss:matches' && Array.isArray(data)) {
    const nextFingerprint = fingerprint(data);
    if (_tossMatchesFingerprint === nextFingerprint) {
      await redis.expire?.('matches:toss', 60);
      return;
    }
    _tossMatchesFingerprint = nextFingerprint;
    _tossMatches = data;
    _tossMatchesUpdatedAt = new Date().toISOString();
    await redis.set('matches:toss', JSON.stringify({matches:data,updatedAt:_tossMatchesUpdatedAt}), 'EX', 60);
    await redis.publish('toss:matches', LIST_PING_PAYLOAD);
  }

  else if (type === 'session:matches') {
    const list = Array.isArray(data) ? data : (data?.matches || []);
    const nextFingerprint = fingerprint(list);
    if (_sessionMatchesFingerprint === nextFingerprint) {
      await redis.expire?.('matches:session', 60);
      return;
    }
    _sessionMatchesFingerprint = nextFingerprint;
    _sessionMatches = list;
    _sessionMatchesUpdatedAt = new Date().toISOString();
    await redis.set('matches:session', JSON.stringify({matches:list,updatedAt:_sessionMatchesUpdatedAt}), 'EX', 60);
    await redis.publish('session:matches', LIST_PING_PAYLOAD);
  }

  else if (type === 'tennis:matches' && Array.isArray(data)) {
    const nextFingerprint = fingerprint(data);
    if (_tennisMatchesFingerprint === nextFingerprint) {
      await redis.expire?.('matches:tennis', 60);
      return;
    }
    _tennisMatchesFingerprint = nextFingerprint;
    _tennisMatches = data;
    _tennisMatchesUpdatedAt = new Date().toISOString();
    await redis.set('matches:tennis', JSON.stringify({matches:data,updatedAt:_tennisMatchesUpdatedAt}), 'EX', 60);
    await redis.publish('tennis:matches', LIST_PING_PAYLOAD);
  }

  else if (type === 'toss:snapshot' && matchId && data) {
    const mid = String(matchId);
    const matchInfo = _tossMatches.find(match => String(match.matchId || match.id) === mid)
      || _cricketMatches.find(match => String(match.matchId || match.id) === mid);
    const snapshot = await getDefaultProviderTotalStore().attach(stripUnusedSnapshotFields(data), {matchId:mid,market:'toss',matchInfo});
    const prevToss = _tossSnapshots.get(mid) || null;
    const changed = !prevToss || fingerprint(prevToss) !== fingerprint(snapshot);
    const ttl = bundleTtlSeconds(matchInfo, snapshot);
    _tossSnapshots.set(mid, snapshot);
    _locallyIngestedIds.add(mid);
    _bundleReadTimes.set(mid, Date.now());
    if (!changed) {
      await redis.expire?.(`match:${mid}:toss`, ttl);
      await redis.expire?.(`match:${mid}:bundle`, ttl);
      return;
    }
    await redis.set(`match:${mid}:toss`, JSON.stringify(snapshot), 'EX', ttl);

    const bundle = getMatchBundle(mid);
    await redis.set(`match:${mid}:bundle`, JSON.stringify(bundle), 'EX', ttl);
    const ping = JSON.stringify({ matchId: mid, o: LOCAL_INSTANCE_ID });
    await redis.publish(`match:bundle:${mid}`, ping);
    await redis.publish('match:bundle', ping);
    _tossMatchesUpdatedAt = new Date().toISOString();
    await redis.publish('toss:matches', LIST_PING_PAYLOAD);
  }

  else if (type === 'session:trades' && matchId && data) {
    const mid = String(matchId);
    const compactData = compactSessionPayload(data);
    const nextFingerprint = fingerprint(compactData);
    const matchInfo = _sessionMatches.find(match => String(match.matchId || match.id) === mid)
      || _cricketMatches.find(match => String(match.matchId || match.id) === mid);
    const ttl = bundleTtlSeconds(matchInfo, null);
    if (_sessionTradeFingerprints.get(mid) === nextFingerprint) return;
    _sessionTradeFingerprints.set(mid, nextFingerprint);
    _sessionTrades.set(mid, compactData);
    _locallyIngestedIds.add(mid);
    _bundleReadTimes.set(mid, Date.now());
    await redis.set(`match:${mid}:session`, JSON.stringify(compactData), 'EX', ttl);

    if (notifySubscribers) {
      const bundle = getMatchBundle(mid);
      await redis.set(`match:${mid}:bundle`, JSON.stringify(bundle), 'EX', ttl);
      const ping = JSON.stringify({ matchId: mid, o: LOCAL_INSTANCE_ID });
      await redis.publish(`match:bundle:${mid}`, ping);
      await redis.publish('match:bundle', ping);
    }
  }

  else if (type === 'tennis:snapshot' && matchId && data) {
    const mid = String(matchId);
    const matchInfo = _tennisMatches.find(match => String(match.matchId || match.id) === mid);
    const snapshot = await getDefaultProviderTotalStore().attach(stripUnusedSnapshotFields(data), {matchId:mid,market:'tennis',matchInfo});
    const prevTennis = _cricketSnapshots.get(mid) || null;
    const changed = !prevTennis || fingerprint(prevTennis) !== fingerprint(snapshot);
    const ttl = bundleTtlSeconds(matchInfo, snapshot);
    _cricketSnapshots.set(mid, snapshot);
    _locallyIngestedIds.add(mid);
    _bundleReadTimes.set(mid, Date.now());
    if (!changed) {
      await redis.expire?.(`match:${mid}:bundle`, ttl);
      return;
    }

    // MatchDetail consumes the shared `cricket` snapshot field for all sports.
    const bundle = {
      matchId: mid,
      cricket: snapshot,
      toss: null,
      session: null,
      crex: null,
      updatedAt: Date.now(),
    };
    await redis.set(`match:${mid}:bundle`, JSON.stringify(bundle), 'EX', ttl);
    const ping = JSON.stringify({ matchId: mid, o: LOCAL_INSTANCE_ID });
    await redis.publish(`match:bundle:${mid}`, ping);
    await redis.publish('match:bundle', ping);
  }

  else if (type === 'cricket:snapshot' && matchId && data) {
    const mid = String(matchId);
    const matchInfo = _cricketMatches.find(match => String(match.matchId || match.id) === mid);
    const snapshot = await getDefaultProviderTotalStore().attach(stripUnusedSnapshotFields(data), {matchId:mid,market:'cricket',matchInfo});
    const prevCricket = _cricketSnapshots.get(mid) || null;
    const changed = !prevCricket || fingerprint(prevCricket) !== fingerprint(snapshot);
    const ttl = bundleTtlSeconds(matchInfo, snapshot);
    _cricketSnapshots.set(mid, snapshot);
    _locallyIngestedIds.add(mid);
    _bundleReadTimes.set(mid, Date.now());
    if (!changed) {
      await redis.expire?.(`match:${mid}:bundle`, ttl);
      return;
    }

    // Save live odds key in Redis (Architecture: match:{id}:odds keys with short TTL)
    if (data.runners || data.teams) {
      const odds = createNormalizedOdds(mid, data);
      await redis.set(`match:${mid}:odds`, JSON.stringify(odds), 'EX', 30);
      await redis.publish(`match:odds:${mid}`, JSON.stringify(odds));
      await redis.publish('match:odds', JSON.stringify({ matchId: mid, odds }));
    }

    // Build unified match bundle
    const bundle = {
      matchId: mid,
      cricket: snapshot,
      toss: _tossSnapshots.get(mid) || null,
      session: _sessionTrades.get(mid) || null,
      crex: _crexDetails.get(mid) || null,
      updatedAt: Date.now(),
    };

    // Store in Redis (longer TTL for ended matches so cold opens stay instant)
    await redis.set(`match:${mid}:bundle`, JSON.stringify(bundle), 'EX', ttl);

    // Publish to specific match channel & bundle channel
    const ping = JSON.stringify({ matchId: mid, o: LOCAL_INSTANCE_ID });
    await redis.publish(`match:bundle:${mid}`, ping);
    await redis.publish('match:bundle', ping);
  }

  else if (type === 'crex:detail' && data) {
    const detail = data;
    const cid = String(job.data?.crexMatchId || detail.crexMatchId || '');
    const slug = String(job.data?.slug || detail.slug || '');
    const directMatchId = String(matchId || '');
    const detailFingerprint = fingerprint(detail);
    const previousCidDetail = cid ? _crexDetails.get(cid) : null;
    const previousSlugDetail = slug ? _crexDetails.get(slug) : null;

    if (cid) _crexDetails.set(cid, detail);
    if (slug) _crexDetails.set(slug, detail);

    // Correlate with any active cricket matches
    let matchedDetailChanged = false;
    let listSummaryChanged = false;
    for (const m of _cricketMatches) {
      const mCid = String(m.crex?.crexMatchId || '');
      const mSlug = String(m.crex?.slug || '');
      const currentMatchId = String(m.id || m.matchId || '');
      if ((directMatchId && currentMatchId === directMatchId) ||
          (cid && mCid === cid) ||
          (slug && mSlug === slug) ||
          (slug && mSlug && (mSlug.includes(slug) || slug.includes(mSlug)))) {
        const mid = String(m.id || m.matchId);
        const previousDetail = mid === cid
          ? previousCidDetail
          : (mid === slug ? previousSlugDetail : _crexDetails.get(mid));
        const detailChanged = !previousDetail || fingerprint(previousDetail) !== detailFingerprint;
        _crexDetails.set(mid, detail);
        _locallyIngestedIds.add(mid);
        _bundleReadTimes.set(mid, Date.now());

        if (detail.scorecard) {
          if (!m.crex) m.crex = {};
          const prevListFp = fingerprint({
            score1: m.crex.score1,
            score2: m.crex.score2,
            statusText: m.crex.statusText,
            runningBall: m.crex.runningBall,
            odds: m.crex.odds,
          });
          m.crex.score1 = detail.scorecard.team1?.score || m.crex.score1;
          m.crex.score2 = detail.scorecard.team2?.score || m.crex.score2;
          m.crex.statusText = detail.scorecard.statusEquation || detail.scorecard.matchResult || m.crex.statusText;
          m.crex.runningBall = detail.scorecard.runningBall || detail.runningBall || m.crex.runningBall;
          if (detail.odds) m.crex.odds = pickCrexListOdds(detail.odds);
          const nextListFp = fingerprint({
            score1: m.crex.score1,
            score2: m.crex.score2,
            statusText: m.crex.statusText,
            runningBall: m.crex.runningBall,
            odds: m.crex.odds,
          });
          if (prevListFp !== nextListFp) listSummaryChanged = true;
        }

        if (!detailChanged) continue;
        matchedDetailChanged = true;

        const serializedDetail = JSON.stringify(detail);
        await redis.set(`match:${mid}:crex`, serializedDetail, 'EX', 60);

        const bundle = getMatchBundle(mid);
        await redis.set(`match:${mid}:bundle`, JSON.stringify(bundle), 'EX', 120);
        const ping = JSON.stringify({ matchId: mid, o: LOCAL_INSTANCE_ID });
        await redis.publish(`match:bundle:${mid}`, ping);
        await redis.publish('match:bundle', ping);
      }
    }

    // Re-broadcast updated cricket matches list only when card-level CREX summary actually changed
    if (matchedDetailChanged && listSummaryChanged && _cricketMatches.length > 0) {
      _cricketMatchesFingerprint = fingerprint(_cricketMatches);
      _cricketMatchesUpdatedAt = new Date().toISOString();
      await redis.set('matches:cricket', JSON.stringify({ matches: _cricketMatches,updatedAt:_cricketMatchesUpdatedAt }), 'EX', 60);
      await redis.publish('cricket:matches', LIST_PING_PAYLOAD);
    }
  }
}

// In-memory accessors for zero-latency local fallback
function getCricketMatches() {
  return _cricketMatches;
}

function getTossMatches() {
  return _tossMatches;
}

function getSessionMatches() {
  return _sessionMatches;
}

function getTennisMatches() {
  return _tennisMatches;
}

function getCrexOverview() {
  return _crexOverview;
}

function getCricketMatchesUpdatedAt() {
  return _cricketMatchesUpdatedAt;
}

function getTossMatchesUpdatedAt() {
  return _tossMatchesUpdatedAt;
}

function getSessionMatchesUpdatedAt() {
  return _sessionMatchesUpdatedAt;
}

function getTennisMatchesUpdatedAt() {
  return _tennisMatchesUpdatedAt;
}

function getMatchBundle(matchId) {
  const mid = String(matchId);
  let crex = _crexDetails.get(mid) || null;
  if (!crex) {
    const m = _cricketMatches.find(x => String(x.id || x.matchId) === mid);
    if (m?.crex) {
      const detailed = (m.crex.crexMatchId && _crexDetails.get(m.crex.crexMatchId))
        || (m.crex.slug && _crexDetails.get(m.crex.slug));
      // Merge detail scorecard into overview crex if detail found
      if (detailed) {
        crex = {
          ...m.crex,
          ...detailed,
          score1: detailed.scorecard?.team1?.score || detailed.score1 || m.crex.score1,
          score2: detailed.scorecard?.team2?.score || detailed.score2 || m.crex.score2,
          statusText: detailed.scorecard?.statusEquation || detailed.scorecard?.matchResult || detailed.statusText || m.crex.statusText,
          runningBall: detailed.scorecard?.runningBall || detailed.runningBall || m.crex.runningBall,
        };
      } else {
        crex = m.crex;
      }
    }
  }
  return {
    matchId: mid,
    cricket: _cricketSnapshots.get(mid) || null,
    toss: _tossSnapshots.get(mid) || null,
    session: _sessionTrades.get(mid) || null,
    crex: crex,
    updatedAt: Date.now(),
  };
}

function setCrexDetail(key, detail) {
  if (key && detail) {
    _crexDetails.set(String(key), detail);
  }
}

module.exports = {
  LOCAL_INSTANCE_ID,
  pruneCaches,
  syncCachedState,
  syncCachedBundle,
  syncCachedBundles,
  processIngestJob,
  getCricketMatches,
  getTossMatches,
  getSessionMatches,
  getTennisMatches,
  getCrexOverview,
  getMatchBundle,
  setCrexDetail,
  getCricketMatchesUpdatedAt,
  getTossMatchesUpdatedAt,
  getSessionMatchesUpdatedAt,
  getTennisMatchesUpdatedAt,
};

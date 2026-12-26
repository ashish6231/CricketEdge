const fs = require('node:fs/promises');
const path = require('node:path');
const { freezePreMatchProviderTotals, getExplicitPreMatchProviderTotals, providerStartTime } = require('../utils/providerTotals.mjs');
const { capturePreMatchExposure } = require('../utils/preMatchExposure.mjs');
const { isTerminalOrLiveStatus } = require('../shared/matchStatus');
const { attachMatchFlow } = require('./preMatchFlowTracker');

// Redis-backed durable storage for provider totals so pre-match data survives
// server restarts (e.g. Railway deployments). Falls back to in-memory mock on
// localhost when REDIS_URL is not set.
const REDIS_KEY_PREFIX = 'providerTotal:';
const REDIS_TTL_SECONDS = 48 * 60 * 60; // 48 hours
let _redisClient = null;
function getRedisStorageClient() {
  if (_redisClient) return _redisClient;
  try {
    const { getCacheRedisClient } = require('../shared/redis');
    _redisClient = getCacheRedisClient();
  } catch { _redisClient = null; }
  return _redisClient;
}
async function redisRead(key) {
  const client = getRedisStorageClient();
  if (!client) return null;
  try {
    const raw = await client.get(`${REDIS_KEY_PREFIX}${key}`);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}
async function redisWrite(key, value) {
  const client = getRedisStorageClient();
  if (!client) return;
  try { await client.set(`${REDIS_KEY_PREFIX}${key}`, JSON.stringify(value), 'EX', REDIS_TTL_SECONDS); }
  catch (err) { console.warn('[ProviderTotalStore] Redis write failed:', err.message); }
}

function createProviderTotalStore({ filePath = null } = {}) {
  const cached = new Map(), pending = new Map(), matchWindows = new Map();
  let fileRows, writeChain = Promise.resolve();
  const readFile = async key => {
    if (!filePath) return null;
    if (!fileRows) {
      try { fileRows = JSON.parse(await fs.readFile(filePath, 'utf8')); }
      catch (error) { if (error.code !== 'ENOENT') throw error; fileRows = {}; }
    }
    return fileRows[key] || null;
  };
  const writeFile = async (key, value) => {
    if (!filePath) return;
    const work = writeChain.catch(() => {}).then(async () => {
      await readFile(key);
      const next = {...fileRows, [key]:value};
      await fs.mkdir(path.dirname(filePath), {recursive:true});
      const tmp = `${filePath}.${process.pid}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(next), 'utf8');
      await fs.rename(tmp, filePath);
      fileRows = next;
    });
    writeChain = work;
    return work;
  };
  // Redis is the primary durable store (survives Railway restarts). File is the
  // local dev fallback when Redis is not configured.
  const readDurable = async key => {
    const fromRedis = await redisRead(key);
    if (fromRedis) return fromRedis;
    return readFile(key);
  };
  const writeDurable = async (key, value) => {
    await redisWrite(key, value);     // async, non-blocking on failure
    await writeFile(key, value);      // local file fallback
  };
  let lastPruneAt = 0;
  // Active keys re-read storage every minute (moving retryAt forward), so an old
  // retryAt means nothing has asked for that match in hours.
  function prune(now) {
    if (now - lastPruneAt < 10 * 60 * 1000) return;
    lastPruneAt = now;
    for (const [key, state] of cached) {
      if (!state.dirty && !pending.has(key) && now - state.retryAt > 6 * 60 * 60 * 1000) {
        cached.delete(key);
        matchWindows.delete(key);
      }
    }
  }
  async function attach(snapshot, { matchId, market = 'cricket', matchInfo = null, now = Date.now(), flowObservation = null } = {}) {
    if (!snapshot || snapshot.error || !matchId) return snapshot;
    prune(now);
    const key = `${market}:${matchId}`;
    // Serialize capture and restore operations for each market independently.
    const work = (pending.get(key) || Promise.resolve()).catch(() => {}).then(async () => {
      let state = cached.get(key);
      // Refresh from durable storage every minute so we pick up data written
      // by another process (e.g. after a Railway restart).
      if (!state || (!state.dirty && now >= state.retryAt)) {
        try { state = {value: await readDurable(key),retryAt:now+60000,dirty:false}; }
        catch { state = {value:state?.value || null,retryAt:now+60000,dirty:false}; }
        cached.set(key, state);
      }
      const input = { ...snapshot,
        startTime:providerStartTime(snapshot) ?? providerStartTime(matchInfo) ?? providerStartTime(flowObservation?.fixture),
        competitionName:snapshot.competitionName || matchInfo?.competitionName,
        inPlay:Boolean(snapshot.inPlay || matchInfo?.inPlay),
        status:isTerminalOrLiveStatus(matchInfo?.status)
          ? matchInfo.status : snapshot.status || matchInfo?.status };
      let next = capturePreMatchExposure(freezePreMatchProviderTotals(input, state.value, {now}), state.value, {now});
      if (market === 'cricket') {
        next = attachMatchFlow(matchWindows, key, next, state.value, { matchId, matchInfo, flowObservation, now });
      }
      const totals = getExplicitPreMatchProviderTotals(next);
      const lockedCapture = next.preMatchCapture?.state==='locked' ? next.preMatchCapture : null;
      if (!totals && !lockedCapture && !next.preMatchFlow && !next.preMatchFlowClosed) return next;
      const value = {matchId:String(matchId),market,teamNames:next.teamNames,startTime:next.startTime,
        preMatchProviderTotals:next.preMatchProviderTotals,preMatchProviderTotalsCapturedAt:next.preMatchProviderTotalsCapturedAt,
        preMatchExposure:lockedCapture?.exposure,preMatchCapture:lockedCapture,
        preMatchFlow:next.preMatchFlow,preMatchFlowClosed:next.preMatchFlowClosed};
      const unchanged = state.value && ['matchId','market','teamNames','startTime','preMatchProviderTotals','preMatchExposure','preMatchCapture']
        .every(field => JSON.stringify(state.value[field]) === JSON.stringify(value[field]));
      if (unchanged) value.preMatchProviderTotalsCapturedAt = state.value.preMatchProviderTotalsCapturedAt;
      const flowChanged = state.value?.preMatchFlowClosed !== value.preMatchFlowClosed ||
        JSON.stringify(state.value?.preMatchFlow) !== JSON.stringify(value.preMatchFlow);
      if (!unchanged || flowChanged || state.dirty) {
        if (!state.dirty || now >= state.retryAt) {
          try { await writeDurable(key, value); state = {value,retryAt:now+60000,dirty:false}; }
          catch { state = {value,retryAt:now+60000,dirty:true}; console.warn('[Provider totals] Durable save unavailable; keeping captured totals in memory.'); }
        } else state = {...state,value};
        cached.set(key, state);
      }
      return {...next,preMatchProviderTotalsCapturedAt:value.preMatchProviderTotalsCapturedAt};
    });
    pending.set(key, work);
    try { return await work; } finally { if (pending.get(key) === work) pending.delete(key); }
  }
  return {attach,cacheSize:()=>cached.size};
}
let defaultStore;
const DEFAULT_FILE = path.join(__dirname, '../data/provider_totals.json');
function getDefaultProviderTotalStore() {
  return defaultStore ||= createProviderTotalStore({ filePath: DEFAULT_FILE });
}
module.exports = {createProviderTotalStore,getDefaultProviderTotalStore};

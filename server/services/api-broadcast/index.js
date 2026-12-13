/**
 * services/api-broadcast/index.js
 * Layer 4 — Redis Pub/Sub trigger bridge.
 *
 * Subscribes to Redis Pub/Sub channels published by the Normalizer (Layer 2).
 * On each message, delegates to socketService which builds the enriched
 * matchPayloadService payload and fans it out to all connected Socket.IO clients.
 *
 * This layer never emits directly — socketService owns all Socket.IO output.
 * This keeps the broadcast pipeline: Normalizer → Redis → api-broadcast → socketService → clients
 */

const { getSubClient } = require('../../shared/redis');

let _isSubscribed = false;

// Coalesce list updates from the same poll cycle without adding several
// seconds of avoidable delay before fresh values reach connected clients.
const _debounceTimers = {};
const DEBOUNCE_MS = 500;

function _debounced(key, fn, delay = DEBOUNCE_MS) {
  if (_debounceTimers[key]) clearTimeout(_debounceTimers[key]);
  _debounceTimers[key] = setTimeout(() => {
    delete _debounceTimers[key];
    fn();
  }, delay);
}

/**
 * Initialize the pub/sub bridge.
 * Must be called after socketService.init() so broadcastAllMatches is available.
 */
function init() {
  if (_isSubscribed) return;
  _isSubscribed = true;

  // Lazy-require to avoid circular dependency (socketService → matchPayloadService → dataCache → normalizer)
  const socketService = require('../socketService');

  console.log('📡 [API-Broadcast] subscribing to Redis Pub/Sub channels...');
  const sub = getSubClient();

  const LIST_CHANNELS = ['cricket:matches', 'toss:matches', 'session:matches', 'tennis:matches'];
  const CREX_CHANNEL = 'crex:overview';
  const BUNDLE_CHANNEL = 'match:bundle';
  const ODDS_CHANNEL = 'match:odds';

  const allChannels = [...LIST_CHANNELS, CREX_CHANNEL, BUNDLE_CHANNEL, ODDS_CHANNEL];
  allChannels.forEach(ch => { try { sub.subscribe(ch); } catch {} });

  const onMessage = async (channel, message) => {
    try {
      const normalizer = require('../normalizer/normalizer');
      let parsed = null;
      if (typeof message === 'string' && message.startsWith('{')) {
        try { parsed = JSON.parse(message); } catch {}
      } else if (message && typeof message === 'object') {
        parsed = message;
      }
      const isLocalOrigin = Boolean(parsed?.o && parsed.o === normalizer.LOCAL_INSTANCE_ID);

      if (LIST_CHANNELS.includes(channel)) {
        if (!isLocalOrigin) await normalizer.syncCachedState();
        // Any match list update → coalesced broadcast (max 1 per 500ms)
        _debounced('lists', () => socketService.broadcastAllMatches().catch(() => {}));

      } else if (channel === CREX_CHANNEL) {
        if (!isLocalOrigin) await normalizer.syncCachedState();
        _debounced('crex', () => socketService.broadcastCrexUpdates().catch(() => {}));

      } else if (channel === ODDS_CHANNEL) {
        if (parsed?.matchId && parsed?.odds) {
          socketService.broadcastMatchOdds(parsed.matchId, parsed.odds);
        }

      } else if (channel === BUNDLE_CHANNEL) {
        // Individual match bundle update → broadcast only if room has active subscribers!
        const matchId = String(parsed?.matchId || '');
        if (!matchId) return;

        const io = socketService.getIo();
        if (!io) return;
        const room = io.sockets.adapter?.rooms?.get(`match:${matchId}`);
        if (!room || room.size === 0) return; // Nobody watching this match -> zero CPU/Redis/bandwidth waste

        if (!isLocalOrigin) await normalizer.syncCachedBundle(matchId, { force: true });

        _debounced(`bundle:${matchId}`, () => {
          socketService.broadcastMatchBundle(matchId).catch(() => {});
        }, 500);
      }
    } catch (err) {
      console.warn(`⚠️  [API-Broadcast] pub/sub handler error on ${channel}:`, err.message);
    }
  };

  if (sub.isMock) {
    allChannels.forEach(ch => sub.on(ch, (msg) => onMessage(ch, msg)));
  } else {
    sub.on('message', onMessage);
  }

  console.log('✅ [API-Broadcast] Redis Pub/Sub bridge active.');
}

module.exports = { init };

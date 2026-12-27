/**
 * services/scraper-tennisliveload/adapter.js
 * TennisLiveLoad Source Adapter
 * Extends SourceAdapter to fetch matches, odds, snapshots, sessions, and tosses.
 */

const axios = require('axios');
const SourceAdapter = require('../../shared/adapter');
const session = require('./session');
const { createNormalizedMatch, createNormalizedOdds } = require('../../shared/schema');

const BASE_URL = (process.env.TENNIS_BASE_URL || 'https://tennisliveload.com').replace(/\/$/, '');

const ENDPOINTS = {
  CRICKET_MATCHES:  '/api/cricket/matches',
  CRICKET_SNAPSHOT: '/api/cricket/snapshot',
  SESSION_MATCHES:  '/api/session/matches',
  SESSION_TRADES:   '/api/session/trades',
  TENNIS_MATCHES:   '/api/tennis/matches',
  TENNIS_SNAPSHOT:  '/api/tennis/snapshot',
  TOSS_MATCHES:     '/api/toss/matches',
  TOSS_SNAPSHOT:    '/api/toss/snapshot',
  LIVE_ODDS:        '/api/live-odds',
};

const _rawProxy = (process.env.SCRAPER_PROXY || '').trim();
const PROXY_URL = _rawProxy && _rawProxy.startsWith('http') ? _rawProxy : null;

let HttpsProxyAgent = null;
if (PROXY_URL) {
  try {
    const proxyModule = require('https-proxy-agent');
    HttpsProxyAgent = proxyModule.HttpsProxyAgent || proxyModule;
  } catch (err) {
    console.warn('[TennisLiveLoad] Warning: Failed to load https-proxy-agent, falling back to direct connection:', err.message);
  }
}

class TennisLiveLoadAdapter extends SourceAdapter {
  constructor() {
    super('tennisliveload');
    this.session = session;
    let agent;
    if (PROXY_URL && HttpsProxyAgent) {
      try {
        agent = new HttpsProxyAgent(PROXY_URL);
      } catch (err) {
        console.warn('[TennisLiveLoad] Warning: Failed to initialize HttpsProxyAgent:', err.message);
      }
    }
    this.axiosInstance = axios.create({
      timeout: 10000,
      httpAgent: agent,
      httpsAgent: agent,
      headers: {
        'Accept': 'application/json, text/plain, */*',
        'Accept-Encoding': 'gzip, deflate, br',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
  }

  _getHeaders() {
    const cookies = this.session.getCookies();
    return {
      'User-Agent': this.session.getFixedUserAgent(),
      'Referer': BASE_URL + '/',
      'Origin': BASE_URL,
      'Connection': 'keep-alive',
      'Cache-Control': 'no-cache',
      'Pragma': 'no-cache',
      ...(cookies ? { 'Cookie': cookies } : {}),
    };
  }

  // All four list requests can reject the same cookie together. Share the
  // DB refresh as well as the coordinated login, including during cooldown.
  async _recoverRejectedCookie(cookie, endpoint) {
    if (this.recovery?.cookie === cookie) return this.recovery.pending;
    const pending = (async () => {
      if (await this.session.syncSessionFromDb({ excludeCookie: cookie })) return true;
      const count = this.session.record401Failure(cookie);
      if (count === 1) console.warn(`⚠️  [TLL-Adapter] upstream rejected the session at ${endpoint} (HTTP 401)`);
      return this.session.autoLogin({ reason: `401 on ${endpoint}`, failedCookie: cookie });
    })();
    this.recovery = { cookie, pending };
    try {
      return await pending;
    } finally {
      if (this.recovery?.pending === pending) this.recovery = null;
    }
  }

  async _request(endpoint, params = null, method = 'GET', _isRetry = false) {
    const ready = _isRetry ? this.session.isConnected() : await this.session.prepareRequest();
    if (!ready) return { error: 'HTTP 401', upstreamStatus: 401 };
    const headers = this._getHeaders();
    const usedCookie = headers.Cookie || '';
    const url = `${BASE_URL}${endpoint}`;
    try {
      const config = { headers };
      const resp = method === 'GET'
        ? await this.axiosInstance.get(url, { ...config, params })
        : await this.axiosInstance.post(url, params, config);

      this.session.recordSuccessfulCall(usedCookie);

      // LoadxBet rolling cookie renewal on every response if set-cookie header present
      if (resp.headers && resp.headers['set-cookie']) {
        await this.session.saveRefreshedCookies(resp.headers['set-cookie'], usedCookie);
      }

      return resp.data;
    } catch (err) {
      if (err.response) {
        const status = err.response.status;
        if (status === 401) {
          if (!_isRetry) {
            // If another in-flight request or process already updated the session cookie, retry cleanly without logging in again.
            const latestInMemory = this.session.getCookies();
            if (usedCookie && latestInMemory && latestInMemory !== usedCookie) {
              return await this._request(endpoint, params, method, true);
            }
            const recovered = await this._recoverRejectedCookie(usedCookie, endpoint);
            if (recovered) return this._request(endpoint, params, method, true);
          } else {
            this.session.record401Failure(usedCookie);
          }
        }
        return { error: `HTTP ${status}`, upstreamStatus: status };
      }
      return { error: err.message };
    }
  }

  async getMatches() {
    const data = await this._request(ENDPOINTS.CRICKET_MATCHES);
    if (!Array.isArray(data) && !Array.isArray(data?.matches)) {
      // Surface upstream failures so feed health can tell "no matches" from "request failed".
      return data?.error ? data : [];
    }
    const list = Array.isArray(data) ? data : data.matches;
    return list.map(m => createNormalizedMatch({ ...m, source: 'tennisliveload' }));
  }

  async getOdds(matchId) {
    const data = await this._request(ENDPOINTS.LIVE_ODDS, { matchId });
    if (!data || data.error) return null;
    return createNormalizedOdds(matchId, data);
  }

  async getSnapshot(matchId) {
    const data = await this._request(ENDPOINTS.CRICKET_SNAPSHOT, { matchId });
    if (!data || data.error) return null;
    return data;
  }

  async getTossMatches() {
    return this._request(ENDPOINTS.TOSS_MATCHES);
  }

  async getTossSnapshot(matchId) {
    return this._request(ENDPOINTS.TOSS_SNAPSHOT, { matchId });
  }

  async getSessionMatches() {
    return this._request(ENDPOINTS.SESSION_MATCHES);
  }

  async getSessionTrades(matchId) {
    return this._request(ENDPOINTS.SESSION_TRADES, { matchId });
  }

  async getTennisMatches() {
    const data = await this._request(ENDPOINTS.TENNIS_MATCHES);
    if (Array.isArray(data)) {
      return data.map(match => createNormalizedMatch({ ...match, source: 'tennisliveload' }));
    }
    if (Array.isArray(data?.matches)) {
      return data.matches.map(match => createNormalizedMatch({ ...match, source: 'tennisliveload' }));
    }
    return data?.error ? data : [];
  }

  async getTennisSnapshot(matchId) {
    return this._request(ENDPOINTS.TENNIS_SNAPSHOT, { matchId });
  }

  async isHealthy() {
    return this.session.isConnected();
  }
}

module.exports = TennisLiveLoadAdapter;

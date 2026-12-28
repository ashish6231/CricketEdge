import { createRequestClient } from './lib/requestClient.js'

const API_BASE = (import.meta.env?.VITE_API_URL || '') + '/api'
const AUTH_TIMEOUT_MS = 6500
const LOGIN_TIMEOUT_MS = 20000

function readAuthToken() {
  try {
    const token = localStorage.getItem('auth_token')
    if (token) return token
    const pending = sessionStorage.getItem('pending_token')
    if (pending) {
      localStorage.setItem('auth_token', pending)
      sessionStorage.removeItem('pending_token')
      return pending
    }
  } catch { /* ignore storage errors */ }
  return null
}

const getAuthHeader = () => {
  const token = readAuthToken()
  return token ? { Authorization: `Bearer ${token}` } : {}
}

const getTelegramHeader = () => {
  const token = localStorage.getItem('telegram_verify_token')
  return token ? { 'x-telegram-token': token } : {}
}

async function getAPIError(res) {
  const errData = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }))
  const raw = errData.detail || errData.message || errData.error || `HTTP ${res.status}`
  const detail = String(raw).replace(/tennisliveload\.com/gi, 'live feed')
  if (errData.error === 'telegram_required' || errData.code === 'TELEGRAM_REQUIRED' || errData.code === 'LEFT_GROUP' || errData.code === 'TELEGRAM_NOT_LINKED') {
    window.dispatchEvent(new CustomEvent('telegram-gate-required', { detail: errData }))
  }
  return {
    status: res.status,
    detail,
    code: errData.code,
    raw: errData,
  }
}

const fetchAPI = createRequestClient({
  base: API_BASE,
  getHeaders: () => ({ ...getAuthHeader(), ...getTelegramHeader() }),
  parseError: getAPIError,
})

// Visible markets retry on their own cadence. Never reuse an HTTP cache
// entry on tab resume, or wait through a second network timeout.
const readMarket = (endpoint, signal) => fetchAPI(endpoint, { cache: 'no-store', retries: 0, signal, timeoutMs: 8500 })

// ──── Cricket ────

export async function getSummary() {
  return fetchAPI('/summary')
}

export async function getCricketMatches(params, signal) {
  const query = params ? `?${new URLSearchParams(params)}` : ''
  return readMarket(`/cricket/matches${query}`, signal)
}

export async function getCricketSnapshot(matchId) {
  return fetchAPI(`/cricket/match/${matchId}`)
}

export async function getCrexMatchDetail(matchId) {
  return fetchAPI(`/cricket/match/${matchId}/crex`)
}

export function getMarketResearch(matchId, sport, startMs) {
  const market = sport === 'tennis' || sport === 'toss' ? sport : 'cricket'
  const query = market === 'toss' && startMs ? `?startMs=${encodeURIComponent(startMs)}` : ''
  return fetchAPI(`/${market}/match/${encodeURIComponent(matchId)}/research${query}`)
}

/** Cricket + toss + session in one request (initial/fallback MatchDetail load). */
export async function getCricketMatchBundle(matchId, signal) {
  return readMarket(`/cricket/match/${matchId}/bundle`, signal)
}

export async function getCricketOdds(matchId) {
  return fetchAPI(`/cricket/odds/${matchId}`, { timeoutMs: 4500, retries: 0 })
}

export async function getCricketOddsBulk(matchIds) {
  if (!matchIds?.length) {
    throw { detail: 'No match IDs provided' }
  }
  return fetchAPI(`/cricket/odds-bulk?ids=${matchIds.join(',')}`)
}

// ──── Tennis ────

export async function getTennisMatches(signal) {
  return readMarket('/tennis/matches', signal)
}

export async function getTennisSnapshot(matchId, signal) {
  return readMarket(`/tennis/match/${matchId}`, signal)
}

// ──── Session ────

export async function getSessionMatches(params, signal) {
  const query = params ? `?${new URLSearchParams(params)}` : ''
  return readMarket(`/session/matches${query}`, signal)
}

export async function getSessionTrades(matchId, signal) {
  return readMarket(`/session/trades/${matchId}`, signal)
}

// ──── Toss ────

export async function getTossMatches(params, signal) {
  const query = params ? `?${new URLSearchParams(params)}` : ''
  return readMarket(`/toss/matches${query}`, signal)
}

export async function getTossSnapshot(matchId, signal) {
  return readMarket(`/toss/match/${matchId}`, signal)
}

export function getTossPrediction(matchId, signal) {
  return fetchAPI(`/toss/match/${encodeURIComponent(matchId)}/prediction`, { signal, cache: 'no-store' })
}

export function updateTossPrediction(matchId, winnerName) {
  return fetchAPI(`/toss/match/${encodeURIComponent(matchId)}/prediction`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ winnerName }),
  })
}

// ──── Auth ────

export async function login(email, password) {
  // LoginPage already waits for serverReady before enabling submit
  // so no extra ping needed here
  const res = await fetchAPI('/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
    timeoutMs: LOGIN_TIMEOUT_MS,
    retries: 0,
  })
  if (res.token) localStorage.setItem('auth_token', res.token)
  return res
}

export async function register(name, email, password) {
  const res = await fetchAPI('/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password }),
  })
  if (res.token) localStorage.setItem('auth_token', res.token)
  return res
}

export async function getSignupStatus() {
  return fetchAPI('/auth/signup-status')
}

export async function forgotPassword(email) {
  return fetchAPI('/auth/forgot-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  })
}

export async function verifyOtp(email, otp) {
  return fetchAPI('/auth/verify-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, otp }),
  })
}

export async function resetPassword(resetToken, newPassword) {
  return fetchAPI('/auth/reset-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ resetToken, newPassword }),
  })
}

let pendingAuthStatus = null

export async function getAuthStatus() {
  const token = readAuthToken()
  if (!token) return { isLoggedIn: false }
  if (pendingAuthStatus?.token === token) return pendingAuthStatus.request

  const request = (async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetchAPI('/auth/me', { timeoutMs: AUTH_TIMEOUT_MS, retries: 0 })
        if (!res) return { isLoggedIn: true, softFail: true }
        return { isLoggedIn: true, email: res.user?.email, user: res.user }
      } catch (err) {
        // Only clear session on true session replacement or permanently invalid token.
        // NEVER clear on network glitches, timeouts, 503 AUTH_UNAVAILABLE, or 403 subscription gates.
        const isSessionReplaced = err.code === 'SESSION_REPLACED'
        const isTokenPermanentlyInvalid = err.code === 'INVALID_TOKEN' || err.code === 'ACCOUNT_BANNED'

        if (token !== readAuthToken()) return { softFail: true }
        if (isSessionReplaced || isTokenPermanentlyInvalid) {
          localStorage.removeItem('auth_token')
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('session-replaced', { detail: { reason: err.code, message: err.detail } }))
            window.dispatchEvent(new CustomEvent('open-login-modal'))
          }
          return { isLoggedIn: false, reason: err.code }
        }

        const isTransient = !err.status || err.status >= 500
        if (isTransient && attempt === 0 && err.status) {
          await new Promise(resolve => setTimeout(resolve, 700))
          continue
        }
        // Any other error (DB timeout, 503, network drop) is a soft fail — preserve login session!
        return { isLoggedIn: true, softFail: true }
      }
    }
    return { isLoggedIn: true, softFail: true }
  })().finally(() => {
    if (pendingAuthStatus?.request === request) pendingAuthStatus = null
  })
  pendingAuthStatus = { token, request }
  return request
}

export async function logout() {
  // Capture auth headers before clearing local state; close the UI immediately.
  const pendingLogout = fetchAPI('/auth/logout', { method: 'POST', retries: 0 })
  localStorage.removeItem('auth_token')
  try {
    await pendingLogout
  } catch {}
  return { success: true }
}

// ──── Subscription ────

export async function getPlans() {
  return fetchAPI('/subscription/plans')
}

export async function getMySubscription() {
  return fetchAPI('/subscription/my')
}

export const getUpiPaymentSettings = () => fetchAPI('/subscription/payment-settings')
export const getMyPaymentRequests = (page = 1) => fetchAPI(`/subscription/payment-requests?page=${page}&limit=10`)
export const submitUpiPaymentRequest = data => fetchAPI('/subscription/payment-requests', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data), retries: 0,
})
export const adminGetPaymentSettings = () => fetchAPI('/admin/payment-settings')
export const adminSavePaymentSettings = data => fetchAPI('/admin/payment-settings', {
  method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data), retries: 0,
})
export const adminGetPaymentRequests = params => fetchAPI(`/admin/payment-requests?${new URLSearchParams(params)}`)
export const adminReviewPaymentRequest = (id, action, reason = '') => fetchAPI(`/admin/payment-requests/${id}/review`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, reason }), retries: 0,
})

export async function checkExpiry() {
  return fetchAPI('/subscription/check-expiry')
}

// ──── Admin ────

export async function adminDashboard() {
  return fetchAPI('/admin/dashboard')
}

export async function adminGetUsers(params = {}) {
  const q = new URLSearchParams(params).toString()
  return fetchAPI(`/admin/users${q ? '?' + q : ''}`)
}

export async function adminGetLapsedUsers(params = {}) {
  return adminGetUsers({ ...params, segment: 'lapsed' })
}

export async function adminGetUser(id) {
  return fetchAPI(`/admin/users/${id}`)
}

export async function adminGetUserSubscriptions(userId) {
  return fetchAPI(`/admin/users/${userId}/subscriptions`)
}

export async function adminGetSubscriptionLogs(params = {}) {
  const q = new URLSearchParams(params).toString()
  return fetchAPI(`/admin/subscription-logs${q ? '?' + q : ''}`)
}

export async function adminUpdateUserStatus(id, status, reason) {
  return fetchAPI(`/admin/users/${id}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status, reason }),
  })
}

export async function adminUpdateUserRole(id, role) {
  return fetchAPI(`/admin/users/${id}/role`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role }),
  })
}

export async function adminUpdateUserPlan(id, planSlug, reason, durationMonths, durationMinutes) {
  return fetchAPI(`/admin/users/${id}/plan`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ planSlug, reason, durationMonths, durationMinutes }),
  })
}

export async function adminGrantTrial(id, options) {
  return fetchAPI(`/admin/users/${id}/grant-trial`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options), timeoutMs: 40000,
  })
}

export async function adminGrantTrialAll(options) {
  return fetchAPI('/admin/grant-trial-all', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options), timeoutMs: 40000,
  })
}

export async function adminCreateAdmin(data) {
  return fetchAPI('/admin/admins', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
}

export function adminCreateUser({ name, email, password }) {
  return fetchAPI('/admin/users', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password }),
  })
}

export function adminUpdateUserPassword(id, password) {
  return fetchAPI(`/admin/users/${id}/password`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  })
}

export async function adminGetAdmins() {
  return fetchAPI('/admin/admins')
}

export async function adminGetPermissions() {
  return fetchAPI('/admin/permissions')
}

export async function adminGetPlans() {
  return fetchAPI('/admin/plans')
}

export async function adminUpdatePlan(id, data) {
  return fetchAPI(`/admin/plans/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
}

export async function adminGetCoupons() {
  return fetchAPI('/admin/coupons')
}

export async function adminCreateCoupon(data) {
  return fetchAPI('/admin/coupons', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
}

export async function adminUpdateCoupon(id, data) {
  return fetchAPI(`/admin/coupons/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
}

export async function adminGetSettings() {
  return fetchAPI('/admin/settings')
}

export async function adminUpdateSetting(key, value, reason) {
  return fetchAPI(`/admin/settings/${key}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ value, reason }),
  })
}

export async function adminGetAuditLogs(params = {}) {
  const q = new URLSearchParams(params).toString()
  return fetchAPI(`/admin/audit-logs${q ? '?' + q : ''}`)
}

export async function adminGetScraperStatus() {
  return fetchAPI('/admin/scraper/status')
}

export async function adminUpdateScraperCookie(cookie) {
  return fetchAPI('/admin/scraper/cookie', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cookie }),
  })
}

export async function adminTriggerEmergencyLogin() {
  return fetchAPI('/admin/scraper/emergency-login', {
    method: 'POST',
  })
}

// ──── Telegram Membership Gate ────

export async function initiateTelegramSession() {
  return fetchAPI('/telegram/initiate', { method: 'POST' })
}

export async function checkTelegramStatus(token) {
  const q = token ? `?token=${encodeURIComponent(token)}` : ''
  return fetchAPI(`/telegram/status${q}`)
}

export async function getTelegramSettings() {
  return fetchAPI('/telegram/settings')
}

export const adminGetTrialSettings = () => fetchAPI('/admin/trial-settings')
export const adminUpdateRights = (id, rights) => fetchAPI(`/admin/admins/${id}/rights`, {
  method: 'PATCH',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ rights }),
})

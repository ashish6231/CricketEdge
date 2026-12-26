import { useCallback, useEffect, useState } from 'react'
import {
  LoaderCircle,
  Check,
  Clock,
  Key,
  RefreshCw,
  AlertTriangle,
  UserPlus,
  Gift,
  Server,
  Globe,
  Database,
  ShieldCheck,
  Zap
} from 'lucide-react'
import {
  adminGetSettings,
  adminUpdateSetting,
  adminGetScraperStatus,
  adminUpdateScraperCookie,
  adminTriggerEmergencyLogin,
} from '../../api'
import { useToast } from '../../components/ToastProvider'
import {
  hydrateTrialForm,
  hydrateSignupMode,
  hydrateSiteMode,
  trialSavePatches,
  formatTrialSaveMessage,
  formatSignupModeMessage,
  formatSiteModeMessage,
  TRIAL_UNITS,
  SIGNUP_MODE_KEY,
  SIGNUP_MODES,
  SIGNUP_MODE_OPTIONS,
  SITE_MODE_KEY,
  SITE_MODES,
  SITE_MODE_OPTIONS,
} from '../../utils/trialSettingsAdmin'

export default function AdminSettings({ isSuperAdmin, initialSection = 'access' }) {
  const toast = useToast()
  const [section, setSection] = useState(initialSection)
  const [, setSettings] = useState([])
  const [loading, setLoading]   = useState(true)
  const [trialEnabled, setTrialEnabled] = useState(true)
  const [trialValue, setTrialValue] = useState(30)
  const [trialUnit, setTrialUnit] = useState('minutes')
  const [trialSaving, setTrialSaving] = useState(false)
  const [signupMode, setSignupMode] = useState('admin_only')
  const [signupModeSaving, setSignupModeSaving] = useState(false)
  const [siteMode, setSiteMode] = useState('paid')
  const [siteModeSaving, setSiteModeSaving] = useState(false)

  // Data feed session Countdown State
  const [scraperStatus, setScraperStatus] = useState(null)
  const [scraperLoading, setScraperLoading] = useState(false)
  const [newCookieInput, setNewCookieInput] = useState('')
  const [cookieSaving, setCookieSaving] = useState(false)
  const [showCookieInput, setShowCookieInput] = useState(false)
  const [emergencyLoading, setEmergencyLoading] = useState(false)
  const [showConfirmLoginModal, setShowConfirmLoginModal] = useState(false)

  const applySettings = useCallback(rows => {
    const list = Array.isArray(rows) ? rows : []
    setSettings(list)
    const trial = hydrateTrialForm(list)
    setTrialEnabled(trial.enabled)
    setTrialValue(trial.value)
    setTrialUnit(trial.unit)
    setSignupMode(hydrateSignupMode(list))
    setSiteMode(hydrateSiteMode(list))
  }, [])

  const load = useCallback(({ quiet = false } = {}) => {
    if (!quiet) setLoading(true)
    adminGetSettings()
      .then(res => applySettings(res.data))
      .catch(e => toast.error(e.detail || 'Failed to load'))
      .finally(() => { if (!quiet) setLoading(false) })
  }, [applySettings, toast])

  const loadScraper = useCallback(() => {
    setScraperLoading(true)
    adminGetScraperStatus()
      .then(res => {
        if (res?.data) setScraperStatus(res.data)
      })
      .catch(() => {})
      .finally(() => setScraperLoading(false))
  }, [])

  useEffect(() => {
    load()
    loadScraper()
    const timer = setInterval(loadScraper, 15000)
    return () => clearInterval(timer)
  }, [load, loadScraper])

  const handleSaveCookie = async () => {
    if (!newCookieInput.trim()) return toast.error('Please paste a cookie string')
    setCookieSaving(true)
    try {
      const res = await adminUpdateScraperCookie(newCookieInput.trim())
      toast.success('Session cookie saved to MariaDB')
      setNewCookieInput('')
      setShowCookieInput(false)
      if (res?.data) setScraperStatus(res.data)
    } catch (e) {
      toast.error(e.detail || e.message || 'Failed to update cookie')
    } finally {
      setCookieSaving(false)
    }
  }

  const handleEmergencyLogin = () => {
    setShowConfirmLoginModal(true)
  }

  const executeAutoLogin = async () => {
    setEmergencyLoading(true)
    try {
      const res = await adminTriggerEmergencyLogin()
      toast.success('Fresh session created and saved to MariaDB Database!')
      setShowConfirmLoginModal(false)
      if (res?.data) setScraperStatus(res.data)
      load({ quiet: true })
    } catch (e) {
      toast.error(e.detail || e.message || 'Auto-login failed')
      if (e.raw?.data) setScraperStatus(e.raw.data)
    } finally {
      setEmergencyLoading(false)
    }
  }

  const saveTrial = async () => {
    setTrialSaving(true)
    try {
      for (const patch of trialSavePatches({ enabled: trialEnabled, value: trialValue, unit: trialUnit })) {
        await adminUpdateSetting(patch.key, patch.value, 'Update free trial settings')
      }
      toast.success(formatTrialSaveMessage({ enabled: trialEnabled, value: trialValue, unit: trialUnit }))
      load({ quiet: true })
    } catch (e) {
      toast.error(e.detail || 'Save failed — all three trial settings must succeed')
    } finally {
      setTrialSaving(false)
    }
  }

  const saveSignupMode = async () => {
    setSignupModeSaving(true)
    try {
      await adminUpdateSetting(SIGNUP_MODE_KEY, signupMode, 'Update signup mode')
      toast.success(formatSignupModeMessage(signupMode))
      load({ quiet: true })
    } catch (e) {
      toast.error(e.detail || 'Failed to update signup mode')
    } finally {
      setSignupModeSaving(false)
    }
  }

  const saveSiteMode = async () => {
    setSiteModeSaving(true)
    try {
      await adminUpdateSetting(SITE_MODE_KEY, siteMode, 'Update website access mode')
      toast.success(formatSiteModeMessage(siteMode))
      load({ quiet: true })
    } catch (e) {
      toast.error(e.detail || 'Failed to update website access mode')
    } finally {
      setSiteModeSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="flex justify-center py-16">
        <LoaderCircle className="animate-spin text-primary" size={32} />
      </div>
    )
  }

  const isExpiringSoon = scraperStatus && parseFloat(scraperStatus.hoursLeft) < 3
  const sessionLabel = {
    active: 'Session loaded',
    expired: 'Cookie expired',
    missing: 'Cookie missing',
    rejected: 'Upstream rejected (HTTP 401)',
  }[scraperStatus?.sessionState] || (scraperStatus?.isConnected ? 'Session loaded' : 'Disconnected')
  const retryAt = scraperStatus?.loginRetryAt > Date.now() ? scraperStatus.loginRetryAt : null
  const missingCredentials = scraperStatus?.hasCredentials === false
  const provider = scraperStatus?.providerHost || 'Upstream provider'

  return (
    <div className="space-y-5">
      {!isSuperAdmin && (
        <div className="admin-notice-bar is-amber flex items-center gap-2">
          <AlertTriangle size={14} className="shrink-0" />
          <span>Only superadmins have permission to edit system settings.</span>
        </div>
      )}

      <div className="ce-settings-nav" role="group" aria-label="Settings category">
        {[
          ['access', 'Site access'], ['registration', 'Registration'],
          ['trial', 'Free trial'], ['feed', 'Data feed'],
        ].map(([key, label]) => (
          <button type="button" key={key} aria-pressed={section === key} onClick={() => setSection(key)}>
            {label}
            {key === 'feed' && (isExpiringSoon || scraperStatus?.isConnected === false) &&
              <AlertTriangle size={14} aria-label="Check data feed" />}
          </button>
        ))}
      </div>

      {/* 1. WEBSITE ACCESS MODE (FREE vs PAID) */}
      <div className="admin-settings-card" hidden={section !== 'access'}>
        <div className={`admin-settings-head ${siteMode === 'free' ? 'is-emerald' : 'is-amber'}`}>
          <div className="flex items-center gap-2.5">
            <div className={`admin-settings-icon ${siteMode === 'free' ? 'is-emerald' : 'is-amber'}`}>
              <Globe size={15} />
            </div>
            <div>
              <h2 className="font-bold text-text-primary text-sm">Website access</h2>
              <p className="text-[11px] text-text-muted">Control whether users need a paid subscription or free access to live matches</p>
            </div>
          </div>
          <span
            className="admin-pill"
            style={
              siteMode === 'free'
                ? { background: 'rgba(16,185,129,0.14)', color: '#10b981' }
                : { background: 'rgba(245,158,11,0.14)', color: '#d97706' }
            }
          >
            {siteMode === 'free' ? 'FREE MODE' : 'PAID MODE'}
          </span>
        </div>

        <div className="p-5 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {SITE_MODE_OPTIONS.map(option => {
              const selected = siteMode === option.value
              const isFree = option.value === 'free'
              return (
                <label
                  key={option.value}
                  className={`admin-choice-card ${selected ? (isFree ? 'is-selected-emerald' : 'is-selected-blue') : ''} ${!isSuperAdmin || siteModeSaving ? 'is-disabled' : ''}`}
                >
                  <span className="flex items-center gap-2.5">
                    <input
                      type="radio"
                      name="siteMode"
                      value={option.value}
                      checked={selected}
                      onChange={e => setSiteMode(e.target.value)}
                      disabled={!isSuperAdmin || siteModeSaving}
                      className={isFree ? 'accent-emerald-500' : 'accent-blue-600'}
                    />
                    <span className="text-sm font-bold text-text-primary">{option.label}</span>
                  </span>
                  <span className="mt-2 pl-6 text-xs text-text-muted leading-relaxed">
                    {option.description}
                  </span>
                </label>
              )
            })}
          </div>

          <div className={`admin-notice-bar ${siteMode === 'free' ? 'is-emerald' : 'is-amber'}`}>
            <span>{formatSiteModeMessage(siteMode)}</span>
          </div>

          {isSuperAdmin && (
            <div className="pt-1">
              <button
                type="button"
                onClick={saveSiteMode}
                disabled={siteModeSaving || !SITE_MODES.includes(siteMode)}
                className="admin-btn-primary"
              >
                {siteModeSaving ? <LoaderCircle size={14} className="animate-spin" /> : <Check size={14} />}
                Save Website Mode
              </button>
            </div>
          )}
        </div>
      </div>

      {/* 2. UPSTREAM SCRAPER SESSION & EXPIRY COUNTDOWN CARD */}
      <div className="admin-settings-card" hidden={section !== 'feed'}>
        <div className="admin-settings-head is-blue">
          <div className="flex items-center gap-2.5">
            <div className="admin-settings-icon is-blue">
              <Server size={15} />
            </div>
            <div>
              <h2 className="font-bold text-text-primary text-sm">Data feed session</h2>
              <p className="text-[11px] text-text-muted">{provider} live Betfair feed connection</p>
            </div>
          </div>

          {scraperStatus && (
            <span
              className="admin-pill"
              style={
                scraperStatus.isConnected
                  ? { background: 'rgba(16,185,129,0.14)', color: '#10b981' }
                  : { background: 'rgba(239,68,68,0.14)', color: '#ef4444' }
              }
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  scraperStatus.isConnected ? 'bg-emerald-500 animate-pulse' : 'bg-red-500'
                }`}
              />
              {sessionLabel}
            </span>
          )}
        </div>

        <div className="p-5 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="admin-telemetry-tile">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-text-secondary flex items-center gap-1.5">
                  <Clock size={13} className="text-text-muted" /> Time Remaining
                </span>
                <span
                  className="admin-pill text-[10px]"
                  style={{
                    background: scraperStatus?.isConnected ? 'rgba(16,185,129,0.14)' : 'rgba(239,68,68,0.14)',
                    color: scraperStatus?.isConnected ? '#10b981' : '#ef4444',
                  }}
                >
                  {scraperStatus?.sessionState === 'expired' ? 'Expired' : 'Stored cookie'}
                </span>
              </div>
              <div className="mt-3">
                <div
                  className="text-3xl font-black font-mono tracking-tight"
                  style={{ color: isExpiringSoon ? '#ef4444' : '#10b981' }}
                >
                  {scraperStatus && scraperStatus.hoursLeft !== 'Unknown' ? `${scraperStatus.hoursLeft}h` : '—'}
                </div>
                <div className="text-[11px] text-text-muted mt-1">
                  {scraperStatus?.expiryTimestamp
                    ? `Expires: ${new Date(scraperStatus.expiryTimestamp).toLocaleDateString('en-IN', {
                        timeZone: 'Asia/Kolkata',
                        day: '2-digit',
                        month: 'short',
                      })}, ${new Date(scraperStatus.expiryTimestamp).toLocaleTimeString('en-IN', {
                        timeZone: 'Asia/Kolkata',
                        hour: '2-digit',
                        minute: '2-digit',
                      })} IST`
                    : 'Expiry unavailable'}
                </div>
              </div>
            </div>

            <div className="admin-telemetry-tile">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-text-secondary flex items-center gap-1.5">
                  <Database size={13} className="text-text-muted" /> Cookie Storage
                </span>
                <span className="admin-pill text-[10px]" style={{ color: '#10b981', background: 'rgba(16,185,129,0.12)' }}>
                  MariaDB DB
                </span>
              </div>
              <div className="mt-3">
                <div className="text-xl font-black text-text-primary tracking-tight">
                  Single Source
                </div>
                <div className="text-[11px] text-text-muted mt-1">
                  Persisted across all deploys & restarts (Zero .env dependency)
                </div>
              </div>
            </div>

            <div className="admin-telemetry-tile">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-text-secondary flex items-center gap-1.5">
                  <ShieldCheck size={13} className="text-text-muted" /> Automatic login
                </span>
                <span className="admin-pill text-[10px]" style={missingCredentials || retryAt
                  ? { color: '#f59e0b', background: 'rgba(245,158,11,0.12)' }
                  : { color: '#10b981', background: 'rgba(16,185,129,0.12)' }}>
                  {!scraperStatus ? 'Checking' : missingCredentials ? 'Disabled' : retryAt ? 'Cooldown' : 'Enabled'}
                </span>
              </div>
              <div className="mt-3">
                <div className="text-xl font-black text-text-primary tracking-tight">
                  {missingCredentials ? 'Credentials missing' : retryAt && scraperStatus.loginRateLimited ? 'Upstream login limit reached' : 'Session recovery'}
                </div>
                <div className="text-[11px] text-text-muted mt-1">
                  {missingCredentials
                    ? 'Set TENNIS_EMAIL and TENNIS_PASSWORD on the server to enable automatic login.'
                    : retryAt
                    ? `Retry after ${new Date(retryAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })} IST`
                    : 'On expiry or HTTP 401, the feed checks for a newer cookie and signs in if needed.'}
                </div>
                {!scraperStatus?.isConnected && scraperStatus?.lastLoginError && !missingCredentials && (
                  <p role="status" className="text-xs text-text-secondary mt-2">
                    Last login attempt · {scraperStatus.lastLoginError}
                  </p>
                )}
              </div>
            </div>
          </div>

          {isSuperAdmin && (
            <div className="pt-3 flex flex-wrap items-center gap-2.5 border-t border-border/60">
              <button
                type="button"
                onClick={() => setShowCookieInput(!showCookieInput)}
                className="admin-btn-secondary"
              >
                <Key size={13} className="text-primary" />
                {showCookieInput ? 'Close editor' : 'Update cookie'}
              </button>

              <button
                type="button"
                onClick={loadScraper}
                disabled={scraperLoading}
                className="admin-btn-secondary"
              >
                <RefreshCw size={13} className={scraperLoading ? 'animate-spin' : ''} />
                Refresh status
              </button>

              <button
                type="button"
                onClick={handleEmergencyLogin}
                disabled={emergencyLoading || missingCredentials || Boolean(retryAt)}
                className="admin-btn-emerald sm:ml-auto"
              >
                {emergencyLoading ? <LoaderCircle size={13} className="animate-spin" /> : <Zap size={13} />}
                Sign in and refresh session
              </button>
            </div>
          )}

          {showCookieInput && (
            <div className="admin-sub-box p-4 space-y-3 mt-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-semibold text-text-primary">
                  Paste <span className="font-mono text-emerald-500">cricket_live_load_session</span> Cookie:
                </label>
                <span className="text-[11px] text-text-muted">Saves to MariaDB DB, disk & memory</span>
              </div>
              <textarea
                value={newCookieInput}
                onChange={e => setNewCookieInput(e.target.value)}
                placeholder="cricket_live_load_session=Fe26.2*1*..."
                className="admin-textarea font-mono h-24 resize-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCookieInput(false)}
                  className="admin-btn-secondary"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveCookie}
                  disabled={cookieSaving || !newCookieInput.trim()}
                  className="admin-btn-primary"
                >
                  {cookieSaving ? <LoaderCircle size={14} className="animate-spin" /> : <Check size={14} />}
                  Save to DB & Production
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 3. SIGNUP MODE CARD */}
      <div className="admin-settings-card" hidden={section !== 'registration'}>
        <div className="admin-settings-head">
          <div className="flex items-center gap-2.5">
            <div className="admin-settings-icon is-blue">
              <UserPlus size={15} />
            </div>
            <h2 className="font-bold text-text-primary text-sm">Registration</h2>
          </div>
        </div>
        <div className="p-5 space-y-4">
          <div className="grid gap-2.5 sm:grid-cols-3">
            {SIGNUP_MODE_OPTIONS.map(option => {
              const selected = signupMode === option.value
              return (
                <label
                  key={option.value}
                  className={`admin-choice-card ${selected ? 'is-selected-blue' : ''} ${!isSuperAdmin || signupModeSaving ? 'is-disabled' : ''}`}
                >
                  <span className="flex items-center gap-2.5">
                    <input
                      type="radio"
                      name="signupMode"
                      value={option.value}
                      checked={selected}
                      onChange={e => setSignupMode(e.target.value)}
                      disabled={!isSuperAdmin || signupModeSaving}
                      className="accent-blue-600"
                    />
                    <span className="text-sm font-semibold text-text-primary">{option.label}</span>
                  </span>
                  <span className="mt-1.5 pl-6 text-xs text-text-muted leading-relaxed">
                    {option.description}
                  </span>
                </label>
              )
            })}
          </div>

          <p className="text-xs text-text-muted">
            {formatSignupModeMessage(signupMode)}
          </p>

          {isSuperAdmin && (
            <div className="pt-1">
              <button
                type="button"
                onClick={saveSignupMode}
                disabled={signupModeSaving || !SIGNUP_MODES.includes(signupMode)}
                className="admin-btn-primary"
              >
                {signupModeSaving ? <LoaderCircle size={14} className="animate-spin" /> : <Check size={14} />}
                Save Signup Mode
              </button>
            </div>
          )}
        </div>
      </div>

      {/* 4. FREE TRIAL SETTINGS CARD */}
      <div className="admin-settings-card" hidden={section !== 'trial'}>
        <div className="admin-settings-head">
          <div className="flex items-center gap-2.5">
            <div className="admin-settings-icon is-emerald">
              <Gift size={15} />
            </div>
            <h2 className="font-bold text-text-primary text-sm">Free trial</h2>
          </div>
        </div>
        <div className="p-5 space-y-4">
          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={trialEnabled}
              onChange={e => setTrialEnabled(e.target.checked)}
              disabled={!isSuperAdmin || trialSaving}
              className="accent-emerald-500 w-4 h-4 rounded"
            />
            <span className="text-sm font-semibold text-text-primary">Enable automatic free trial for new users</span>
          </label>

          {trialEnabled && (
            <div className="space-y-1.5 pt-1">
              <label className="admin-field-label block">Trial Duration</label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="1"
                  aria-label="Trial duration" value={trialValue}
                  onChange={e => setTrialValue(e.target.value)}
                  disabled={!isSuperAdmin || trialSaving}
                  className="admin-field-input w-24"
                />
                <select
                  aria-label="Trial unit" value={trialUnit}
                  onChange={e => setTrialUnit(e.target.value)}
                  disabled={!isSuperAdmin || trialSaving}
                  className="admin-select"
                >
                  {TRIAL_UNITS.map(unit => (
                    <option key={unit} value={unit}>{unit}</option>
                  ))}
                </select>
              </div>
            </div>
          )}

          <p className="text-xs text-text-muted">
            {trialEnabled
              ? 'Applies only to newly granted trials. Active trials keep their current end time.'
              : 'Automatic trials are off. Superadmins can still grant trials from Users. Active trials keep their end time.'}
          </p>

          {isSuperAdmin && (
            <div className="pt-1">
              <button
                type="button"
                onClick={saveTrial}
                disabled={trialSaving}
                className="admin-btn-primary"
              >
                {trialSaving ? <LoaderCircle size={14} className="animate-spin" /> : <Check size={14} />}
                Save Trial Settings
              </button>
            </div>
          )}
        </div>
      </div>

      {/* CONFIRMATION MODAL: Auto-Login & Session Refresh */}
      {showConfirmLoginModal && (
        <div className="admin-modal-backdrop" role="dialog" aria-modal="true" aria-label="Confirm Auto-Login and Refresh">
          <div className="admin-modal-card max-w-md space-y-5">
            <div className="flex items-start gap-3.5">
              <div className="admin-modal-icon is-amber shrink-0">
                <AlertTriangle size={20} />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-text-primary tracking-tight">
                  Confirm Auto-Login & Refresh
                </h3>
                <p className="text-xs text-text-muted leading-relaxed">
                  Are you sure you want to trigger a new session login?
                </p>
              </div>
            </div>

            <div className="admin-sub-box p-3.5 text-xs space-y-2">
              <div className="flex items-center justify-between text-text-secondary">
                <span>Target Service:</span>
                <span className="text-emerald-500 font-semibold">{provider}</span>
              </div>
              <div className="pt-2 border-t border-border/60 text-[11px] text-amber-500 leading-normal flex items-start gap-1.5">
                <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                <span>
                  <strong>Daily Limit Warning:</strong> Upstream allows max 2 logins per 24 hours. A fresh session will revoke the previous cookie.
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setShowConfirmLoginModal(false)}
                disabled={emergencyLoading}
                className="admin-btn-secondary"
              >
                Cancel (Keep Current)
              </button>
              <button
                type="button"
                onClick={executeAutoLogin}
                disabled={emergencyLoading}
                className="admin-btn-emerald"
              >
                {emergencyLoading ? (
                  <>
                    <LoaderCircle size={14} className="animate-spin" />
                    Logging in...
                  </>
                ) : (
                  <>
                    <Zap size={14} />
                    Yes, Login & Refresh Now
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

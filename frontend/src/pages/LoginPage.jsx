import { normalizeGmailEmail, GMAIL_REQUIRED_MESSAGE } from '../../../server/shared/accountEmail.mjs'
import { useState, useEffect, useRef } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { Lock, Mail, Eye, EyeOff, User, LoaderCircle, AlertTriangle, X, Sparkles, ArrowRight, ShieldCheck } from 'lucide-react'
import { login, register, getSignupStatus } from '../api'
import { resolveAllowSignups, shouldNavigateAfterAuth, resolveSiteName, splitSiteName } from '../utils/publicAuth'

const TELEGRAM_URL = 'https://t.me/cricedgeonline'

export default function LoginPage({ onLoginSuccess, isModal = false, onClose, siteName: siteNameProp }) {
  const navigate = useNavigate()
  const location = useLocation()
  const [tab, setTab] = useState('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPass, setShowPass] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [allowSignups, setAllowSignups] = useState(false)
  const [siteName, setSiteName] = useState(siteNameProp || 'CricEdge')
  const [serverReady, setServerReady] = useState(false)
  const serverPingRef = useRef(null)

  // Wake Render from cold start as soon as modal opens
  // Poll /api/health until it responds, then mark serverReady
  useEffect(() => {
    const API_BASE = (import.meta.env?.VITE_API_URL || '') + '/api'
    let cancelled = false
    const ping = async () => {
      while (!cancelled) {
        try {
          const r = await fetch(`${API_BASE}/health`, { cache: 'no-store' })
          if (r.ok && !cancelled) { setServerReady(true); return }
        } catch { }
        if (!cancelled) await new Promise(r => setTimeout(r, 2000))
      }
    }
    serverPingRef.current = ping()
    return () => { cancelled = true }
  }, [])

  const [sessionReplacedMsg] = useState(() => {
    const urlReason = new URLSearchParams(window.location.search).get('reason') === 'session_replaced'
    const saved = sessionStorage.getItem('session_replaced_msg')
    if (saved) {
      sessionStorage.removeItem('session_replaced_msg')
      return saved
    }
    return urlReason ? 'Aapka account kisi doosre device par login ho gaya hai. Please dubara login karein.' : ''
  })
  const signupsDisabledRedirect = new URLSearchParams(window.location.search).get('error') === 'signups_disabled'

  const reset = () => { setError(''); setName(''); setEmail(''); setPassword('') }

  const switchTab = (t) => {
    setTab(t)
    reset()
  }

  useEffect(() => {
    if (siteNameProp) setSiteName(siteNameProp)
  }, [siteNameProp])

  useEffect(() => {
    // Use MainLayout's cached site meta if available — avoid extra API call
    try {
      const cached = sessionStorage.getItem('_site_meta')
      if (cached) {
        const { name, mode } = JSON.parse(cached)
        setSiteName(siteNameProp || name || 'CricEdge')
        // mode === 'free' means signups allowed
        setAllowSignups(mode === 'free' || true)
      }
    } catch { }
    getSignupStatus()
      .then((res) => {
        setAllowSignups(resolveAllowSignups(res))
        setSiteName(resolveSiteName(res, siteNameProp || 'CricEdge'))
      })
      .catch(() => setAllowSignups(false))
  }, [siteNameProp])

  useEffect(() => {
    if (new URLSearchParams(location.search).get('error') === 'gmail_required') setError(GMAIL_REQUIRED_MESSAGE)
  }, [location.search])

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError(''); setLoading(true)
    try {
      let res
      if (tab === 'login') {
        res = await login(email, password)
      } else {
        if (!allowSignups) {
          setError('New signups are currently disabled')
          setLoading(false)
          return
        }
        if (!name.trim()) { setError('Name required'); setLoading(false); return }
        const gmailEmail = normalizeGmailEmail(email)
        if (!gmailEmail) { setError(GMAIL_REQUIRED_MESSAGE); setLoading(false); return }
        res = await register(name.trim(), gmailEmail, password)
      }
      if (onLoginSuccess) onLoginSuccess(res.user?.email, res.user)
      if (shouldNavigateAfterAuth(isModal)) {
        navigate('/cricket', { replace: true })
      }
    } catch (err) {
      setError(err.detail || (tab === 'login' ? 'Login failed. Check credentials.' : 'Registration failed.'))
    } finally {
      setLoading(false)
    }
  }

  const shellClass = isModal
    ? 'auth-shell is-modal'
    : 'auth-shell min-h-screen flex flex-col items-center justify-center px-4 py-8'

  return (
    <div className={`auth-page ${shellClass}`}>
      <div className="auth-card">
        {isModal && onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close login"
            className="auth-close-btn"
          >
            <X size={16} />
          </button>
        )}

        {/* Brand & Telemetry Header */}
        <div className="auth-header">
          <div className="auth-brand-row">
            <div className="auth-logo-wrap">
              <picture>
                <source type="image/avif" srcSet="/brand-96.avif" />
                <img
                  src="/brand-96.webp"
                  width="56"
                  height="56"
                  decoding="async"
                  alt="CricEdge"
                  className="auth-logo-img"
                />
              </picture>
            </div>
            <div className={`auth-status-pill ${serverReady ? 'is-ready' : 'is-waking'}`}>
              <span className="auth-status-dot" />
              <span>{serverReady ? 'Live Auth Ready' : 'Waking Server…'}</span>
            </div>
          </div>

          <h1 className="auth-title">
            {(() => {
              const { prefix, suffix } = splitSiteName(siteName)
              return suffix ? <>{prefix}<span className="auth-title-accent">{suffix}</span></> : prefix
            })()}
          </h1>
          <p className="auth-description">
            {tab === 'login'
              ? 'Welcome back. Sign in to your live match & analytics workspace.'
              : 'Create your CricEdge account to unlock live odds, toss & session feeds.'}
          </p>
        </div>

        {/* 21st.dev Recessed Segmented Pill Tabs */}
        <div className="auth-tabs" role="tablist" aria-label="Authentication mode">
          {['login', 'signup'].map(t => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              aria-pressed={tab === t}
              onClick={() => switchTab(t)}
              className={`auth-tab-btn ${tab === t ? 'is-active' : ''}`}
            >
              {t === 'login' ? 'Sign In' : 'Sign Up'}
            </button>
          ))}
        </div>

        {/* Alerts */}
        {Boolean(sessionReplacedMsg) && (
          <div className="auth-alert is-warning" role="alert">
            <AlertTriangle size={14} className="shrink-0" />
            <span>{sessionReplacedMsg}</span>
          </div>
        )}
        {signupsDisabledRedirect && (
          <div className="auth-alert is-error" role="alert">
            <AlertTriangle size={14} className="shrink-0" />
            <span>New signups are currently disabled</span>
          </div>
        )}
        {error && (
          <div className="auth-alert is-error" role="alert">
            <AlertTriangle size={14} className="shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {tab === 'signup' && !allowSignups ? (
          <div className="auth-closed-panel" key="signup-closed">
            <div className="auth-closed-icon">
              <Sparkles size={18} />
            </div>
            <h2>Registration is Invite-Only</h2>
            <p className="auth-closed-copy">
              New public signups are currently closed. Reach out on Telegram to activate a new account.
            </p>
            <a
              href={TELEGRAM_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="auth-telegram-cta"
            >
              <span>Message @cricedgeonline</span>
              <ArrowRight size={15} />
            </a>
            <p className="auth-switch-hint">
              Already have an account?{' '}
              <button type="button" onClick={() => switchTab('login')} className="auth-switch-link">
                Sign In
              </button>
            </p>
          </div>
        ) : (
          <div key={tab} className="auth-form-stage">
            <form onSubmit={handleSubmit} className="auth-form">
              {tab === 'signup' && (
                <div className="auth-field">
                  <label htmlFor="auth-name" className="auth-label">Full Name</label>
                  <div className="auth-input-shell">
                    <User className="auth-input-icon" size={15} />
                    <input
                      id="auth-name"
                      name="name"
                      autoComplete="name"
                      type="text"
                      value={name}
                      onChange={e => setName(e.target.value)}
                      placeholder="Rahul Sharma"
                      required
                      disabled={loading}
                      className="auth-input"
                    />
                  </div>
                </div>
              )}

              <div className="auth-field">
                <label htmlFor="auth-email" className="auth-label">
                  {tab === 'signup' ? 'Gmail Address' : 'Email Address'}
                </label>
                <div className="auth-input-shell">
                  <Mail className="auth-input-icon" size={15} />
                  <input
                    id="auth-email"
                    name="email"
                    autoComplete="email"
                    type="email"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    placeholder={tab === 'signup' ? 'yourname@gmail.com' : 'your@email.com'}
                    required
                    disabled={loading}
                    className="auth-input"
                  />
                </div>
                {tab === 'signup' && (
                  <p className="auth-field-hint">Only @gmail.com email addresses are allowed.</p>
                )}
              </div>

              <div className="auth-field">
                <label htmlFor="auth-password" className="auth-label">Password</label>
                <div className="auth-input-shell">
                  <Lock className="auth-input-icon" size={15} />
                  <input
                    id="auth-password"
                    name="password"
                    autoComplete={tab === 'signup' ? 'new-password' : 'current-password'}
                    type={showPass ? 'text' : 'password'}
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    placeholder="••••••••"
                    required
                    disabled={loading}
                    minLength={6}
                    className="auth-input has-trailing"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass(p => !p)}
                    aria-label={showPass ? 'Hide password' : 'Show password'}
                    className="auth-eye-btn"
                  >
                    {showPass ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading || !serverReady}
                className="auth-submit-btn"
              >
                {loading ? (
                  <>
                    <LoaderCircle size={15} className="animate-spin" />
                    <span>{tab === 'login' ? 'Signing in…' : 'Creating account…'}</span>
                  </>
                ) : !serverReady ? (
                  <>
                    <LoaderCircle size={15} className="animate-spin" />
                    <span>Connecting to server…</span>
                  </>
                ) : (
                  <>
                    <span>{tab === 'login' ? 'Sign In to Workspace' : 'Create Account'}</span>
                    <ArrowRight size={15} />
                  </>
                )}
              </button>
            </form>

            <div className="auth-footer-meta">
              <div className="auth-security-note">
                <ShieldCheck size={13} />
                <span>Single-device protected session</span>
              </div>
              <p className="auth-switch-hint">
                {tab === 'login' ? (
                  <>
                    Don't have an account?{' '}
                    <button type="button" onClick={() => switchTab('signup')} className="auth-switch-link">
                      Sign Up
                    </button>
                  </>
                ) : (
                  <>
                    Already have an account?{' '}
                    <button type="button" onClick={() => switchTab('login')} className="auth-switch-link">
                      Sign In
                    </button>
                  </>
                )}
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

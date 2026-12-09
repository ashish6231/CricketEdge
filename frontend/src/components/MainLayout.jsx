import { Outlet, useLocation, Link, useNavigate } from 'react-router-dom'
import { Activity, Menu, X, Shield, LogOut, User, ChevronDown, BarChart3, Coins, Crown, CircleDot, Moon, Sun, RefreshCw } from 'lucide-react'
import { lazy, Suspense, useState, useEffect, useRef } from 'react'
import { getAuthStatus, logout, getSignupStatus, getTelegramSettings, checkTelegramStatus } from '../api'
import { getPlanLabel, hasProAccess, isActiveTrial, isPaidPro, getTrialMinutesLeft, formatTrialTimeLeft, getExpiryReminder } from '../lib/subscriptionAccess'
import { guestPathAfterLogout, resolveSiteName, splitSiteName, resolveSiteMode, isFreeMode } from '../utils/publicAuth'
import { useColorTheme } from '../utils/theme'
const LoginPage = lazy(() => import('../pages/LoginPage'))
const TelegramGateModal = lazy(() => import('./TelegramGateModal'))
import PageLoading from './PageLoading'
import PaidAccessAnnouncement from './PaidAccessAnnouncement'
import DataDelayedBanner from './DataDelayedBanner'
import TelegramLink, { TelegramIcon } from './TelegramLink'
import { shouldShowAnnouncement, markAnnouncementShown } from '../utils/announcementSession'
import { getSocket, updateSocketAuth } from '../socket'
import { useToast } from './ToastProvider'
import { prefetchRoute } from '../lib/routePrefetch'
import { useHistoryScroll } from '../lib/useHistoryView'
import { getPublicPage, indexRobots, noIndexRobots, siteOrigin } from '../lib/publicPages'
import StudioLaunch from '../studio/StudioLaunch'
import { studioAccessKey } from '../studio/presentation'

const NAV_ITEMS = [
  { path: '/cricket', label: 'Cricket', icon: Activity },
  { path: '/toss', label: 'Toss', icon: Coins },
  { path: '/tennis', label: 'Tennis', icon: CircleDot },
  { path: '/session', label: 'Session', icon: BarChart3 },
]

const PTR_THRESHOLD = 58

function isTouchAtScrollTop(target) {
  if (typeof window !== 'undefined' && window.scrollY > 1) return false
  let node = target instanceof Element ? target : null
  while (node && node !== document.body) {
    if (node.scrollTop > 1) return false
    node = node.parentElement
  }
  return true
}

export default function MainLayout() {
  const toast = useToast()
  const location = useLocation()
  const navigate  = useNavigate()
  const { isDark, toggleTheme } = useColorTheme()
  const [mobileMenu, setMobileMenu] = useState(false)
  const [isLoggedIn, setIsLoggedIn] = useState(() => !!localStorage.getItem('auth_token'))
  const [authUser, setAuthUser]     = useState(null)
  const [authReady, setAuthReady]   = useState(() => !localStorage.getItem('auth_token'))
  const [loginOpen, setLoginOpen]   = useState(false)
  const [announcementOpen, setAnnouncementOpen] = useState(() => shouldShowAnnouncement(window.sessionStorage))
  const [accessNoticeOpen, setAccessNoticeOpen] = useState(() => shouldShowAnnouncement(window.sessionStorage, 'access'))
  const [siteModeReady, setSiteModeReady] = useState(false)
  const [lastUpdated, setLastUpdated] = useState(null)
  const [dropdown, setDropdown]     = useState(false)
  const [trialBannerHeight, setTrialBannerHeight] = useState(44)
  const [siteName, setSiteName]     = useState('CricEdge')
  const [siteMode, setSiteMode]     = useState('paid')
  const [telegramGateRequired, setTelegramGateRequired] = useState(false)
  const [telegramLockReason, setTelegramLockReason]     = useState(null)
  const [telegramGateEnabled, setTelegramGateEnabled]   = useState(true)
  const dropRef = useRef(null)
  const trialBannerRef = useRef(null)
  const expiryReminderKey = useRef('')
  const mainRef = useRef(null)
  useHistoryScroll(mainRef)

  useEffect(() => {
    try { localStorage.removeItem('live_desk_mode') } catch { /* ignore */ }
    // Ping server on app load to wake Render from cold start
    // Non-blocking — just fires and forgets
    fetch((import.meta.env?.VITE_API_URL || '') + '/api/health').catch(() => {})
  }, [])

  useEffect(() => {
    let cancelled = false
    let lastRefreshAt = 0
    let retryTimer = null
    let retryAttempt = 0
    const AUTH_REFRESH_MIN_MS = 60 * 1000

    const clearRetry = () => {
      if (retryTimer) {
        clearTimeout(retryTimer)
        retryTimer = null
      }
    }

    const scheduleRecovery = () => {
      clearRetry()
      if (cancelled || !localStorage.getItem('auth_token')) return
      const delay = Math.min(15000, 2000 * (2 ** retryAttempt))
      retryAttempt = Math.min(retryAttempt + 1, 3)
      retryTimer = setTimeout(() => {
        if (!cancelled && localStorage.getItem('auth_token')) refresh(true)
      }, delay)
    }

    const refresh = (force = false) => {
      const now = Date.now()
      if (!force && now - lastRefreshAt < AUTH_REFRESH_MIN_MS) return
      lastRefreshAt = now

      const pendingToken = sessionStorage.getItem('pending_token')
      if (pendingToken) {
        localStorage.setItem('auth_token', pendingToken)
        sessionStorage.removeItem('pending_token')
        updateSocketAuth(pendingToken)
      }

      // If token exists, show logged-in state immediately while confirming with server.
      const hasToken = !!localStorage.getItem('auth_token')
      if (hasToken && force) {
        setIsLoggedIn(true)
      }

      getAuthStatus().then(data => {
        if (cancelled) return
        if (data.softFail) {
          if (localStorage.getItem('auth_token')) {
            setIsLoggedIn(true)
            scheduleRecovery()
          }
          setAuthReady(true)
          return
        }
        clearRetry()
        retryAttempt = 0
        setAuthUser(data.user || null)
        setIsLoggedIn(data.isLoggedIn || false)
        setAuthReady(true)
      }).catch(() => {
        if (!cancelled) {
          if (localStorage.getItem('auth_token')) {
            setIsLoggedIn(true)
            scheduleRecovery()
          }
          setAuthReady(true)
        }
      })
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh(false)
    }
    refresh(true)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      clearRetry()
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  useEffect(() => {
    const page = getPublicPage(location.pathname)
    const isMatch = /^\/(cricket|toss|session|tennis)\/match\/[^/]+\/?$/.test(location.pathname)
    const title = /^\/studio(?:\/|$)/.test(location.pathname) ? 'CricEdge Studio' : page ? `${page.title} | ${siteName}` : siteName
    const description = page?.description || `Live scores, match odds and market activity on ${siteName}.`
    document.title = title
    document.querySelector('meta[name="description"]')?.setAttribute('content', description)
    document.querySelector('meta[property="og:title"]')?.setAttribute('content', title)
    document.querySelector('meta[property="og:description"]')?.setAttribute('content', description)
    document.querySelector('meta[name="robots"]')?.setAttribute('content', page || isMatch ? indexRobots : noIndexRobots)

    const canonical = document.querySelector('link[rel="canonical"]')
    const openGraphUrl = document.querySelector('meta[property="og:url"]')
    if (page) {
      const url = siteOrigin + page.path
      const link = canonical || document.createElement('link')
      const meta = openGraphUrl || document.createElement('meta')
      link.rel = 'canonical'
      link.href = url
      meta.setAttribute('property', 'og:url')
      meta.content = url
      if (!canonical) document.head.append(link)
      if (!openGraphUrl) document.head.append(meta)
    } else {
      canonical?.remove()
      openGraphUrl?.remove()
    }
  }, [location.pathname, siteName])

  useEffect(() => {
    // Use sessionStorage cache to avoid re-fetching on every navigation
    const cached = sessionStorage.getItem('_site_meta')
    if (cached) {
      try {
        const { name, mode } = JSON.parse(cached)
        setSiteName(name)
        setSiteMode(mode)
      } catch { /* ignore bad cache */ }
    }
    getSignupStatus()
      .then((res) => {
        const name = resolveSiteName(res)
        const mode = resolveSiteMode(res)
        setSiteName(name)
        setSiteMode(mode)
        try { sessionStorage.setItem('_site_meta', JSON.stringify({ name, mode })) } catch { /* ignore */ }
      })
      .catch(() => {})
      .finally(() => setSiteModeReady(true))
  }, [])

  useEffect(() => {
    const open = () => {
      sessionStorage.removeItem('open_login_modal')
      setLoginOpen(true)
    }
    window.addEventListener('open-login-modal', open)
    if (sessionStorage.getItem('open_login_modal')) {
      sessionStorage.removeItem('open_login_modal')
      setLoginOpen(true)
    }
    const err = new URLSearchParams(location.search).get('error')
    if (err === 'signups_disabled' || err === 'google_auth_failed' || err === 'gmail_required') {
      setLoginOpen(true)
    }
    return () => window.removeEventListener('open-login-modal', open)
  }, [location.search])

  // Real-time session replacement: when 2nd device logs in, instantly log out on this device!
  useEffect(() => {
    const socket = getSocket()
    const onSessionReplaced = (data) => {
      localStorage.removeItem('auth_token')
      sessionStorage.removeItem(studioAccessKey)
      updateSocketAuth(null)
      setIsLoggedIn(false)
      setAuthUser(null)
      sessionStorage.setItem('session_replaced_msg', data?.message || 'Aapka account kisi doosre device par login ho gaya hai. Please dubara login karein.')
      navigate('/', { replace: true })
      setLoginOpen(true)
    }
    socket.on('session:replaced', onSessionReplaced)

    const onCustomSessionReplaced = (e) => {
      sessionStorage.removeItem(studioAccessKey)
      updateSocketAuth(null)
      setIsLoggedIn(false)
      setAuthUser(null)
      sessionStorage.setItem('session_replaced_msg', e?.detail?.message || 'Aapka account kisi doosre device par login ho gaya hai. Please dubara login karein.')
      setLoginOpen(true)
    }
    window.addEventListener('session-replaced', onCustomSessionReplaced)

    return () => {
      socket.off('session:replaced', onSessionReplaced)
      window.removeEventListener('session-replaced', onCustomSessionReplaced)
    }
  }, [navigate])

  // Close dropdown on outside click
  useEffect(() => {
    const handler = (e) => { if (dropRef.current && !dropRef.current.contains(e.target)) setDropdown(false) }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  useEffect(() => { setMobileMenu(false); setDropdown(false) }, [location.pathname])

  useEffect(() => {
    if (!loginOpen) return
    const previousFocus = document.activeElement
    const originalOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const dialog = document.getElementById('site-login-dialog')
    dialog?.querySelector('button, input')?.focus()
    const onKey = event => {
      if (event.key === 'Escape') setLoginOpen(false)
      if (event.key !== 'Tab') return
      const controls = [...(dialog?.querySelectorAll('button, input, a[href]') || [])].filter(element => !element.disabled && element.getClientRects().length)
      const first = controls[0], last = controls.at(-1)
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }
    document.addEventListener('keydown', onKey)
    return () => { document.body.style.overflow = originalOverflow; document.removeEventListener('keydown', onKey); previousFocus?.focus() }
  }, [loginOpen])

  useEffect(() => {
    const onKey = event => { if (event.key === 'Escape') { setDropdown(false); setMobileMenu(false) } }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    if (!mobileMenu || window.innerWidth >= 768) return
    const previousFocus = document.activeElement
    const drawer = document.querySelector('[data-league-drawer]')
    const originalOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const timer = window.setTimeout(() => drawer?.querySelector('button, input')?.focus(), 100)
    const onKey = event => {
      if (event.key !== 'Tab') return
      const controls = [...(drawer?.querySelectorAll('button, input') || [])].filter(element => !element.disabled && element.getClientRects().length)
      const first = controls[0], last = controls.at(-1)
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }
    document.addEventListener('keydown', onKey)
    return () => { clearTimeout(timer); document.removeEventListener('keydown', onKey); document.body.style.overflow = originalOverflow; previousFocus?.focus() }
  }, [mobileMenu])

  useEffect(() => {
    const handler = (e) => setLastUpdated(e.detail?.time || new Date())
    window.addEventListener('data-refreshed', handler)
    return () => window.removeEventListener('data-refreshed', handler)
  }, [])

  const isAdmin = authUser?.role === 'admin' || authUser?.role === 'superadmin'
  const isFree = isFreeMode(siteMode)
  const onTrial = isActiveTrial(authUser)
  const paidPro = isPaidPro(authUser)
  const planLabel = getPlanLabel(authUser)
  const initials = authUser?.name?.[0]?.toUpperCase() || '?'

  useEffect(() => {
    const reminder = getExpiryReminder(authUser)
    if (!reminder) {
      expiryReminderKey.current = ''
      return
    }
    const key = `${authUser?.id || authUser?.email}:${reminder.planSlug}:${reminder.expiresAt}`
    if (expiryReminderKey.current === key) return
    expiryReminderKey.current = key
    toast.warning(reminder.message, 5000)
  }, [authUser, toast])

  // Clear Telegram Gate immediately if visitor is NOT logged in, or if Admin
  useEffect(() => {
    if (!isLoggedIn || isAdmin) {
      setTelegramGateRequired(false)
      setTelegramLockReason(null)
    }
  }, [isLoggedIn, isAdmin])

  // ─── Telegram Membership Gate Check: ONLY for Logged-In Non-Admin Users ───
  useEffect(() => {
    let cancelled = false

    // If not logged in, or if admin: NEVER show popup on website open!
    if (!isLoggedIn || !authUser || isAdmin) {
      setTelegramGateRequired(false)
      setTelegramLockReason(null)
      return
    }

    getTelegramSettings().then(settings => {
      if (cancelled || !isLoggedIn || isAdmin) return
      const enabled = settings?.gateEnabled === true
      setTelegramGateEnabled(enabled)
      if (!enabled) {
        setTelegramGateRequired(false)
        setTelegramLockReason(null)
        return
      }

      // Check if user account has Telegram verified
      if (!authUser.telegramId) {
        setTelegramGateRequired(true)
        setTelegramLockReason('Website use karne ke liye please hamara official Telegram channel @cricedge_online join karein.')
        return
      }

      // If Telegram is verified, check live membership in @cricedge_online
      checkTelegramStatus().then(statusRes => {
        if (cancelled || !isLoggedIn || isAdmin) return
        if (!statusRes.isVerified || statusRes.leftGroup || !statusRes.isLinked) {
          setTelegramGateRequired(true)
          if (statusRes.leftGroup) {
            setTelegramLockReason('Aapne @cricedge_online Telegram channel chhod diya hai! Dobara join karein.')
          } else {
            setTelegramLockReason('Website use karne ke liye please hamara official Telegram channel @cricedge_online join karein.')
          }
        } else {
          setTelegramGateRequired(false)
          setTelegramLockReason(null)
        }
      }).catch(() => {})
    }).catch(() => {})

    const onGateReq = (e) => {
      if (!isLoggedIn || isAdmin || !telegramGateEnabled) return
      setTelegramGateRequired(true)
      if (e.detail?.code === 'LEFT_GROUP') {
        setTelegramLockReason('Aapne @cricedge_online Telegram channel chhod diya hai! Dobara join karein.')
      } else {
        setTelegramLockReason('Website use karne ke liye please hamara official Telegram channel @cricedge_online join karein.')
      }
    }
    window.addEventListener('telegram-gate-required', onGateReq)

    return () => {
      cancelled = true
      window.removeEventListener('telegram-gate-required', onGateReq)
    }
  }, [isLoggedIn, authUser, isAdmin, telegramGateEnabled])

  // Background Heartbeat: Check membership status every 60s (ONLY for logged-in regular users)
  useEffect(() => {
    if (!telegramGateEnabled || !isLoggedIn || !authUser || isAdmin) return
    const interval = setInterval(async () => {
      if (!isLoggedIn || isAdmin) return
      try {
        const res = await checkTelegramStatus()
        if (res.success) {
          if (!res.isVerified || res.leftGroup || !res.isLinked) {
            setTelegramGateRequired(true)
            setTelegramLockReason(res.leftGroup
              ? 'Aapne @cricedge_online Telegram channel chhod diya hai! Dobara join karein.'
              : 'Website use karne ke liye please hamara official Telegram channel @cricedge_online join karein.')
          } else {
            setTelegramGateRequired(false)
            setTelegramLockReason(null)
          }
        }
      } catch {}
    }, 60000)
    return () => clearInterval(interval)
  }, [telegramGateEnabled, isLoggedIn, authUser, isAdmin])

  const handleTelegramVerified = () => {
    setTelegramGateRequired(false)
    setTelegramLockReason(null)
    // Refresh user state so telegramId is stored in authUser
    getAuthStatus().then(data => {
      if (data.isLoggedIn && data.user) {
        setAuthUser(data.user)
      }
    }).catch(() => {})
    window.dispatchEvent(new CustomEvent('data-refreshed'))
  }

  const handleLoginSuccess = (email, user) => {
    setIsLoggedIn(true)
    setAuthUser(user || null)
    updateSocketAuth(localStorage.getItem('auth_token'))
    if (user?.role === 'admin' || user?.role === 'superadmin') {
      setTelegramGateRequired(false)
      setTelegramLockReason(null)
    } else if (!user?.telegramId) {
      setTelegramGateRequired(true)
      setTelegramLockReason('Website use karne ke liye please hamara official Telegram channel @cricedge_online join karein.')
    }
    setLoginOpen(false)
    navigate(sessionStorage.getItem('cricedge:pending-checkout') ? '/subscription' : '/cricket', { replace: true })
  }

  const handleLogout = () => {
    // Update UI instantly, fire API in background
    logout().catch(() => {})
    sessionStorage.removeItem(studioAccessKey)
    updateSocketAuth(null)
    setIsLoggedIn(false)
    setAuthUser(null)
    setAuthReady(true)
    setDropdown(false)
    setLoginOpen(false)
    navigate(guestPathAfterLogout(location.pathname), { replace: true })
  }

  useEffect(() => {
    const socket = getSocket()
    let cancelled = false
    const refreshPlan = async () => {
      const data = await getAuthStatus()
      if (cancelled || data.softFail) return
      setAuthUser(data.user || null)
      setIsLoggedIn(Boolean(data.isLoggedIn))
      updateSocketAuth(localStorage.getItem('auth_token'))
    }
    socket.on('planUpdate', refreshPlan)
    return () => { cancelled = true; socket.off('planUpdate', refreshPlan) }
  }, [])

  const isSportsPage =
    location.pathname === '/' ||
    location.pathname.startsWith('/cricket') ||
    location.pathname.startsWith('/session') ||
    location.pathname.startsWith('/tennis') ||
    location.pathname.startsWith('/toss')

  const telegramGateOpen = telegramGateRequired && telegramGateEnabled && isLoggedIn && !isAdmin
  const showAccessNotice = accessNoticeOpen && authReady && siteModeReady && !isFree && !hasProAccess(authUser) && (!isLoggedIn || Boolean(authUser)) && !loginOpen && !telegramGateOpen
  const showAnnouncement = announcementOpen && authReady && siteModeReady && isFree && !loginOpen && !telegramGateOpen
  useEffect(() => {
    // Mark on display so refreshing even an undismissed announcement will not reopen it.
    if (showAnnouncement) markAnnouncementShown(window.sessionStorage)
  }, [showAnnouncement])
  useEffect(() => {
    if (showAccessNotice) markAnnouncementShown(window.sessionStorage, 'access')
  }, [showAccessNotice])
  const dismissAnnouncement = () => {
    setAnnouncementOpen(false)
  }

  useEffect(() => {
    if (!onTrial || isFree || !trialBannerRef.current) return
    const observer = new ResizeObserver(([entry]) => setTrialBannerHeight(entry.target.offsetHeight))
    observer.observe(trialBannerRef.current)
    return () => observer.disconnect()
  }, [onTrial, isFree])

  const spotRafRef = useRef(0)
  const ptrRef = useRef({ active: false, startX: 0, startY: 0, pulling: false })
  const [pullDistance, setPullDistance] = useState(0)
  const [isPullDragging, setIsPullDragging] = useState(false)
  const [ptrRefreshing, setPtrRefreshing] = useState(false)

  const handlePtrTouchStart = (event) => {
    if (ptrRefreshing || mobileMenu || loginOpen || telegramGateOpen) return
    if (event.touches.length !== 1) return
    const target = event.target
    if (target?.closest?.('[data-league-drawer], [role="dialog"], .recharts-wrapper, input, textarea, select')) return
    if (!isTouchAtScrollTop(target)) return
    const touch = event.touches[0]
    ptrRef.current = { active: true, startX: touch.clientX, startY: touch.clientY, pulling: false }
  }

  const handlePtrTouchMove = (event) => {
    const state = ptrRef.current
    if (!state.active || ptrRefreshing || event.touches.length !== 1) return
    const touch = event.touches[0]
    const dx = touch.clientX - state.startX
    const dy = touch.clientY - state.startY
    if (!state.pulling) {
      if (Math.abs(dy) < 8 && Math.abs(dx) < 8) return
      if (dy <= 0 || Math.abs(dx) >= Math.abs(dy) * 0.9 || !isTouchAtScrollTop(event.target)) {
        state.active = false
        return
      }
      state.pulling = true
      setIsPullDragging(true)
    }
    const clamped = Math.max(0, Math.min(92, (dy - 8) * 0.48))
    setPullDistance(clamped)
  }

  const handlePtrTouchEnd = () => {
    const state = ptrRef.current
    if (!state.active) return
    const shouldRefresh = state.pulling && pullDistance >= PTR_THRESHOLD
    ptrRef.current = { active: false, startX: 0, startY: 0, pulling: false }
    setIsPullDragging(false)
    if (shouldRefresh) {
      setPtrRefreshing(true)
      setPullDistance(50)
      window.setTimeout(() => window.location.reload(), 160)
      return
    }
    setPullDistance(0)
  }

  const handleSpotlightMove = (event) => {
    if (event.pointerType === 'touch') return
    const card = event.target?.closest?.('.match-card, .toss-exchange-card, .subscription-plan-card, .session-card, .auth-card, .login-gate-card, .admin-stat-card, .admin-card, .admin-user-card, .admin-settings-card, .admin-plan-card, .admin-payment-request')
    if (!card || spotRafRef.current) return
    const { clientX, clientY } = event
    spotRafRef.current = requestAnimationFrame(() => {
      spotRafRef.current = 0
      const rect = card.getBoundingClientRect()
      card.style.setProperty('--spot-x', `${clientX - rect.left}px`)
      card.style.setProperty('--spot-y', `${clientY - rect.top}px`)
    })
  }

  return (
    <div onPointerMove={handleSpotlightMove} className={`app-shell flex flex-col h-dvh overflow-hidden ${onTrial && !isFree ? 'has-trial-banner' : ''}`} style={{ '--trial-banner-height': `${trialBannerHeight}px` }}>
      <a href="#main-content" className="skip-link">Skip to content</a>
      {/* Top accent */}

      {/* Header */}
      <header className="site-header">
        <div className="site-header-inner">
          {/* Leagues drawer toggle — mobile only */}
          {isSportsPage && (
            <button
              type="button"
              className="site-drawer-toggle md:hidden inline-flex items-center justify-center p-1.5 rounded-lg transition-colors shrink-0"
              onClick={() => setMobileMenu((m) => !m)}
              aria-label="Toggle leagues drawer"
              aria-expanded={mobileMenu}
              title="Toggle leagues"
            >
              {mobileMenu ? <X size={18} /> : <Menu size={18} />}
            </button>
          )}

          {/* Logo */}
          <Link to="/" className="site-brand" aria-label={`${siteName} home`}>
            <span className="brand-logo" aria-hidden="true" />
            <span className="site-brand-name">
              {(() => {
                const { prefix, suffix } = splitSiteName(siteName)
                return suffix ? <>{prefix}<span className="text-primary">{suffix}</span></> : prefix
              })()}
            </span>
          </Link>

          {/* Nav */}
          {(
            <nav className="site-nav" aria-label="Main navigation">
              {NAV_ITEMS.map(item => {
                const Icon = item.icon
                const active = location.pathname.startsWith(item.path) || (item.path === '/cricket' && location.pathname === '/')
                return (
                <Link key={item.path} to={item.path === '/cricket' ? '/' : item.path}
                  onPointerEnter={() => prefetchRoute(item.path)}
                  onTouchStart={() => prefetchRoute(item.path)}
                  onFocus={() => prefetchRoute(item.path)}
                  onClick={() => {
                    if (item.path === '/toss') {
                      try { localStorage.setItem('toss_selected_comp', 'ALL') } catch {}
                    }
                  }}
                  className={active ? 'is-active' : ''}
                  aria-current={active ? 'page' : undefined}>
                  <Icon size={17} />
                  <span>{item.label}</span>
                </Link>
              )})}
            </nav>
          )}

          {/* Right side */}
          <div className="site-header-actions">
            <button
              type="button"
              onClick={toggleTheme}
              className="site-theme-toggle"
              aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
              title={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {isDark ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
            </button>

            <TelegramLink className="site-telegram-link" aria-label="Join our official Telegram channel (opens in a new tab)">
              <TelegramIcon size={17} />
              <span className="site-telegram-desktop-label">Join Telegram</span>
              <span className="site-telegram-mobile-label">Join</span>
            </TelegramLink>

            {/* Admin button — navbar me */}
            {isAdmin && (
              <Link to="/admin"
                onPointerEnter={() => prefetchRoute('/admin')}
                onFocus={() => prefetchRoute('/admin')}
                className="site-admin-link hidden sm:flex"
                aria-label="Admin workspace">
                <Shield size={14} aria-hidden="true" />
                <span>Admin</span>
              </Link>
            )}
            {/* Live clock */}
            {lastUpdated && (
              <div className="site-header-clock">
                <span className="site-header-clock-dot" aria-hidden="true" />
                {lastUpdated.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </div>
            )}


            {isLoggedIn && authUser ? (
              /* ── Profile dropdown ── */
              <div className="relative" ref={dropRef}>
                <button type="button" onClick={() => setDropdown(d => !d)} aria-expanded={dropdown} aria-controls="site-account-menu" aria-label="Account menu"
                  className="site-account-trigger">
                  {/* Avatar circle */}
                  <span className="site-account-avatar">
                    {initials}
                  </span>
                  <span className="site-account-name hidden sm:block text-xs font-semibold text-text-primary max-w-24 truncate">
                    {authUser.name}
                  </span>
                  <ChevronDown size={12} className="text-text-muted" />
                </button>

                {dropdown && (
                  <div id="site-account-menu" className="site-account-menu">
                    {/* User info */}
                    <div className="px-4 py-3 border-b border-border/60">
                      <div className="font-bold text-sm text-text-primary truncate">{authUser.name}</div>
                      <div className="text-xs text-text-muted truncate">{authUser.email}</div>
                      <div className="flex items-center gap-1 mt-1">
                        {authUser.role !== 'user' && (
                          <span className="text-xs font-bold px-1.5 py-0.5 rounded-full bg-purple-100 text-purple-700 capitalize">
                            {authUser.role}
                          </span>
                        )}
                        <span className={`text-xs font-bold px-1.5 py-0.5 rounded-full ${
                          isFree
                            ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-400/30'
                            : onTrial
                              ? 'bg-violet-100 text-violet-700'
                              : paidPro
                                ? 'bg-yellow-100 text-yellow-700'
                                : 'bg-gray-100 text-gray-500'
                        }`}>
                          {isFree ? 'Free Access' : planLabel}
                        </span>
                      </div>
                    </div>

                    {/* Profile link */}
                    <Link to="/profile" onPointerEnter={() => prefetchRoute('/profile')} onClick={() => setDropdown(false)}
                      className="flex items-center gap-2.5 px-4 py-2.5 text-sm text-text-secondary hover:bg-[#1a1a1a] transition-colors">
                      <User size={14} className="text-text-muted" /> My Profile
                    </Link>

                    <StudioLaunch isLoggedIn={isLoggedIn} onLaunch={() => setDropdown(false)} />

                    {/* Subscription */}
                    <Link to="/subscription" onPointerEnter={() => prefetchRoute('/subscription')} onClick={() => setDropdown(false)}
                      className="flex items-center gap-2.5 px-4 py-2.5 text-sm text-text-secondary hover:bg-[#1a1a1a] transition-colors">
                      <Crown size={14} className="text-primary" />
                      {paidPro ? 'Manage Subscription' : onTrial ? 'Choose a plan before trial ends' : 'Explore Lite & Pro'}
                    </Link>

                    {isAdmin && <Link to="/admin" onPointerEnter={() => prefetchRoute('/admin')} onClick={() => setDropdown(false)} className="flex items-center gap-2.5 px-4 py-2.5 text-sm text-text-secondary"><Shield size={14} /> Admin workspace</Link>}

                    {/* Logout */}
                    <button onClick={handleLogout}
                      className="flex items-center gap-2.5 w-full px-4 py-2.5 text-sm text-loss hover:bg-[#1a1a1a] transition-colors border-t border-border/60">
                      <LogOut size={14} /> Logout
                    </button>
                  </div>
                )}
              </div>
            ) : isLoggedIn && !authUser ? (
              /* ── Token exists but authUser not yet loaded — show avatar skeleton ── */
              <div className="site-account-loading animate-pulse" aria-hidden="true" />
            ) : (
              /* ── Not logged in — show login button immediately ── */
              <button type="button" onClick={() => setLoginOpen(true)}
                className="ui-button ui-button-primary site-login-button">
                <User size={15} /><span>Sign in</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Trial banner */}
      {onTrial && !isFree && (
        <div ref={trialBannerRef} className="site-trial-banner">
          🎁 Free trial active — {formatTrialTimeLeft(getTrialMinutesLeft(authUser))} left with full live match access.
          {' '}<Link to="/subscription" className="underline text-white">Choose a plan</Link> before trial ends.
        </div>
      )}

      {/* Pull-to-refresh indicator (touch/phone) */}
      {(pullDistance > 6 || ptrRefreshing) && (
        <div
          className={`site-ptr-indicator ${pullDistance >= PTR_THRESHOLD || ptrRefreshing ? 'is-ready' : ''}`}
          role="status"
          aria-live="polite"
        >
          <RefreshCw
            size={15}
            className={ptrRefreshing ? 'animate-spin' : ''}
            style={ptrRefreshing ? undefined : { transform: `rotate(${Math.min(270, Math.round(pullDistance * 3.5))}deg)` }}
          />
          <span>
            {ptrRefreshing
              ? 'Refreshing...'
              : pullDistance >= PTR_THRESHOLD
                ? 'Release to refresh'
                : 'Pull to refresh'}
          </span>
        </div>
      )}

      {/* Content */}
      <main
        ref={mainRef}
        id="main-content"
        tabIndex={-1}
        className="site-main flex-1 min-h-0 min-w-0 w-full"
        onTouchStart={handlePtrTouchStart}
        onTouchMove={handlePtrTouchMove}
        onTouchEnd={handlePtrTouchEnd}
        onTouchCancel={handlePtrTouchEnd}
        style={pullDistance > 0 || ptrRefreshing ? {
          transform: `translateY(${Math.round(pullDistance * 0.45)}px)`,
          transition: isPullDragging ? 'none' : 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)',
        } : undefined}
      >
        <Suspense fallback={<PageLoading />}>
          <Outlet context={{ isLoggedIn, user: authUser, authReady, siteMode, isFreeMode: isFree, onLoginSuccess: handleLoginSuccess, onLogout: handleLogout, mobileMenu, setMobileMenu }} />
        </Suspense>
      </main>

      <DataDelayedBanner />

      {/* Compulsory Telegram Gate Modal: ONLY for logged-in non-admin users */}
      {showAnnouncement && (
        <PaidAccessAnnouncement siteName={siteName} onClose={dismissAnnouncement} />
      )}
      {showAccessNotice && <PaidAccessAnnouncement completedOnly onClose={() => setAccessNoticeOpen(false)} onViewPlans={() => { setAccessNoticeOpen(false); navigate('/subscription') }} onBrowseCompleted={() => { setAccessNoticeOpen(false); navigate('/cricket?status=completed') }} />}

      {telegramGateOpen && (
        <Suspense fallback={<PageLoading label="Loading verification" cards={2} />}><TelegramGateModal
          authUser={authUser}
          onVerified={handleTelegramVerified}
          onLogout={handleLogout}
          onOpenLogin={() => setLoginOpen(true)}
          isLocked={telegramGateRequired}
          lockReason={telegramLockReason}
        /></Suspense>
      )}

      {loginOpen && (
        <div
          id="site-login-dialog"
          className="site-dialog-backdrop fixed inset-0 z-[60] flex items-center justify-center p-4"
          style={{ background: 'rgba(0,0,0,0.72)' }}
          onClick={() => setLoginOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Login"
        >
          <div className="relative w-full max-w-[440px] max-h-[90dvh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <Suspense fallback={<PageLoading label="Loading sign in" cards={2} />}><LoginPage
              isModal
              siteName={siteName}
              onLoginSuccess={handleLoginSuccess}
              onClose={() => setLoginOpen(false)}
            /></Suspense>
          </div>
        </div>
      )}
    </div>
  )
}

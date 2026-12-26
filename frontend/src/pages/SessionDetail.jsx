import { isMatchEnded } from '../utils/matchTiming'
import { snapshotTime, watchLiveUpdates } from '../utils/liveRefresh'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useOutletContext, useParams, useLocation } from 'react-router-dom'
import { AlertCircle, ArrowLeft, LoaderCircle, RefreshCw, TrendingUp } from 'lucide-react'
import { getSessionTrades } from '../api'
import LoginRequiredGate from '../components/LoginRequiredGate'
import SubscriptionRequiredGate from '../components/SubscriptionRequiredGate'
import SessionPanel from '../components/SessionPanel'
import { getMatchBundle, recentDetail, rememberDetail, getSocket, subscribeMatch, unsubscribeMatch } from '../socket'
import { isLoginRequiredError } from '../utils/publicAuth'
import { hasFeatureAccess } from '../lib/subscriptionAccess'
import { buildAllSessions, formatVolStr, sessionDataFingerprint } from '../utils/sessionMetrics'

export default function SessionDetail() {
  const { matchId } = useParams()
  const navigate = useNavigate()
  const { isLoggedIn, authReady, user } = useOutletContext()
  const initialBundle = getMatchBundle(matchId)
  const cached = recentDetail('session', matchId) || null
  const seed = useLocation().state?.matchData
  const [data, setData] = useState(cached)
  const [matchMeta, setMatchMeta] = useState(initialBundle?.cricket || seed || null)
  const [crexData, setCrexData] = useState(initialBundle?.crex || null)
  const [loading, setLoading] = useState(!cached)
  const [requiresLogin, setRequiresLogin] = useState(false)
  const [requiresPro, setRequiresPro] = useState(false)
  const [lastRefresh, setLastRefresh] = useState(() => snapshotTime(cached) ? new Date(snapshotTime(cached)) : null)
  const [delayed, setDelayed] = useState(false)
  const [retryToken, setRetryToken] = useState(0)

  useEffect(() => {
    const socket = getSocket()
    let cancelled = false
    setRequiresLogin(false)
    setRequiresPro(false)

    const applySession = sessionData => {
      if (cancelled || !sessionData) return
      if (sessionData.error) { setDelayed(true); setLoading(false); return }
      rememberDetail('session', matchId, sessionData)
      if (sessionData.status) {
        setMatchMeta(previous => ({ ...previous, status: sessionData.status, inPlay: sessionData.inPlay }))
        if (isMatchEnded(sessionData)) updates.stop()
      }
      setData(previous => previous && sessionDataFingerprint(previous) === sessionDataFingerprint(sessionData) ? previous : sessionData)
      const stamp = snapshotTime(sessionData)
      setDelayed(Boolean(stamp && Date.now() - stamp > 45000))
      if (stamp) setLastRefresh(new Date(stamp))
      setLoading(false)
    }
    const handleBundle = bundle => {
      if (cancelled || !bundle) return
      if (isLoginRequiredError(bundle) || bundle?.error === 'login_required') {
        updates.stop()
        setRequiresLogin(true); setLoading(false); return
      }
      if (bundle?.code === 'SUBSCRIPTION_REQUIRED' || bundle?.status === 403 || bundle?.error === 'subscription_required') {
        updates.stop()
        setRequiresPro(true); setLoading(false); return
      }
      if (bundle.cricket) setMatchMeta(bundle.cricket)
      if (bundle.crex) setCrexData(bundle.crex)
      if (bundle.session && !bundle.session.error) updates.push(bundle.session)
      if (bundle.session && !bundle.session.error && isMatchEnded(bundle.cricket)) updates.stop()
    }
    const onGenericBundle = bundle => {
      if (String(bundle?.matchId) === String(matchId)) handleBundle(bundle)
    }

    const updates = watchLiveUpdates({
      initial: recentDetail('session', matchId),
      initialMs: 0,
      load: signal => getSessionTrades(matchId, signal),
      apply: applySession,
      onError: error => {
        setDelayed(true)
        handleBundle(error)
        setLoading(false)
      },
    })
    socket.on(`match:bundle:${matchId}`, handleBundle)
    socket.on('match:bundle', onGenericBundle)
    subscribeMatch(matchId, 'session')

    const loadingTimer = setTimeout(() => { if (!cancelled) setLoading(false) }, 10000)

    return () => {
      cancelled = true
      updates.stop()
      clearTimeout(loadingTimer)
      unsubscribeMatch(matchId)
      socket.off(`match:bundle:${matchId}`, handleBundle)
      socket.off('match:bundle', onGenericBundle)
    }
  }, [matchId, isLoggedIn, retryToken])

  const marketsList = useMemo(
    () => (Array.isArray(data?.markets) ? data.markets : Object.values(data?.markets || {})),
    [data],
  )
  const sessions = useMemo(
    () => buildAllSessions(data?.odds || [], data?.trades || [], marketsList),
    [data, marketsList],
  )
  const summary = useMemo(() => ({
    markets: sessions.length,
    bets: sessions.reduce((sum, session) => sum + session.tradeCount, 0),
    matched: sessions.reduce((sum, session) => sum + session.totalVol, 0),
  }), [sessions])
  const statusText = String(matchMeta?.status || '').toLowerCase()
  const isLive = Boolean(matchMeta?.inPlay) || /live|in.?play/.test(statusText)
  const isEnded = /ended|complete|finished|result|cancel|abandon/.test(statusText)

  useEffect(() => {
    if (!matchId || !isEnded || !data) return
    const timer = setTimeout(() => { unsubscribeMatch(matchId) }, 3000)
    return () => clearTimeout(timer)
  }, [matchId, isEnded, data])
  const matchName = data?.matchName || matchMeta?.matchName || (matchMeta?.teamNames || []).join(' v ') || 'Session Markets'
  const fallbackNames = matchName.split(/\s+v(?:s)?\.?\s+/i)
  const t1 = matchMeta?.teamNames?.[0] || fallbackNames[0]?.trim() || ''
  const t2 = matchMeta?.teamNames?.[1] || fallbackNames[1]?.trim() || ''

  if (authReady && !isLoggedIn) return <LoginRequiredGate description="Sign in and subscribe to view session markets." />
  if (authReady && user && !hasFeatureAccess(user, 'session')) return <SubscriptionRequiredGate featureLabel="Cricket session" onBack={() => navigate('/session')} />

  if (loading) return <div className="flex h-[80vh] items-center justify-center"><LoaderCircle className="h-8 w-8 animate-spin text-primary" /></div>

  if (requiresPro) return <SubscriptionRequiredGate featureLabel="Cricket session" onBack={() => navigate('/session')} />
  if (requiresLogin) return <LoginRequiredGate description="Sign in to view live session data." />

  if (!data) return (
    <div className="mx-auto flex min-h-[70vh] max-w-md items-center p-4 text-center">
      <div className="w-full rounded-xl border border-border bg-white p-8 shadow-sm">
        <AlertCircle className="mx-auto mb-3 text-amber-600" size={36} />
        <h2 className="font-bold text-text-primary">Session data abhi nahi mila</h2>
        <p className="mt-1 text-xs text-text-muted">Live data ke liye automatic retry ho raha hai.</p>
        <button type="button" onClick={() => { setLoading(!data); setRetryToken(value => value + 1) }} className="mt-4 inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-xs font-bold text-white"><RefreshCw size={14} /> Retry</button>
      </div>
    </div>
  )

  return (
    <div className="detail-page session-shell">
      <div className="session-topbar">
        <button onClick={() => (window.history.state?.idx > 0 ? navigate(-1) : navigate('/session', { replace: true }))} className="flex items-center gap-1.5 text-xs font-semibold text-text-muted hover:text-primary"><ArrowLeft size={14} /> Back to Sessions</button>
        <div className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${isLive ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-blue-200 bg-blue-50 text-blue-700'}`}>
          {isEnded ? 'COMPLETED' : delayed ? 'DELAYED · RETRYING' : isLive ? '● LIVE' : 'UPDATED'}{lastRefresh && ` · ${lastRefresh.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`}
        </div>
      </div>

      <header className="session-card">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-amber-700"><TrendingUp size={11} /> Session Analysis</div>
            <h1 className="truncate text-base font-bold leading-tight text-text-primary sm:text-lg">{matchName}</h1>
          </div>
        </div>
        <div className="session-kpi-bar mt-2">
          {[['Markets', summary.markets], ['Bets', summary.bets], ['Matched', summary.matched ? `€${formatVolStr(summary.matched)}` : '—']].map(([label, value]) => (
            <div key={label} className="session-kpi-cell">
              <div className="text-[9px] font-bold uppercase tracking-wide text-text-muted">{label}</div>
              <div className="text-sm font-bold tabular-nums text-text-primary">{value}</div>
            </div>
          ))}
        </div>
      </header>

      <SessionPanel
        odds={data?.odds || []}
        trades={data?.trades || []}
        markets={marketsList}
        t1={t1}
        t2={t2}
        crexData={crexData}
        completed={isEnded}
        onRetry={() => { setLoading(!data); setRetryToken(value => value + 1) }}
      />
    </div>
  )
}

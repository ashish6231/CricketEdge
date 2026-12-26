import { snapshotTime, watchLiveUpdates } from '../utils/liveRefresh'
import { getPreMatchPeriod } from '../utils/preMatchPeriod'
import { capturePreMatchExposure } from '../../../server/utils/preMatchExposure.mjs'
import { matchFlowPhase, readPreMatchFlow } from '../../../server/utils/preMatchFlow.mjs'
import { bookmakerPreference, canViewMarketSignals } from '../../../server/shared/cricketResearch.mjs'
import { getLiveProviderTotals, getFrozenPreMatchProviderTotals, canCapturePreMatchProviderTotals } from '../utils/selectionVolume'
import { TossSnapshotDetails } from './TossDetail'
import MarketResearch, { useMarketHistory } from '../components/MarketResearch'
import MarketWorkbench from '../components/MarketWorkbench'
import { PreMatchFlowPanel, PreMatchTime } from '../components/TossFlowPanel'

import { useEffect, useState, useMemo, useRef, useCallback } from 'react'
import { useParams, useNavigate, useOutletContext, useLocation } from 'react-router-dom'
import { ArrowDown, ArrowLeft, ArrowUp, BookOpen, Clock, Coins, Radio, TrendingUp, Trophy } from 'lucide-react'
import { CrexScorecardBanner, CrexLiveTab } from '../components/CrexLiveSection'
import { isLoginRequiredError } from '../utils/publicAuth'
import PageLoading from '../components/PageLoading'
import LoginRequiredGate from '../components/LoginRequiredGate'
import SubscriptionRequiredGate from '../components/SubscriptionRequiredGate'
import { requiresPaidMatchAccess, isSubscriptionRequiredError } from '../utils/matchAccess'
import { cricketPredictionView, getMatchRuleDirection, hasMatchInPlayState, isLaPazChallenger, lockMatchStartPrediction, predictMatchStart, PREDICTOR_VERSION } from '../utils/matchStartPredictor'
import { splitMatchOutcomes, finiteNumber } from '../utils/bookiePl'
import { sessionDataFingerprint, sessionMarketRows, mergeOddsAndTrades } from '../utils/sessionMetrics'
import SessionPanel from '../components/SessionPanel'
import { getSocket, subscribeMatch, unsubscribeMatch, getMatchBundle, setMatchBundle } from '../socket'
import { getCricketMatchBundle, getSessionTrades, getTennisSnapshot } from '../api'
import { isCompleteMatchBundle, hasMatchReadings } from '../utils/matchBundle'
import { getMatchStartTimestamp, isMatchEnded, isMatchLiveByStart } from '../utils/matchTiming'

/** Match scheduled start — not live clock / serverTime */
const formatMatchSchedule = (ts) => {
  if (ts == null || ts === '') return null
  let d
  if (typeof ts === 'number' || (/^\d+$/.test(String(ts)))) {
    const n = Number(ts)
    // seconds vs milliseconds
    d = new Date(n < 1e12 ? n * 1000 : n)
  } else {
    d = new Date(ts)
  }
  if (Number.isNaN(d.getTime())) return null
  const date = d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
  const time = d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })
  return { date, time, label: `${date} • ${time}` }
}


export default function MatchDetail({ sport, matchCard }) {
  const { matchId } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const { isLoggedIn, isFreeMode, authReady, user } = useOutletContext() || {}
  const canResearch = authReady && isLoggedIn && canViewMarketSignals(user?.role)

  // Try to get prefetched bundle from socket cache (server pushes all active bundles on connect)
  const prefetched = getMatchBundle(matchId)
  const [archive, setArchive] = useState(null)
  const seedData = matchCard || location.state?.matchData || archive
  const seedCrex = prefetched?.crex || seedData?.crex || null

  // List rows supply a summary only. Never feed them into the prediction
  // or period calculations as if they contained a full order book.
  const [detail, setSnapshot] = useState(() =>
    !prefetched?._seeded && hasMatchReadings(prefetched?.cricket) ? prefetched.cricket : null)
  const snapshot = useMemo(() => {
    if (detail) return detail
    if (!seedData?.matchName) return null
    const parts = seedData.matchName.split(' v ')
    return {
      ...seedData,
      teamNames: seedData.teamNames || [seedData.matchLoad?.team1?.name || parts[0], seedData.matchLoad?.team2?.name || parts[1]],
      _seeded: true,
    }
  }, [detail, seedData])
  const [loading, setLoading] = useState(false)
  const [fetchError, setFetchError] = useState(null)
  const [requiresLogin, setRequiresLogin] = useState(() => authReady && !isLoggedIn)
  const [requiresPro, setRequiresPro] = useState(false)
  const requiredFeature = sport === 'tennis' ? 'tennis' : 'cricket'
  const subscriptionBlocked = requiresPaidMatchAccess({ authReady, isLoggedIn, isFreeMode, user, match: snapshot || seedData, feature: requiredFeature })
  const [delayed, setDelayed] = useState(false)
  const [crexData, setCrexData] = useState(seedCrex)
  const [liveOdds, setLiveOdds] = useState(null)
  const crexDataRef = useRef(seedCrex)
  const tabRefs = useRef(new Map())
  const [activeTab, setActiveTab] = useState(() => sessionStorage.getItem(`tab_${matchId}`) || 'simple')
  const [visitedTabs, setVisitedTabs] = useState(() => new Set([sessionStorage.getItem(`tab_${matchId}`) || 'simple']))
  useEffect(() => {
    const saved = sessionStorage.getItem(`tab_${matchId}`) || 'simple'
    setActiveTab(saved)
    setVisitedTabs(new Set([saved]))
  }, [matchId])
  const handleTabChange = useCallback((key) => {
    sessionStorage.setItem(`tab_${matchId}`, key)
    setVisitedTabs(prev => (prev.has(key) ? prev : new Set(prev).add(key)))
    setActiveTab(key)
    requestAnimationFrame(() => {
      tabRefs.current.get(key)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    })
  }, [matchId])
  const [tossSnapshot, setTossSnapshot] = useState(prefetched?.toss || null)
  const [frozenPreMatchProviderTotals, setFrozenPreMatchProviderTotals] = useState(() => {
    try {
      const saved = sessionStorage.getItem(`pre_match_provider_totals_v3_${matchId}`)
      return saved ? JSON.parse(saved) : null
    } catch {
      return null
    }
  })
  const [frozenPreMatchFields, setFrozenPreMatchFields] = useState(() => {
    try {
      const saved = sessionStorage.getItem(`pre_match_fields_v2_${matchId}`)
      return saved ? JSON.parse(saved) : null
    } catch {
      return null
    }
  })
  const [completePreMatchCapture, setCompletePreMatchCapture] = useState(null)
  const initialSession = prefetched?.session && !prefetched.session.error ? prefetched.session : null
  const [sessionTrades, setSessionTrades] = useState(() => initialSession?.trades || [])
  const [sessionOdds, setSessionOdds] = useState(() => initialSession?.odds || [])
  const [sessionMarkets, setSessionMarkets] = useState(() => sessionMarketRows(initialSession))
  const [sessionMessage, setSessionMessage] = useState('')
  const sessionId = useRef(matchId)
  const [sessionLoading, setSessionLoading] = useState(false)
  const lastSessionFpRef = useRef(initialSession ? sessionDataFingerprint(initialSession) : '')
  const sessionFetchAttemptedRef = useRef(false)
  const [timingNow, setTimingNow] = useState(() => Date.now())

  const applySessionSnapshot = useCallback((sessionData) => {
    if (!sessionData || sessionData.error) return false
    const marketsArr = sessionMarketRows(sessionData)
    if (!sessionData.trades?.length && !sessionData.odds?.length && !marketsArr.length) return false
    const fp = sessionDataFingerprint(sessionData)
    if (fp === lastSessionFpRef.current) return true
    lastSessionFpRef.current = fp
    setSessionTrades(sessionData.trades || [])
    setSessionOdds(sessionData.odds || [])
    setSessionMarkets(marketsArr)
    return true
  }, [])

  useEffect(() => {
    if (subscriptionBlocked) return
    let cancelled = false
    setDelayed(false)
    // A cached snapshot is only the initial view; always refresh this route.
    setTossSnapshot(getMatchBundle(matchId)?.toss || null)

    const applySessionData = (sessionData) => {
      applySessionSnapshot(sessionData)
    }

    const handleBundle = (incoming) => {
      if (cancelled || !incoming || (incoming.matchId != null && String(incoming.matchId) !== String(matchId))) return
      const bundle = incoming.matchId && hasMatchReadings(incoming.cricket)
        ? setMatchBundle(incoming.matchId, incoming) : incoming
      if (isLoginRequiredError(bundle) || bundle?.error === 'login_required') {
        updates.stop()
        setRequiresLogin(true)
        setLoading(false)
        return
      }
      if (isSubscriptionRequiredError(bundle) && !isFreeMode) {
        updates.stop()
        setRequiresPro(true)
        setLoading(false)
        return
      }

      if (bundle.marketSummary) setArchive(bundle.marketSummary)
      const data = bundle?.cricket
      if (isLoginRequiredError(data)) {
        updates.stop()
        setRequiresLogin(true)
      } else if (hasMatchReadings(data)) {
        setRequiresPro(false)
        setRequiresLogin(false)
        setSnapshot(data)
        setFetchError(null)
        const stamp = snapshotTime(data)
        const ended = isMatchEnded(data) || isMatchEnded(bundle.crex)
        setDelayed(Boolean(stamp && Date.now() - stamp > 45000))
        if (stamp) window.dispatchEvent(new CustomEvent('data-refreshed', { detail: { time: new Date(stamp) } }))
        // The bundle already includes current back/lay trades. A previous
        // socket quote must not override them after socket delivery stops.
        setLiveOdds(null)
        clearTimeout(loadingTimeout)
        if (ended && !data.refreshPending) updates.stop()
      } else if ('cricket' in bundle || bundle.error || bundle.detail) {
        setFetchError(data?.error || bundle.detail || bundle.error || 'Waiting for market data. Retrying automatically.')
        setDelayed(true)
      }

      if (bundle?.toss && !bundle.toss.error) {
        setTossSnapshot(old => snapshotTime(old) > snapshotTime(bundle.toss) ? old : bundle.toss)
      }

      if (bundle?.session) applySessionData(bundle.session)

      if (bundle?.crex) {
        handleCrex(bundle.crex)
      } else if (data?.crex) {
        handleCrex(data.crex)
      }
      if (data) setLoading(false)
    }

    const handleCrex = (crex) => {
      if (cancelled || !crex) return
      const prev = crexDataRef.current
      // Never replace a live full scorecard with a stale/partial one,
      // but preserve/merge fresh runningBall, odds, statusText, or ballFeeds updates.
      const newHasScorecard = Boolean(crex?.scorecard?.team1 || crex?.scorecard?.team2)
      const prevHasScorecard = Boolean(prev?.scorecard?.team1 || prev?.scorecard?.team2)
      const merged = prevHasScorecard && !newHasScorecard
        ? {
            ...prev,
            status: crex.status || prev.status,
            statusText: crex.statusText || prev.statusText,
            runningBall: crex.runningBall || prev.runningBall,
            odds: crex.odds ? { ...prev.odds, ...crex.odds } : prev.odds,
            ballFeeds: Array.isArray(crex.ballFeeds) && crex.ballFeeds.length > 0 ? crex.ballFeeds : prev.ballFeeds,
            scorecard: {
              ...prev.scorecard,
              runningBall: crex.runningBall || crex.scorecard?.runningBall || prev.scorecard?.runningBall,
            },
          }
        : crex
      crexDataRef.current = merged
      setCrexData(merged)
    }

    // WebSocket Room Subscription
    const socket = getSocket()

    const updates = watchLiveUpdates({
      initial: getMatchBundle(matchId),
      timeOf: bundle => hasMatchReadings(bundle?.cricket) ? snapshotTime(bundle.cricket) : null,
      initialMs: 0,
      load: async signal => sport === 'tennis'
        ? { matchId, sport, cricket: await getTennisSnapshot(matchId, signal) }
        : getCricketMatchBundle(matchId, signal),
      apply: handleBundle,
      onOlder: bundle => {
        // A lagging match tick may still contain a newer toss or session.
        const prior = getMatchBundle(matchId)
        if (!prior || !bundle) return
        const patch = {}
        for (const key of ['session', 'toss', 'crex']) {
          const value = bundle[key]
          if (value && !value.error && (!prior[key] || snapshotTime(value) > snapshotTime(prior[key]))) patch[key] = value
        }
        if (Object.keys(patch).length) {
          setMatchBundle(matchId, { ...prior, ...patch })
          handleBundle(patch)
        }
      },
      onError: handleBundle,
    })
    const onSpecificBundle = (bundle) => {
      if (String(bundle?.matchId) === String(matchId) && (bundle.error || isCompleteMatchBundle(bundle))) {
        if (hasMatchReadings(bundle.cricket)) updates.push(bundle)
        else handleBundle(bundle)
      }
    }
    const onSpecificCrex = (crex) => {
      handleCrex(crex)
    }

    socket.on(`match:bundle:${matchId}`, onSpecificBundle)
    socket.on('match:bundle', onSpecificBundle)
    socket.on(`match:crex:${matchId}`, onSpecificCrex)


    // Safety timeout — agar 8s mein data nahi aaya toh loading hatao
    const loadingTimeout = setTimeout(() => {
      if (!cancelled) {
        setLoading(false)
        setFetchError(previous => previous || 'Waiting for match data. Retrying automatically.')
      }
    }, 8000)
    subscribeMatch(matchId, sport)

    return () => {
      cancelled = true
      clearTimeout(loadingTimeout)
      updates.stop()
      unsubscribeMatch(matchId)
      socket.off(`match:bundle:${matchId}`, onSpecificBundle)
      socket.off('match:bundle', onSpecificBundle)
      socket.off(`match:crex:${matchId}`, onSpecificCrex)
    }
  }, [matchId, sport, isLoggedIn, isFreeMode, subscriptionBlocked, applySessionSnapshot])

  const matchState = useMemo(() => sport === 'cricket' && snapshot
    ? { ...snapshot, sport, matchId, crex: crexData || snapshot.crex }
    : snapshot, [sport, matchId, snapshot, crexData])
  const matchEnded = isMatchEnded(matchState)

  useEffect(() => {
    if (!matchId || !matchEnded || !snapshot || snapshot._seeded || snapshot.refreshPending) return
    const timer = setTimeout(() => { unsubscribeMatch(matchId) }, 3000)
    return () => clearTimeout(timer)
  }, [matchId, matchEnded, snapshot])

  useEffect(() => {
    setLiveOdds(null)
    if (sport !== 'cricket' || !matchId || !authReady || !isLoggedIn || requiresLogin || requiresPro || subscriptionBlocked || matchEnded) return
    const socket = getSocket()
    const onOddsUpdate = data => {
      if (String(data?.matchId) === String(matchId) && data?.odds) setLiveOdds(data)
    }
    socket.on('match:odds', onOddsUpdate)
    socket.on(`match:odds:${matchId}`, onOddsUpdate)
    return () => {
      socket.off('match:odds', onOddsUpdate)
      socket.off(`match:odds:${matchId}`, onOddsUpdate)
    }
  }, [matchId, sport, authReady, isLoggedIn, requiresLogin, requiresPro, subscriptionBlocked, matchEnded])

  const effectiveInPlay = isMatchLiveByStart(matchState, timingNow)
  const predictionInPlay = hasMatchInPlayState({ ...snapshot, crex: crexData || snapshot?.crex }, { allowEnded: true })
  const laPazCompetition = sport === 'tennis'
    ? [snapshot?.competitionName, snapshot?.seriesName, seedData?.competitionName].find(isLaPazChallenger)
    : undefined

  const { matchStartTime, preMatchFields, periodSnapshot } = useMemo(() => {
    const cachedStart = location.state?.startTime ?? location.state?.matchData?.startTime ??
      (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(`match_start_${matchId}`) : null)
    const startTime = snapshot?.startTime ?? snapshot?.openDate ?? snapshot?.marketStartTime ?? cachedStart
    const periodSnapshot = snapshot
      ? capturePreMatchExposure({ ...snapshot, startTime }, completePreMatchCapture, { now: Date.now() })
      : null
    const periodFields = periodSnapshot ? getPreMatchPeriod(periodSnapshot, {
      startTime,
      captured: frozenPreMatchFields,
      capturedTotals: frozenPreMatchProviderTotals,
    }) : null
    return { matchStartTime: startTime, preMatchFields: periodFields, periodSnapshot }
  }, [snapshot, completePreMatchCapture, frozenPreMatchFields, frozenPreMatchProviderTotals,
    location.state?.startTime, location.state?.matchData?.startTime, matchId])

  const flowInput = sport === 'cricket' && canResearch && snapshot && !snapshot._seeded
    ? { ...matchState, startTime: matchStartTime } : null
  const flowNow = Date.now()
  const flowClosed = flowInput && matchFlowPhase(flowInput, flowNow) === 'closed'
  const research = useMarketHistory({
    sport, matchId, startTime: matchStartTime, ended: matchEnded, closed: flowClosed,
    enabled: canResearch && Boolean(snapshot && !snapshot._seeded && !requiresLogin && !requiresPro && !subscriptionBlocked),
  })
  const cricketView = useMemo(() => sport === 'cricket' ? cricketPredictionView(matchState) : null, [sport, matchState])
  const currentPrediction = useMemo(() => {
    if (cricketView) return cricketView.prediction
    if ((!predictionInPlay && !laPazCompetition) || !periodSnapshot || periodSnapshot._seeded) return null
    const totals = preMatchFields?.providerTotals
    const providerTotals = totals?.some(value => value != null) ? { team1: totals[0], team2: totals[1] } : null
    return predictMatchStart({
      ...periodSnapshot,
      ...(laPazCompetition && { competitionName: laPazCompetition }),
      ...(providerTotals && {
        preMatchProviderTotals: providerTotals,
        deepMetrics: { ...periodSnapshot.deepMetrics, preMatchTotals: providerTotals },
      }),
      sport,
      liveOdds,
      preMatchPeriod: preMatchFields,
      inPlay: predictionInPlay,
    })
  }, [periodSnapshot, preMatchFields, sport, liveOdds, predictionInPlay, laPazCompetition, cricketView])

  const predictionKey = `match_start_${PREDICTOR_VERSION}_${matchId}`
  const matchPrediction = useMemo(() => {
    if (cricketView || !currentPrediction) return currentPrediction
    let saved = null
    try { saved = JSON.parse(sessionStorage.getItem(predictionKey) || 'null') } catch { }
    return lockMatchStartPrediction(currentPrediction, saved, { inPlay: predictionInPlay })
  }, [currentPrediction, predictionKey, predictionInPlay, cricketView])

  useEffect(() => {
    if (cricketView || !snapshot || snapshot._seeded || !matchId) return
    try {
      if (matchPrediction) sessionStorage.setItem(predictionKey, JSON.stringify(matchPrediction))
      else sessionStorage.removeItem(predictionKey)
    } catch { }
  }, [snapshot, matchId, predictionKey, matchPrediction, cricketView])

  useEffect(() => {
    const start = getMatchStartTimestamp({
      startTime: snapshot?.startTime,
      openDate: snapshot?.openDate,
      marketStartTime: snapshot?.marketStartTime,
    })
    if (start == null) return
    const delay = start - Date.now()
    if (delay <= 0) return
    const timer = setTimeout(() => setTimingNow(Date.now()), Math.min(delay + 25, 2_147_483_647))
    return () => clearTimeout(timer)
  }, [snapshot?.startTime, snapshot?.openDate, snapshot?.marketStartTime, timingNow])

  useEffect(() => {
    if (!snapshot || !matchId) return
    const storageKey = `pre_match_provider_totals_v3_${matchId}`
    let stored = null
    try {
      const raw = sessionStorage.getItem(storageKey)
      stored = raw ? JSON.parse(raw) : null
    } catch { }

    if (canCapturePreMatchProviderTotals(snapshot)) {
      const current = getFrozenPreMatchProviderTotals(snapshot,
        getFrozenPreMatchProviderTotals({ preMatchProviderTotals: getLiveProviderTotals(snapshot) }, stored))
      if (!current) {
        setFrozenPreMatchProviderTotals(getFrozenPreMatchProviderTotals(snapshot, stored))
        return
      }
      setFrozenPreMatchProviderTotals(current)
      try {
        sessionStorage.setItem(storageKey, JSON.stringify(current))
      } catch { }
      return
    }

    // Once scheduled start/live status is reached, only a previously captured
    // value or the provider's explicit frozen pre-match fields may be shown.
    setFrozenPreMatchProviderTotals(getFrozenPreMatchProviderTotals(snapshot, stored))
  }, [snapshot, matchId])

  useEffect(() => {
    if (!snapshot || !matchId) return
    const storageKey = `pre_match_fields_v2_${matchId}`
    let stored = null
    try {
      const raw = sessionStorage.getItem(storageKey)
      stored = raw ? JSON.parse(raw) : null
    } catch { }

    if (snapshot._seeded || !canCapturePreMatchProviderTotals(snapshot)) {
      setFrozenPreMatchFields(stored)
      return
    }

    const current = {
      startTime: snapshot.startTime ?? snapshot.openDate ?? snapshot.marketStartTime,
      teamNames: snapshot.teamNames,
      pnl: { ...(snapshot.preMatchPnl || {}) },
      bets: { ...(snapshot.preMatchTotalBets || {}) },
      volume: {
        ...snapshot.preMatchVolume,
      },
    }
    const hasValues = [current.pnl, current.bets, ...Object.values(current.volume)]
      .some(group => Object.values(group || {}).some(value => finiteNumber(value) != null && Number(value) !== 0))
    if (!hasValues) return
    setFrozenPreMatchFields(current)
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(current))
    } catch { }
  }, [snapshot, matchId])

  useEffect(() => {
    if (!snapshot || !matchId) return
    const key = `pre_match_complete_capture_v2_${matchId}`
    let stored = null
    try { stored = JSON.parse(sessionStorage.getItem(key) || 'null') } catch { }
    const resolved = capturePreMatchExposure(snapshot, stored, { now: Date.now() })
    const locked = resolved?.preMatchCapture?.state === 'locked' ? resolved.preMatchCapture : null
    setCompletePreMatchCapture(locked)
    if (locked) try { sessionStorage.setItem(key, JSON.stringify(locked)) } catch { }
  }, [snapshot, matchId])

  const hasTossData = useMemo(() => {
    if (sport !== 'cricket' || !tossSnapshot || tossSnapshot.error) return false
    const m1 = tossSnapshot.advancedMetricsV2?.team1 || tossSnapshot.supportMetrics?.team1 || null
    const m2 = tossSnapshot.advancedMetricsV2?.team2 || tossSnapshot.supportMetrics?.team2 || null
    const mTotal = ((m1?.totalBet || 0) + (m2?.totalBet || 0)) || ((m1?.back || 0) + (m2?.back || 0)) || ((m1?.lay || 0) + (m2?.lay || 0))
    const hasTrades = Array.isArray(tossSnapshot.trades) && tossSnapshot.trades.length > 0
    const hasOdds = Array.isArray(tossSnapshot.odds) && tossSnapshot.odds.length > 0
    const hasPnl = Boolean(tossSnapshot.preMatchPnl && (tossSnapshot.preMatchPnl.team1 !== undefined || tossSnapshot.preMatchPnl.team2 !== undefined))
    const hasSynthetic = Boolean(tossSnapshot.syntheticSupport && (tossSnapshot.syntheticSupport.teamA || tossSnapshot.syntheticSupport.strongerTeam))
    const hasSimplePl = Boolean(tossSnapshot.deepMetrics?.simplePL && (tossSnapshot.deepMetrics.simplePL.team1_win !== undefined || tossSnapshot.deepMetrics.simplePL.team2_win !== undefined))
    const hasTeamPl = Boolean(tossSnapshot.teams && Object.values(tossSnapshot.teams).some(t => t?.pnlIfWins !== undefined || (Array.isArray(t?.trades) && t.trades.length > 0)))

    return Boolean(tossSnapshot.teamNames?.length === 2 || mTotal > 0 || hasTrades || hasOdds || hasPnl || hasSynthetic || hasSimplePl || hasTeamPl)
  }, [sport, tossSnapshot])


  useEffect(() => {
    if (authReady && !isLoggedIn && !matchEnded) setRequiresLogin(true)
  }, [authReady, isLoggedIn, matchEnded])

  const activeSessions = useMemo(() => mergeOddsAndTrades(sessionOdds, sessionTrades, sessionMarkets)
    .map(item => item.marketName), [sessionOdds, sessionMarkets, sessionTrades])

  const fetchSessionFallback = useCallback(async () => {
    if (sport !== 'cricket' || !matchId || subscriptionBlocked || requiresLogin || requiresPro) return
    setSessionLoading(true)
    setSessionMessage('')
    try {
      const data = await getSessionTrades(matchId)
      if (sessionId.current === matchId) applySessionSnapshot(data)
    } catch (error) {
      if (sessionId.current === matchId && error.status !== 404) setSessionMessage(error.detail || 'Session feed unavailable.')
    } finally {
      if (sessionId.current === matchId) setSessionLoading(false)
    }
  }, [sport, matchId, subscriptionBlocked, requiresLogin, requiresPro, applySessionSnapshot])

  useEffect(() => {
    sessionFetchAttemptedRef.current = false
    if (sessionId.current === matchId) return
    sessionId.current = matchId
    lastSessionFpRef.current = ''
    setSessionTrades([])
    setSessionOdds([])
    setSessionMarkets([])
    setSessionMessage('')
    setSessionLoading(false)
    applySessionSnapshot(getMatchBundle(matchId)?.session)
  }, [matchId, applySessionSnapshot])

  useEffect(() => {
    if (!authReady || requiresLogin || requiresPro || subscriptionBlocked || sport !== 'cricket' ||
        !['simple','session'].includes(activeTab) || activeSessions.length || sessionFetchAttemptedRef.current) return
    sessionFetchAttemptedRef.current = true
    fetchSessionFallback()
  }, [authReady, requiresLogin, requiresPro, subscriptionBlocked, sport, activeTab, activeSessions.length, fetchSessionFallback])

  useEffect(() => {
    if (!loading && activeTab === 'toss' && !hasTossData) {
      setActiveTab('simple')
    }
    if (sport !== 'cricket' && activeTab !== 'simple') {
      setActiveTab('simple')
    }
  }, [loading, activeTab, hasTossData, sport])

  // On slow networks: if token exists, show skeleton instead of blank null
  // authReady false only blocks when no token at all (truly logged out)
  if (!authReady && !localStorage.getItem('auth_token')) return <PageLoading label="Loading match" />

  if ((requiresPro || subscriptionBlocked) && !isFreeMode) {
    return <SubscriptionRequiredGate featureLabel={sport === 'tennis' ? 'Tennis' : 'Cricket'} onBack={() => navigate(sport === 'tennis' ? '/tennis' : '/cricket')} />
  }

  if (requiresLogin) {
    return <LoginRequiredGate />
  }

  if (fetchError && !snapshot) {
    return (
      <div className="flex h-[80vh] items-center justify-center p-4">
        <div className="rounded-2xl p-8 max-w-md w-full text-center" style={{ background: '#111', border: '1px solid #2c2c2e' }}>
          <div className="text-4xl mb-3">⚠️</div>
          <h2 className="text-lg font-bold text-white mb-2">Connecting to the market</h2>
          <p className="text-text-muted text-sm mb-4">{fetchError}</p>
          <button className="mr-3 text-sm text-white" onClick={() => navigate(sport === 'tennis' ? '/tennis' : '/', { replace: true })}>Back to matches</button>
          <button
            onClick={() => window.dispatchEvent(new Event('market-refresh'))}
            className="px-5 py-2 rounded-xl text-white text-sm font-semibold"
            style={{ background: 'linear-gradient(135deg,#1d4ed8,#2563eb)' }}
          >
            Dubara try karo
          </button>
        </div>
      </div>
    )
  }

  if (!snapshot) return (
    <div className="p-3 sm:p-4 space-y-3 animate-pulse">
      {/* Header skeleton */}
      <div className="h-10 rounded-xl bg-[#0f1422] border border-[#1b2234]" />
      {/* Score banner skeleton */}
      <div className="h-16 rounded-xl bg-[#0f1422] border border-[#1b2234]" />
      {/* Main card skeleton */}
      <div className="rounded-xl bg-[#0c101d] border border-[#1e2538] p-4 space-y-3">
        <div className="h-4 w-1/3 rounded bg-[#1b2234]" />
        <div className="h-8 rounded bg-[#1b2234]" />
        <div className="grid grid-cols-2 gap-2">
          <div className="h-16 rounded-lg bg-[#1b2234]" />
          <div className="h-16 rounded-lg bg-[#1b2234]" />
        </div>
        <div className="h-4 rounded bg-[#1b2234]" />
        <div className="grid grid-cols-2 gap-2">
          <div className="h-16 rounded-lg bg-[#1b2234]" />
          <div className="h-16 rounded-lg bg-[#1b2234]" />
        </div>
      </div>
      {/* Stats skeleton */}
      <div className="rounded-xl bg-[#0c101d] border border-[#1e2538] p-4 space-y-2">
        <div className="h-4 w-1/4 rounded bg-[#1b2234]" />
        <div className="grid grid-cols-2 gap-2">
          <div className="h-12 rounded-lg bg-[#1b2234]" />
          <div className="h-12 rounded-lg bg-[#1b2234]" />
        </div>
      </div>
      <div className="rounded-xl bg-[#0c101d] border border-[#1e2538] p-4 space-y-2">
        <div className="h-4 w-1/4 rounded bg-[#1b2234]" />
        <div className="grid grid-cols-2 gap-2">
          <div className="h-12 rounded-lg bg-[#1b2234]" />
          <div className="h-12 rounded-lg bg-[#1b2234]" />
        </div>
      </div>
    </div>
  )

  const matchSchedule = formatMatchSchedule(matchStartTime)
  const { t1, t2 } = splitMatchOutcomes(snapshot.teamNames)
  // Resolve once so the header and full panel use the same pre-match cutoff.
  const flow = flowClosed && !research.history
    ? { phase: 'closed', message: research.error ? 'Pre-match history unavailable' : 'Loading pre-match history…' }
    : flowInput && readPreMatchFlow(flowInput, flowNow, research.history)
  const showMomentum = flow && !['unsupported', 'void'].includes(flow.phase)
  const bookmaker = sport === 'tennis' && canResearch && !snapshot._seeded
    ? bookmakerPreference(snapshot.marketSignals) : null
  const secondaryWinner = showMomentum ? flow.signals?.pick?.winner : bookmaker
  const momentumStatus = flow?.signals?.overall?.total ? 'No clear leader'
    : flow?.phase === 'closed' ? flow.message || 'No pre-match data' : 'Waiting for pre-match data'
  const marketSignals = (sport === 'tennis' || (sport === 'cricket' && canResearch && !snapshot._seeded)) && (
    <MarketResearch key={sport + ':' + matchId + ':' + canResearch} sport={sport} research={research}
      startTime={matchStartTime} predictedWinner={matchPrediction?.winnerName}
      snapshot={snapshot} crex={matchState.crex} ended={matchEnded} canResearch={canResearch} />
  )
  const isMatchCancelled = /^(cancelled|canceled|abandoned)$/i.test(String(snapshot.status || '').trim())
  const matchRuleDirection = isMatchCancelled || cricketView
    ? null : getMatchRuleDirection({ ...snapshot, sport, competitionName: laPazCompetition || snapshot.competitionName })
  const predictionDirection = cricketView ? null : matchPrediction?.ruleDirection || matchRuleDirection
  const RuleArrow = predictionDirection === 'profit' ? ArrowUp : ArrowDown
  const PredictionIcon = matchPrediction ? Trophy : Clock

  const availableTabs = [
    { key: 'simple', label: 'Market', icon: <BookOpen size={13} /> },
    sport === 'cricket' && crexData ? {
      key: 'crex',
      label: 'Live',
      icon: <Radio size={13} />,
    } : null,
    sport === 'cricket' ? {
      key: 'session',
      label: 'Session',
      icon: <TrendingUp size={13} />,
    } : null,
    sport === 'cricket' && hasTossData ? {
      key: 'toss',
      label: 'Toss',
      icon: <Coins size={13} />,
    } : null,
  ].filter(Boolean)
  const resolvedTab = availableTabs.some(tab => tab.key === activeTab) ? activeTab : 'simple'

  return (
    <div className="detail-page match-workbench w-full">

      {/* Header with Tabs */}
      <div className="match-detail-toolbar sticky top-0 z-30">
        <button
          type="button"
          onClick={() => window.history.state?.idx > 0 ? navigate(-1) : navigate(sport === 'tennis' ? '/tennis' : '/', { replace: true })}
          className="match-detail-back"
        >
          <ArrowLeft size={14} /> <span>Back</span>
        </button>

        <div className="match-detail-tabs" role="tablist" aria-label="Match views">
          {availableTabs.map(({ key, label, icon }) => {
            const isActive = resolvedTab === key
            return (
              <button
                key={key}
                ref={el => { if (el) tabRefs.current.set(key, el); else tabRefs.current.delete(key) }}
                id={`match-tab-${key}`}
                type="button"
                role="tab"
                aria-label={label}
                aria-selected={isActive}
                onClick={() => handleTabChange(key)}
                className={`match-detail-tab${isActive ? ' is-active' : ''}`}
              >
                {icon}
                <span>{label}</span>
              </button>
            )
          })}
        </div>
      </div>

      {resolvedTab !== 'toss' && <header className="match-page-heading">
        <div><span className="match-eyebrow">{snapshot.competitionName || 'Match market'}</span><h1>{t1} <span>vs</span> {t2}</h1></div>
        <div className="match-schedule">
          {effectiveInPlay && (delayed
            ? <span role="status" className="text-amber-600">Data delayed · Retrying</span>
            : <span className="match-live-tag"><span />Live</span>)}
          {matchSchedule && <span>{matchSchedule.date} · {matchSchedule.time}</span>}
        </div>
      </header>}

      {/* ── Live Scorecard Hero Banner — cricket only ── */}
      {sport === 'cricket' && resolvedTab !== 'toss' && <CrexScorecardBanner crexData={matchState.crex} t1={t1} t2={t2} matchInPlay={effectiveInPlay} matchEnded={matchEnded} />}

      <div role="tabpanel" aria-labelledby={`match-tab-${resolvedTab}`} tabIndex={0} className="focus:outline-none">
        {(visitedTabs.has('toss') || resolvedTab === 'toss') && sport === 'cricket' && (
          <div hidden={resolvedTab !== 'toss'} className={resolvedTab === 'toss' ? 'space-y-4' : 'hidden'}>
            {tossSnapshot ? (
              <TossSnapshotDetails matchId={matchId} role={authReady && isLoggedIn ? user?.role : undefined} snap={tossSnapshot} isEmbedded matchInfo={{
                competitionName: snapshot?.competitionName,
                seriesName: snapshot?.seriesName,
                startTime: snapshot?.startTime,
                tossText: snapshot?.tossText,
                crex: crexData || snapshot?.crex,
              }} />
            ) : (
              <div className="rounded-xl p-6 max-w-md mx-auto text-center border border-[#1e2538] my-6 bg-[#0c101d] shadow-xl">
                <div className="text-3xl mb-2">🪙</div>
                <h3 className="text-sm font-bold text-white mb-1">Toss Market Synchronizing</h3>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Toss orderbook and live bookie load for <b>{t1} vs {t2}</b> will appear here as soon as the toss market is opened on the exchange.
                </p>
              </div>
            )}
          </div>
        )}

        {(visitedTabs.has('session') || resolvedTab === 'session') && sport === 'cricket' && (
          <div hidden={resolvedTab !== 'session'} className={resolvedTab === 'session' ? undefined : 'hidden'}>
            <SessionPanel
              odds={sessionOdds}
              trades={sessionTrades}
              markets={sessionMarkets}
              t1={t1}
              t2={t2}
              crexData={crexData}
              completed={matchEnded}
              loading={sessionLoading}
              onRetry={fetchSessionFallback}
            />
          </div>
        )}

        {(visitedTabs.has('crex') || resolvedTab === 'crex') && sport === 'cricket' && crexData && (
          <div hidden={resolvedTab !== 'crex'} className={resolvedTab === 'crex' ? undefined : 'hidden'}>
            <CrexLiveTab matchEnded={matchEnded} crexData={crexData} t1={t1} t2={t2} />
          </div>
        )}

        {(visitedTabs.has('simple') || resolvedTab === 'simple') && (
          <div hidden={resolvedTab !== 'simple'} className={resolvedTab === 'simple' ? undefined : 'hidden'}>
            {snapshot._seeded ? (
              <MarketSummary card={seedData?.matchLoad ? seedData : archive || seedData} error={fetchError} />
            ) : <>
            <section className={`match-v2-prediction${cricketView ? ' is-cricket' : ''}${matchPrediction ? '' : ' is-pending'}`}
              aria-label="Predicted winner" aria-live="polite">
              {!cricketView && !bookmaker && <PredictionIcon size={18} aria-hidden="true" />}
              <div className="match-v2-pick">
                <small>
                  Predicted winner
                  {predictionDirection && (
                    <RuleArrow className={`match-team-rule-arrow is-${predictionDirection}`} size={12} strokeWidth={2.5}
                      role="img" aria-label={laPazCompetition ? 'Lower in-play P/L' : predictionDirection === 'profit' ? 'Profit rule' : 'Loss rule'} />
                  )}
                </small>
                {matchPrediction ? <h2>{matchPrediction.winnerName}</h2> : (
                  <p>{cricketView ? cricketView.message : "Can't predict"}</p>
                )}
                {!cricketView && matchPrediction?.condition && <span className="match-v2-condition">{matchPrediction.condition}</span>}
              </div>
              {(showMomentum || bookmaker) && (
                <div className="match-v2-pick match-v2-secondary">
                  <small>{showMomentum ? 'Momentum · Predicted match winner' : 'Bookmaker preference'}</small>
                  {secondaryWinner ? <strong>{secondaryWinner}</strong> : <p>{momentumStatus}</p>}
                  {flow?.at && <span className="match-v2-condition"><PreMatchTime reading={flow} /></span>}
                </div>
              )}
              {cricketView?.tieHint && (
                <span className="match-v2-tie" title={cricketView.tieHint}>Tie possible</span>
              )}
            </section>
            <MarketWorkbench
              snapshot={snapshot}
              sport={sport}
              matchRuleDirection={matchRuleDirection}
              loadLabel="Match Load"
              liveOdds={liveOdds}
              startTime={matchStartTime}
              preMatchCapture={completePreMatchCapture}
              preMatchFields={preMatchFields}
              initialMetricsPeriod={laPazCompetition ? 'live' : 'pre'}
              research={<>
                {showMomentum && <PreMatchFlowPanel reading={flow} />}
                {marketSignals}
              </>}
              sessionLoading={sessionLoading}
              sessionMessage={sessionMessage}
              retrySessions={fetchSessionFallback}
              activeSessions={activeSessions}
              sessionTrades={sessionTrades}
            />
            </>}
          </div>
        )}
      </div>
    </div>
  )
}

function MarketSummary({ card, error }) {
  const load = card?.matchLoad
  const matched = Number(card?.totalMatched || load?.totalMatched)
  return (
    <section className="rounded-xl border border-slate-300 p-4 space-y-3" aria-label="Market summary">
      <div className="flex flex-wrap justify-between items-center gap-2">
        <h2 className="font-bold">Match summary</h2>
        {matched > 0 && <strong>€{matched.toLocaleString('en-US')} matched</strong>}
      </div>
      {load && <div className="grid gap-3 sm:grid-cols-2">
        {[load.team1, load.team2].map(team => team?.name && (
          <div key={team.name} className="rounded-lg border border-slate-300 p-3">
            <strong>{team.name}</strong>
            {team.money > 0 && <p>Market load · €{Number(team.money).toLocaleString('en-US')}</p>}
            {team.odds > 1 && <p>Last back odds · {Number(team.odds).toFixed(2)}</p>}
          </div>
        ))}
      </div>}
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <span role="status">{error ? 'Showing saved match details. Retrying the full market…' : 'Loading trades and P/L…'}</span>
        <button type="button" className="match-detail-back" onClick={() => window.dispatchEvent(new Event('market-refresh'))}>Retry now</button>
      </div>
    </section>
  )
}

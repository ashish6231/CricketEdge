import { memo, useEffect, useState } from 'react'
import { useParams, useNavigate, useOutletContext, useLocation } from 'react-router-dom'
import { ArrowDown, ArrowLeft, ArrowUp, Clock, LoaderCircle, Trophy } from 'lucide-react'
import { isLoginRequiredError } from '../utils/publicAuth'
import LoginRequiredGate from '../components/LoginRequiredGate'
import SubscriptionRequiredGate from '../components/SubscriptionRequiredGate'
import { isSubscriptionRequiredError, requiresPaidMatchAccess } from '../utils/matchAccess'
import { getSocket, subscribeMatch, unsubscribeMatch, getMatchBundle } from '../socket'
import { getCricketMatchBundle, getTossSnapshot } from '../api'
import { hasTossSnapshot } from '../utils/matchBundle'
import { createTossSnapshotSync } from '../utils/tossSnapshotSync'
import { getTossMarketStatus, formatTossTime } from '../utils/tossMarketStatus'
import { getTossBetsRule, predictTossWinner } from '../utils/tossBetsPredictor'
import MarketWorkbench from '../components/MarketWorkbench'

export default function TossDetail({ isEmbedded = false }) {
  const { matchId } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const { isLoggedIn, isFreeMode, authReady, user } = useOutletContext()
  const [snap, setSnap] = useState(null)
  const [marketInfo, setMarketInfo] = useState(location.state?.matchData)
  const [loading, setLoading] = useState(true)
  const [requiresLogin, setRequiresLogin] = useState(false)
  const [requiresPro, setRequiresPro] = useState(false)
  const [loadError, setLoadError] = useState('')

  useEffect(() => {
    const socket = getSocket()
    let cancelled = false
    let resolved = false
    let receivedBundle = false
    let sync

    setLoading(true)
    setSnap(null)
    setMarketInfo(location.state?.matchData)
    setLoadError('')
    setRequiresLogin(false)
    setRequiresPro(false)

    const handleBundle = (bundle) => {
      if (cancelled || !bundle) return false
      if (isLoginRequiredError(bundle) || bundle?.error === 'login_required') {
        setRequiresLogin(true)
        setLoading(false)
        resolved = true
        return true
      }
      if (isSubscriptionRequiredError(bundle)) {
        setRequiresPro(true)
        setLoading(false)
        resolved = true
        return true
      }
      const tossData = bundle?.toss
      if (tossData && !tossData.error) {
        return handleSnapshot(bundle.crex && !tossData.crex ? { ...tossData, crex: bundle.crex } : tossData)
      }
      return false
    }

    const handleSnapshot = snapshot => cancelled ? false : sync.apply(snapshot)
    const handleRequestError = error => {
      if (cancelled) return true
      if (isLoginRequiredError(error)) {
        setRequiresLogin(true)
        setLoading(false)
        resolved = true
        return true
      }
      if (isSubscriptionRequiredError(error)) {
        setRequiresPro(true)
        setLoading(false)
        resolved = true
        return true
      }
      return false
    }

    let latestSnap = null
    let latestInfo = location.state?.matchData || null
    let stopTimersIfClosed = () => {}

    sync = createTossSnapshotSync({
      matchId,
      fetchSnapshot: getTossSnapshot,
      onSummary: info => {
        latestInfo = info
        setMarketInfo(info)
        stopTimersIfClosed()
      },
      onSnapshot: snapshot => {
        latestSnap = snapshot
        setSnap(snapshot)
        setLoadError('')
        setLoading(false)
        resolved = true
        stopTimersIfClosed()
      },
      onError: handleRequestError,
    })
    const onTossFeed=payload=>{sync.refreshFromFeed(payload)}
    const onBundle = bundle => {
      if (handleBundle(bundle)) receivedBundle = true
    }
    const onGenericBundle = bundle => {
      if (String(bundle?.matchId) === String(matchId)) onBundle(bundle)
    }
    const cached = getMatchBundle(matchId)
    if (hasTossSnapshot(cached)) handleBundle(cached)
    sync.refresh(location.state?.matchData?.tossLoad)

    const isTossResolvedClosed = () => Boolean(resolved && latestSnap && getTossMarketStatus(latestSnap, latestInfo).closed)

    const loadFromHttp = async () => {
      try {
        const bundle = await getCricketMatchBundle(matchId)
        if (handleBundle(bundle)) return
      } catch (error) {
        if (handleRequestError(error)) return
      }
      try {
        const snapshot = await getTossSnapshot(matchId)
        if (handleSnapshot(snapshot)) return
      } catch (error) {
        if (handleRequestError(error)) return
        if (!cancelled) setLoadError(error?.detail || 'Toss data is not available for this match yet.')
      }
      if (!cancelled) setLoading(false)
    }
    const fallbackTimer = setTimeout(() => {
      if (!cancelled && (!receivedBundle || !resolved) && !document.hidden) loadFromHttp()
    }, 6000)
    // Keep HTTP fallback only when the socket has not delivered an active bundle.
    const refreshOpenMarket = () => {
      if (cancelled || document.hidden || isTossResolvedClosed()) return
      if (socket.connected && receivedBundle) return
      sync.refreshNow()
    }
    const refreshTimer = setInterval(refreshOpenMarket, 15000)
    stopTimersIfClosed = () => {
      if (!isTossResolvedClosed()) return
      clearInterval(refreshTimer)
      document.removeEventListener('visibilitychange', refreshOpenMarket)
      unsubscribeMatch(matchId)
    }
    document.addEventListener('visibilitychange', refreshOpenMarket)
    socket.on(`match:bundle:${matchId}`, onBundle)
    socket.on('match:bundle', onGenericBundle)
    socket.on('toss:matches', onTossFeed)

    if (!isTossResolvedClosed()) subscribeMatch(matchId, 'toss')

    const loadingTimeout = setTimeout(() => {
      if (!cancelled && !resolved) {
        setLoading(false)
        setLoadError(current => current || 'Toss data is taking longer than expected. Please retry.')
      }
    }, 12000)

    return () => {
      cancelled = true
      sync.cancel()
      clearTimeout(loadingTimeout)
      clearTimeout(fallbackTimer)
      clearInterval(refreshTimer)
      document.removeEventListener('visibilitychange',refreshOpenMarket)
      unsubscribeMatch(matchId)
      socket.off(`match:bundle:${matchId}`, onBundle)
      socket.off('match:bundle', onGenericBundle)
      socket.off('toss:matches', onTossFeed)
    }
  }, [matchId, isLoggedIn, isFreeMode, location.state?.matchData])

  if (requiresPaidMatchAccess({ authReady, isLoggedIn, isFreeMode, user, match: snap || marketInfo, feature: 'toss' })) return <SubscriptionRequiredGate featureLabel="Toss" onBack={() => navigate('/toss')} />

  if (loading) return (
    <div className="flex h-[80vh] items-center justify-center">
      <LoaderCircle className="h-8 w-8 animate-spin text-primary" />
    </div>
  )

  if (requiresPro && !isFreeMode) return <SubscriptionRequiredGate featureLabel="Toss" onBack={() => navigate('/toss')} />

  if (requiresLogin) {
    return (
      <LoginRequiredGate
        description="Sign in to view live and upcoming toss data."
      />
    )
  }

  if (!snap) return (
    <div className="detail-page flex min-h-[65vh] items-center justify-center p-4">
      <div className="glass-card max-w-md w-full rounded-2xl p-6 text-center">
        <h2 className="text-lg font-bold text-text-primary">Toss data unavailable</h2>
        <p className="mt-2 text-sm text-text-muted">{loadError || 'The market opened, but its detailed snapshot has not arrived yet.'}</p>
        {location.state?.matchData?.matchName && <p className="mt-3 text-sm font-semibold text-text-secondary">{location.state.matchData.matchName}</p>}
        <div className="mt-5 flex justify-center gap-2">
          <button type="button" onClick={() => window.location.reload()} className="ui-button-primary rounded-lg px-4 py-2 text-sm font-semibold">Retry</button>
          <button type="button" onClick={() => navigate('/toss')} className="ui-button-secondary rounded-lg border px-4 py-2 text-sm font-semibold">Back to matches</button>
        </div>
      </div>
    </div>
  )

  return <TossSnapshotDetails snap={snap} matchInfo={marketInfo} isEmbedded={isEmbedded} onBack={() => navigate(-1)} />
}

// Shared by the dedicated toss page and Match Detail's toss section.
export const TossSnapshotDetails = memo(function TossSnapshotDetails({ snap, matchInfo, isEmbedded = false, onBack }) {
  const [statusNow, setStatusNow] = useState(Date.now)
  const marketStatus = getTossMarketStatus(snap, matchInfo, statusNow)
  useEffect(() => {
    if (marketStatus.closed) return
    const timer = setInterval(() => setStatusNow(Date.now()), 30000)
    return () => clearInterval(timer)
  }, [marketStatus.closed])
  const t1 = snap.teamNames?.[0] || 'Team 1'
  const t2 = snap.teamNames?.[1] || 'Team 2'
  const competition = [
    snap.competitionName,
    snap.seriesName,
    matchInfo?.competitionName,
    matchInfo?.seriesName,
  ].find(value => value && String(value).trim().toLowerCase() !== 'other') || ''
  const marketSnapshot = {
    ...snap,
    competitionName: competition || snap.competitionName,
    status: snap.status ?? matchInfo?.status,
  }
  const prediction = predictTossWinner(marketSnapshot)
  const waitingRule = !prediction && !marketStatus.closed ? getTossBetsRule(marketSnapshot) : null
  const pendingMetric = {
    load: 'Toss Load',
    matched: 'Total matched',
    pl: 'Backers P/L',
    bbl_confluence: 'Matched volume, Total bets & positive Backers P/L',
  }[waitingRule?.mode]
  const direction = prediction ? prediction.ruleDirection : waitingRule?.ruleDirection
  const RuleIcon = direction === 'profit' ? ArrowUp : ArrowDown
  const StatusIcon = prediction ? Trophy : Clock
  const snapshotTime = formatTossTime(marketStatus.sourceTime)

  const workbench = (
    <>
      {(prediction || pendingMetric) && (
        <section className="toss-rule-prediction" aria-label="Toss winner prediction">
          <StatusIcon size={18} aria-hidden="true" />
          <div>
            <small>
              {marketStatus.closed ? 'Rule-selected team' : 'Predicted toss winner'}
              {direction && (
                <span className={'match-pnl-rule-icon is-' + direction} aria-label={direction === 'profit' ? 'Higher Backers P/L' : 'Lower Backers P/L'}>
                  <RuleIcon size={14} aria-hidden="true" />
                </span>
              )}
            </small>
            {prediction ? <h2>{prediction.winnerName}</h2> : <p>Prediction shows when {pendingMetric} updates</p>}
          </div>
        </section>
      )}
      <MarketWorkbench
        snapshot={marketSnapshot}
        loadLabel="Toss Load"
        isToss={true}
        startTime={snap.startTime ?? matchInfo?.startTime ?? null}
      />
    </>
  )

  if (isEmbedded) {
    return workbench
  }

  return (
    <div className="detail-page match-workbench w-full">
      <div className="match-detail-toolbar sticky top-0 z-30">
        <button type="button" onClick={onBack} className="match-detail-back" aria-label="Back to toss matches">
          <ArrowLeft size={14} /> <span>Back</span>
        </button>
      </div>

      <header className="match-page-heading">
        <div>
          <span className="match-eyebrow">{competition || 'Toss market'}</span>
          <h1 id="toss-detail-title">{t1} <span>vs</span> {t2}</h1>
        </div>
        <div className="match-schedule">
          {marketStatus.resultReported ? (
            <span className="toss-risk-pill">Toss: {marketStatus.winner}</span>
          ) : (
            snap.inPlay && <span className="match-live-tag"><span />Live</span>
          )}
          {snapshotTime && <span>{snapshotTime}</span>}
        </div>
      </header>

      {workbench}
    </div>
  )
})

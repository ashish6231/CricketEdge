import { LIVE_REFRESH_MS } from '../utils/liveRefresh'
import { memo, useEffect, useRef, useState } from 'react'
import { useParams, useNavigate, useOutletContext, useLocation } from 'react-router-dom'
import { ArrowLeft, LoaderCircle } from 'lucide-react'
import { isLoginRequiredError } from '../utils/publicAuth'
import LoginRequiredGate from '../components/LoginRequiredGate'
import SubscriptionRequiredGate from '../components/SubscriptionRequiredGate'
import { isSubscriptionRequiredError, requiresPaidMatchAccess } from '../utils/matchAccess'
import { getSocket, subscribeMatch, unsubscribeMatch, recentDetail, rememberDetail } from '../socket'
import { getCricketMatchBundle, getTossSnapshot } from '../api'
import { formatTossMoney } from '../utils/tossMarketDisplay'
import { hasTossSnapshot } from '../utils/matchBundle'
import { createTossSnapshotSync } from '../utils/tossSnapshotSync'
import { getTossMarketStatus, formatTossTime } from '../utils/tossMarketStatus'
import TossPrediction from '../components/TossPrediction'
import MarketResearch, { useMarketHistory } from '../components/MarketResearch'
import { canViewMarketSignals } from '../../../server/shared/cricketResearch.mjs'
import MarketWorkbench from '../components/MarketWorkbench'

export default function TossDetail({ isEmbedded = false }) {
  const { matchId } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const { isLoggedIn, isFreeMode, authReady, user } = useOutletContext()
  const info = location.state?.matchData
  const [snap, setSnap] = useState(() => recentDetail('toss', matchId) || null)
  const [marketInfo, setMarketInfo] = useState(info)
  const [gate, setGate] = useState(null)
  const [delayed, setDelayed] = useState(false)
  const retry = useRef(null)
  const blocked = requiresPaidMatchAccess({ authReady, isLoggedIn, isFreeMode, user, match: snap || marketInfo, feature: 'toss' })

  useEffect(() => {
    if (blocked) return
    const socket = getSocket()
    const controller = new AbortController()
    let current = null, summary = info, stopped = false, confirmed = false
    let interval, fallback, slow, sync
    setGate(null)
    setDelayed(false)
    setSnap(null)
    setMarketInfo(info)

    function stop() {
      if (stopped) return
      stopped = true
      controller.abort()
      sync.cancel()
      clearTimeout(fallback)
      clearTimeout(slow)
      clearInterval(interval)
      retry.current = null
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('online', refresh)
      window.removeEventListener('pageshow', refresh)
      window.removeEventListener('market-refresh', refresh)
      socket.off(`match:bundle:${matchId}`, onBundle)
      socket.off('match:bundle', onGenericBundle)
      socket.off('toss:matches', onFeed)
      unsubscribeMatch(matchId)
    }
    function onError(error) {
      if (stopped) return
      const reason = isLoginRequiredError(error) ? 'login' : isSubscriptionRequiredError(error) ? 'pro' : null
      if (reason) {
        setGate(reason)
        stop()
      } else setDelayed(true)
    }
    function onBundle(bundle) {
      if (stopped || !bundle) return
      if (isLoginRequiredError(bundle) || isSubscriptionRequiredError(bundle)) return onError(bundle)
      if (!hasTossSnapshot(bundle)) return
      sync.apply(bundle.crex && !bundle.toss.crex ? { ...bundle.toss, crex: bundle.crex } : bundle.toss)
    }
    function onGenericBundle(bundle) {
      if (String(bundle?.matchId) === String(matchId)) onBundle(bundle)
    }
    function onFeed(payload) {
      if (!stopped && !document.hidden) sync.refreshFromFeed(payload)
    }
    function refresh() {
      if (!stopped && !document.hidden) sync.refreshNow()
    }
    sync = createTossSnapshotSync({
      matchId,
      fetchSnapshot: id => getTossSnapshot(id, controller.signal),
      onSummary: item => {
        summary = item
        setMarketInfo(item)
      },
      onSnapshot: (value, cached) => {
        if (stopped) return
        current = value
        setSnap(value)
        if (cached) return
        confirmed = true
        clearTimeout(fallback)
        clearTimeout(slow)
        rememberDetail('toss', matchId, value)
        const status = getTossMarketStatus(value, summary)
        setDelayed(!status.closed && status.stale)
        if (status.closed) stop()
      },
      onError,
    })
    const cached = recentDetail('toss', matchId)
    if (cached) sync.apply(cached, true)
    socket.on(`match:bundle:${matchId}`, onBundle)
    socket.on('match:bundle', onGenericBundle)
    socket.on('toss:matches', onFeed)
    subscribeMatch(matchId, 'toss')
    retry.current = refresh
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('online', refresh)
    window.addEventListener('pageshow', refresh)
    window.addEventListener('market-refresh', refresh)
    interval = setInterval(refresh, LIVE_REFRESH_MS)
    slow = setTimeout(() => { if (!confirmed) setDelayed(true) }, 3500)
    // A cold direct endpoint can lag behind the combined cache. Its sibling
    // cricket feature has separate permissions, so only consume a valid toss.
    fallback = setTimeout(async () => {
      if (stopped || current || document.hidden) return
      try {
        const bundle = await getCricketMatchBundle(matchId, controller.signal)
        if (!confirmed && hasTossSnapshot(bundle)) onBundle(bundle)
      } catch { /* Direct toss refresh remains active. */ }
    }, 1800)
    refresh()
    return stop
  }, [matchId, isLoggedIn, blocked, info, isFreeMode])

  const back = () => window.history.state?.idx > 0 ? navigate(-1) : navigate('/toss', { replace: true })
  if (blocked || gate === 'pro') return <SubscriptionRequiredGate featureLabel="Toss" onBack={back} />
  if (gate === 'login') return <LoginRequiredGate description="Sign in to view live and upcoming toss data." />

  if (!snap || !authReady) {
    const load = marketInfo?.tossLoad
    return (
      <div className="detail-page match-workbench p-4">
        <button type="button" onClick={back} className="match-detail-back"><ArrowLeft size={14} /> Back</button>
        <section className="glass-card mx-auto mt-6 max-w-xl rounded-2xl p-5">
          <span className="match-eyebrow">{marketInfo?.competitionName || 'Toss market'}</span>
          <h1 className="mt-2 text-xl font-bold text-text-primary">{marketInfo?.matchName || 'Toss details'}</h1>
          {load && [load.team1, load.team2].map((team, i) => team && (
            <div key={i} className="flex justify-between gap-3 border-b border-border py-3 text-sm">
              <strong>{team.name}</strong>
              <span>{team.money != null && formatTossMoney(team.money) + ' matched'} {team.odds != null && ' · ' + team.odds}</span>
            </div>
          ))}
          <p role="status" className="mt-4 flex items-center gap-2 text-sm text-text-muted">
            <LoaderCircle className="size-4 shrink-0 animate-spin" />
            {delayed ? 'Waiting for detailed toss data. Retrying automatically.' : 'Loading toss details…'}
          </p>
          {delayed && authReady && <TossPrediction key={matchId} matchId={matchId} role={user?.role} />}
          {delayed && <button type="button" onClick={() => retry.current?.()} className="ui-button-primary mt-4 rounded-lg px-4 py-2 text-sm">Retry now</button>}
        </section>
      </div>
    )
  }
  return <>
    {delayed && <p role="status" className="px-4 py-2 text-xs text-amber-600">Showing the last toss reading. Retrying automatically.</p>}
    <TossSnapshotDetails matchId={matchId} role={authReady && isLoggedIn ? user?.role : undefined} snap={snap} matchInfo={marketInfo} isEmbedded={isEmbedded} onBack={back} />
  </>
}

// Shared by the dedicated toss page and Match Detail's toss section.
export const TossSnapshotDetails = memo(function TossSnapshotDetails({ snap, matchInfo, matchId, role, isEmbedded = false, onBack }) {
  const marketStatus = getTossMarketStatus(snap, matchInfo)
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
    startTime: snap.startTime ?? matchInfo?.startTime,
    competitionName: competition || snap.competitionName,
    status: snap.status ?? matchInfo?.status,
  }
  const snapshotTime = formatTossTime(marketStatus.sourceTime)
  const canResearch = canViewMarketSignals(role)
  const researchId = snap.matchId ?? matchId
  const research = useMarketHistory({
    sport: 'toss', matchId: researchId, startTime: marketSnapshot.startTime, ended: marketStatus.closed,
    enabled: canResearch && Boolean(researchId && !snap._seeded),
  })

  const workbench = (
    <>
      <TossPrediction key={matchId} matchId={matchId} role={role} snapshot={marketSnapshot} closed={marketStatus.closed} />
      <MarketWorkbench
        snapshot={marketSnapshot}
        loadLabel="Toss Load"
        isToss={true}
        research={canResearch &&
          <MarketResearch key={researchId + ':' + marketSnapshot.startTime} sport="toss"
            research={research} snapshot={marketSnapshot} startTime={marketSnapshot.startTime}
            ended={marketStatus.closed} canResearch />}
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
          {!marketStatus.resultReported && snap.inPlay && <span className="match-live-tag"><span />Live</span>}
          {snapshotTime && <span>{snapshotTime}</span>}
        </div>
      </header>

      {workbench}
    </div>
  )
})

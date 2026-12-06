import PageLoading from '../components/PageLoading'
import LeagueSidebar from '../components/LeagueSidebar'
import { lazy, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useOutletContext, useParams } from 'react-router-dom'
import { Activity, ChevronRight, Lock, BarChart3 } from 'lucide-react'
import { hasFeatureAccess } from '../lib/subscriptionAccess'
import { routeLoaders } from '../lib/routePrefetch'
const SessionDetail = lazy(routeLoaders.sessionDetail)
import { getCachedFeed, getSocket, releaseFeed, requestSessionFeed } from '../socket'
import { getSessionMatches } from '../api'
import { isMatchEnded } from '../utils/matchTiming'
import {
  readHubStatus, writeHubStatus,
  saveHubScrollTarget, clearHubScrollTarget, useHubScrollRestore,
} from '../lib/useHubRestore'

const STORAGE_KEY = 'session_selected_comp_v2'
const ALL_COMPETITIONS = '__all__'
const getSessionStatus = (match) => {
  const status = String(match?.status || '').toLowerCase()
  if (isMatchEnded(match)) return 'completed'
  if (match?.inPlay || status === 'live' || status === 'in-play') return 'live'
  return 'upcoming'
}

const STATUS_FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'live', label: 'Live' },
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'completed', label: 'Completed' },
]

const sortSessionMatches = (a, b) => {
  const aStatus = getSessionStatus(a)
  const bStatus = getSessionStatus(b)
  const tier = { live: 1, upcoming: 2, completed: 3 }
  if (tier[aStatus] !== tier[bStatus]) return tier[aStatus] - tier[bStatus]
  const aTime = new Date(a.startTime || 0).getTime() || 0
  const bTime = new Date(b.startTime || 0).getTime() || 0
  return aStatus === 'upcoming' ? aTime - bTime : bTime - aTime
}

const fmtDateTime = (ts) => {
  if (!ts) return null
  const d = new Date(ts)
  const date = d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })
  const time = d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })
  return `${date} • ${time}`
}

function groupSessionMatches(matches) {
  const grouped = {}
  matches.forEach(m => {
    const comp = m.competitionName || 'Other'
    if (!grouped[comp]) grouped[comp] = []
    grouped[comp].push(m)
  })
  Object.keys(grouped).forEach(comp => {
    grouped[comp].sort(sortSessionMatches)
  })
  return grouped
}

export default function SessionPage() {
  const navigate = useNavigate()
  const { matchId } = useParams()
  const { user, mobileMenu, setMobileMenu } = useOutletContext()
  const isPro = hasFeatureAccess(user, 'session')
  const initialGrouped = useMemo(() => {
    const cached = getCachedFeed('session')
    return cached?.matches?.length ? groupSessionMatches(cached.matches) : null
  }, [])
  const [loading, setLoading] = useState(() => !initialGrouped)
  const [loadError, setLoadError] = useState('')
  const [competitions, setCompetitions] = useState(() => initialGrouped || {})
  const [selectedComp, setSelectedComp] = useState(() => {
    const saved = localStorage.getItem(STORAGE_KEY) || ALL_COMPETITIONS
    if (!initialGrouped) return saved
    return (saved === ALL_COMPETITIONS || initialGrouped[saved]) ? saved : ALL_COMPETITIONS
  })
  const [leagueQuery, setLeagueQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState(() => readHubStatus('session', { defaultStatus: 'live' }))
  const scrollRef = useRef(null)

  useHubScrollRestore({
    prefix: 'session',
    matchId,
    loading,
    scrollRef,
    cardIdPrefix: 'session-card-',
  })

  useEffect(() => {
    const socket = getSocket()
    let cancelled = false
    let receivedFeed = false

    const applySessionMatches = (payload) => {
      if (cancelled) return
      if (!payload?.matches) return
      setLoadError('')
      const grouped = groupSessionMatches(payload.matches)
      setCompetitions(grouped)
      const saved = localStorage.getItem(STORAGE_KEY)
      if (saved === ALL_COMPETITIONS || (saved && grouped[saved])) setSelectedComp(saved)
      else setSelectedComp(ALL_COMPETITIONS)
      setLoading(false)
    }

    const fallbackTimer = setTimeout(() => {
      if (cancelled || receivedFeed || document.hidden) return
      getSessionMatches()
        .then(payload => {
          if (!receivedFeed) applySessionMatches(payload)
        })
        .catch(error => {
          if (cancelled || receivedFeed) return
          setLoadError(error?.detail || 'Session data is temporarily unavailable. Please try again.')
          setLoading(false)
        })
    }, 200)

    const onSessionUpdate = (payload) => {
      receivedFeed = true
      applySessionMatches(payload)
    }

    socket.on('session:matches', onSessionUpdate)

    requestSessionFeed()

    return () => {
      cancelled = true
      clearTimeout(fallbackTimer)
      socket.off('session:matches', onSessionUpdate)
      releaseFeed('session')
    }
  }, [])

  const handleCompSelect = (comp) => {
    setSelectedComp(comp)
    localStorage.setItem(STORAGE_KEY, comp)
    clearHubScrollTarget('session')
    if (scrollRef.current) scrollRef.current.scrollTop = 0
    if (matchId) navigate('/session')
  }

  const handleStatusChange = (nextStatus) => {
    setStatusFilter(nextStatus)
    writeHubStatus('session', nextStatus)
    clearHubScrollTarget('session')
    if (scrollRef.current) scrollRef.current.scrollTop = 0
  }

  const getStatusBadge = (match) => {
    const status = getSessionStatus(match)
    if (status === 'live') {
      return (
        <span className="flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-full" style={{ background: 'rgba(245,158,11,0.15)', color: '#f59e0b' }}>
          <span className="pulse-dot h-1.5 w-1.5 rounded-full inline-block" style={{ background: '#f59e0b' }} /> LIVE
        </span>
      )
    }
    if (status === 'completed') {
      return <span className="text-xs font-semibold px-2 py-0.5 rounded-full" style={{ background: 'rgba(34,197,94,0.15)', color: '#22c55e' }}>COMPLETED</span>
    }
    return <span className="text-xs font-semibold px-2 py-0.5 rounded-full" style={{ background: 'rgba(59,130,246,0.15)', color: '#3b82f6' }}>UPCOMING</span>
  }

  const getAccessType = () => {
    if (isPro) return 'pro'
    return 'locked'
  }

  const allMatches = useMemo(
    () => Object.values(competitions).flat().sort(sortSessionMatches),
    [competitions],
  )

  if (loading && !allMatches.length) return <PageLoading label="Loading session markets" />
  const currentMatches = selectedComp === ALL_COMPETITIONS
    ? allMatches
    : (competitions[selectedComp] || [])
  const statusCounts = currentMatches.reduce((counts, match) => {
    const status = getSessionStatus(match)
    counts[status] += 1
    return counts
  }, { live: 0, upcoming: 0, completed: 0 })
  const visibleMatches = statusFilter === 'all'
    ? currentMatches
    : currentMatches.filter(match => getSessionStatus(match) === statusFilter)

  const liveCount = allMatches.filter(match => getSessionStatus(match) === 'live').length

  return (
    <div className="sports-workspace flex overflow-hidden">
      <LeagueSidebar
        title="Session Leagues"
        ariaLabel="Session leagues"
        icon={BarChart3}
        allLabel="All Competitions"
        allSubtitle="All active session markets"
        competitions={competitions}
        selectedComp={selectedComp}
        allKey={ALL_COMPETITIONS}
        allMatchesCount={allMatches.length}
        liveCount={liveCount}
        isLiveMatch={match => getSessionStatus(match) === 'live'}
        leagueQuery={leagueQuery}
        onLeagueQueryChange={setLeagueQuery}
        loading={loading && !allMatches.length}
        onSelect={handleCompSelect}
        drawerOpen={Boolean(mobileMenu)}
        onCloseDrawer={() => setMobileMenu(false)}
        footerText="Click any league to filter sessions"
      />

      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        {/* Main content */}
        <div ref={scrollRef} className="sports-content flex-1 min-w-0 overflow-y-auto">
          {matchId ? (
            <SessionDetail />
          ) : (
            <div className="p-4 fade-in">
              {selectedComp && currentMatches.length > 0 ? (
              <>
                  <div className="flex items-center justify-between mb-1">
                    <h2 className="text-base font-black text-white">{selectedComp === ALL_COMPETITIONS ? 'All Competitions' : selectedComp}</h2>
                    <span className="text-xs text-[#8e8e93]">{visibleMatches.length} of {currentMatches.length} matches</span>
                  </div>
                  <p className="text-xs text-[#8e8e93] mb-3">Over-by-over session markets — Yes/No lines & bookie P/L</p>

                  <div className="hub-filter-row mb-4" role="tablist" aria-label="Session match status">
                    {STATUS_FILTERS.map(({ key, label }) => {
                      const count = key === 'all' ? currentMatches.length : statusCounts[key]
                      const active = statusFilter === key
                      return (
                        <button
                          key={key}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => handleStatusChange(key)}
                          className={active ? 'is-active' : ''}
                        >
                          <span>{label}</span>
                          <small>{count}</small>
                        </button>
                      )
                    })}
                  </div>

                  {visibleMatches.length > 0 ? (
                    <div className="session-card-grid grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-3">
                      {visibleMatches.map(match => {
                        const accessType = getAccessType()
                        const dt = fmtDateTime(match.startTime)
                        const isLive = getSessionStatus(match) === 'live'
                        const sessionCount = Number(match.sessionCount)
                        const totalMatched = Number(match.totalMatched)
                        const parts = String(match.matchName || '').split(/\s+vs?\s+/i).filter(Boolean)
                        return (
                          <button
                            key={match.matchId}
                            id={`session-card-${match.matchId}`}
                            onClick={() => {
                              saveHubScrollTarget('session', {
                                scrollTop: scrollRef.current?.scrollTop || 0,
                                matchId: match.matchId,
                              })
                              navigate(`/session/match/${match.matchId}`)
                            }}
                            className={`session-card session-card-v2 text-left group ${isLive ? 'is-live' : ''}`}
                            className={`session-card fc-card text-left group ${isLive ? 'is-live' : ''}`}
                          >
                            <div className="session-card-ribbon">
                              <div className="min-w-0 flex flex-col gap-0.5">
                                {selectedComp === ALL_COMPETITIONS && match.competitionName ? (
                                  <span className="session-card-league truncate">{match.competitionName}</span>
                                ) : (
                                  <span className="session-card-league truncate">Session Market</span>
                                )}
                                {dt && <span className="session-card-time">{dt}</span>}
                                <div className="fc-head">
                                  <div className="fc-meta">
                                    <span className="match-league">{selectedComp === ALL_COMPETITIONS && match.competitionName ? match.competitionName : 'Session'}</span>
                                    {dt && <><span className="fc-sep" aria-hidden="true">·</span><span className="match-schedule">{dt}</span></>}
                                  </div>
                                  {getStatusBadge(match)}
                                </div>

                                {parts.length >= 2 ? (
                                  <div className="session-card-matchup">
                                    <strong>{parts[0]}</strong>
                                    <span>VS</span>
                                    <strong>{parts[1]}</strong>
                                    <div className="fc-session-body">
                                      <div className="fc-rows">
                                        {parts.length >= 2 ? (
                                          <>
                                            <div className="fc-row">
                                              <div className="fc-team">
                                                <span className="fc-dot is-t1" aria-hidden="true" />
                                                <strong className="fc-name">{parts[0]}</strong>
                                              </div>
                                            </div>
                                            <div className="fc-row">
                                              <div className="fc-team">
                                                <span className="fc-dot is-t2" aria-hidden="true" />
                                                <strong className="fc-name">{parts[1]}</strong>
                                              </div>
                                            </div>
                                          </>
                                        ) : (
                                          <div className="fc-row"><strong className="fc-name">{match.matchName}</strong></div>
                                        )}
                                      </div>
                                      ) : (
                                      <div className="session-card-title">{match.matchName}</div>
                        )}

                                      <div className="session-metric-dock">
                                        <div className="session-metric-tile">
                                          <span className="session-metric-label">Markets</span>
                                          <strong className="session-metric-val is-markets">{Number.isFinite(sessionCount) ? sessionCount : 0}</strong>
                                          <div className="fc-session-stats">
                                            <span className="fc-odds">{Number.isFinite(sessionCount) ? sessionCount : 0} mkts</span>
                                            <span className="fc-session-vol">€{Number.isFinite(totalMatched) ? totalMatched.toLocaleString('en-IN', { maximumFractionDigits: 0 }) : '0'}</span>
                                          </div>
                                          <div className="session-metric-divider" />
                                          <div className="session-metric-tile">
                                            <span className="session-metric-label">Matched</span>
                                            <strong className="session-metric-val">
                                              €{Number.isFinite(totalMatched) ? totalMatched.toLocaleString('en-IN', { maximumFractionDigits: 0 }) : '0'}
                                            </strong>
                                          </div>
                                        </div>

                                        <div className="session-card-foot">
                                          {accessType === 'free'
                                            ? <span className="match-access">Free</span>
                                            : accessType === 'pro'
                                              ? <span className="match-access">Active</span>
                                              : <span className="session-locked-pill"><Lock size={11} /> Pro</span>
                                          }
                                          <span className="session-open-link">Open Sessions <ChevronRight className="h-4 w-4 group-hover:translate-x-0.5 transition-transform" /></span>
                                          <div className="match-card-bottom fc-foot">
                                            <span className="fc-foot-left">
                                              {accessType === 'free'
                                                ? <span className="match-access">Free</span>
                                                : accessType === 'pro'
                                                  ? <span className="match-access">Active</span>
                                                  : <span className="session-locked-pill"><Lock size={10} /> Pro</span>
                                              }
                                            </span>
                                            <span className="fc-foot-right">
                                              <span className="fc-open-txt">Sessions</span>
                                              <ChevronRight size={14} className="group-hover:translate-x-0.5 transition-transform" />
                                            </span>
                                          </div>
                                        </button>
                                        )
                  })}
                                      </div>
                                      ) : (
                                      <div className="ui-empty-state">
                                        <Activity className="h-9 w-9 text-text-muted mb-2" />
                                        <h2 className="text-base font-bold text-text-primary">No {statusFilter} matches</h2>
                                        <p className="text-text-muted text-xs mt-1">Is competition mein abhi koi {statusFilter} session match nahi hai</p>
                                      </div>
                )}
                                    </>
                                    ) : (
                                    <div className="flex h-[60vh] items-center justify-center text-center flex-col">
                                      <Activity className="h-10 w-10 text-[#3a3a3c] mb-3" />
                                      <h2 className="text-xl font-bold text-white">No Session Markets</h2>
                                      <p className="text-[#8e8e93] text-sm mt-1">{loadError || 'Abhi koi session match available nahi hai'}</p>
                                    </div>
            )}
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                        )
                      }

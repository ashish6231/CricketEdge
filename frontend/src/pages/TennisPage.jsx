import { lazy, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useOutletContext, useParams } from 'react-router-dom'
import { LoaderCircle, Activity, ChevronRight, Lock, CircleDot } from 'lucide-react'
import { hasFeatureAccess } from '../lib/subscriptionAccess'
import { getTennisMatches } from '../api'
import { getCachedFeed, getSocket, releaseFeed, requestTennisFeed } from '../socket'
import { isMatchEnded } from '../utils/matchTiming'
import SportHubHeader from '../components/SportHubHeader'
import LeagueSidebar from '../components/LeagueSidebar'
import { routeLoaders } from '../lib/routePrefetch'
import {
  readHubStatus, writeHubStatus, readHubSearch, writeHubSearch,
  saveHubScrollTarget, clearHubScrollTarget, useHubScrollRestore,
} from '../lib/useHubRestore'

const MatchDetail = lazy(routeLoaders.detail)

const STORAGE_KEY = 'tennis_selected_comp'

const fmtDateTime = (ts) => {
  if (!ts) return null
  const d = new Date(ts)
  const date = d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })
  const time = d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })
  return `${date} • ${time}`
}

function groupTennisMatches(data) {
  const matches = Array.isArray(data?.matches) ? data.matches : (Array.isArray(data) ? data : [])
  const grouped = {}
  matches.forEach(m => {
    const comp = m.competitionName || 'Other'
    if (!grouped[comp]) grouped[comp] = []
    grouped[comp].push(m)
  })
  return grouped
}

export default function TennisPage() {
  const navigate = useNavigate()
  const { isLoggedIn, authReady, user, mobileMenu, setMobileMenu } = useOutletContext()
  const isPro = hasFeatureAccess(user, 'tennis')
  const { matchId } = useParams()
  const initialGrouped = useMemo(() => {
    const cached = getCachedFeed('tennis')
    const grouped = cached ? groupTennisMatches(cached) : null
    return grouped && Object.keys(grouped).length > 0 ? grouped : null
  }, [])
  const [loading, setLoading] = useState(() => !initialGrouped)
  const [searchQuery, setSearchQuery] = useState(() => readHubSearch('tennis'))
  const [leagueQuery, setLeagueQuery] = useState('')
  const [matchStatus, setMatchStatus] = useState(() => readHubStatus('tennis', { defaultStatus: 'all' }))
  const [loadError, setLoadError] = useState('')
  const [competitions, setCompetitions] = useState(() => initialGrouped || {})
  const [selectedComp, setSelectedComp] = useState(() => {
    const saved = localStorage.getItem(STORAGE_KEY) || 'ALL'
    if (!initialGrouped) return saved
    return (saved === 'ALL' || initialGrouped[saved]) ? saved : 'ALL'
  })
  const scrollRef = useRef(null)

  useHubScrollRestore({
    prefix: 'tennis',
    matchId,
    loading,
    scrollRef,
    cardIdPrefix: 'tennis-card-',
  })

  const processMatches = (data) => {
    setLoadError('')
    const grouped = groupTennisMatches(data)
    setCompetitions(grouped)
    const saved = localStorage.getItem(STORAGE_KEY)
    setSelectedComp(saved && (saved === 'ALL' || grouped[saved]) ? saved : 'ALL')
    setLoading(false)
  }

  useEffect(() => {
    if (!authReady) return
    const socket = getSocket()
    let cancelled = false
    let receivedFeed = false
    const fallbackTimer = setTimeout(() => {
      if (cancelled || receivedFeed || document.hidden) return
      getTennisMatches().then(data => { if (!cancelled && !receivedFeed) processMatches(data) }).catch(error => { if (!cancelled && !receivedFeed) { setLoadError(error?.detail || 'Tennis data is temporarily unavailable. Please try again.'); setLoading(false) } })
    }, 250)

    const onTennisUpdate = (payload) => {
      receivedFeed = true
      processMatches(payload)
    }

    socket.on('tennis:matches', onTennisUpdate)

    requestTennisFeed()

    return () => {
      cancelled = true
      clearTimeout(fallbackTimer)
      socket.off('tennis:matches', onTennisUpdate)
      releaseFeed('tennis')
    }
  }, [isLoggedIn, authReady])

  const handleCompSelect = (comp) => {
    setSelectedComp(comp)
    localStorage.setItem(STORAGE_KEY, comp)
    clearHubScrollTarget('tennis')
    if (scrollRef.current) scrollRef.current.scrollTop = 0
    if (matchId) navigate('/tennis')
  }

  const handleStatusChange = (nextStatus) => {
    setMatchStatus(nextStatus)
    writeHubStatus('tennis', nextStatus)
    clearHubScrollTarget('tennis')
    if (scrollRef.current) scrollRef.current.scrollTop = 0
  }

  const handleSearchChange = (value) => {
    setSearchQuery(value)
    writeHubSearch('tennis', value)
  }

  if (!matchId && loading) return <div className="flex h-[80vh] items-center justify-center"><LoaderCircle className="h-8 w-8 animate-spin text-primary" /></div>
  if (!matchId && loadError) return (
    <div className="flex h-[80vh] items-center justify-center px-6">
      <div className="max-w-md rounded-2xl border border-red-500/30 bg-red-500/10 px-5 py-4 text-center">
        <p className="text-sm font-semibold text-red-300 mb-3">{loadError}</p>
        <p className="text-xs text-text-muted">VPN on karke refresh karo, ya thodi der baad dubara try karo.</p>
        <button onClick={() => window.location.reload()} className="mt-4 rounded-lg bg-red-600 px-6 py-2.5 text-sm font-bold text-white hover:bg-red-500 transition-colors">Retry</button>
      </div>
    </div>
  )

  const leagueMatches = selectedComp === 'ALL' || searchQuery.trim() ? Object.values(competitions).flat() : competitions[selectedComp] || []
  const currentMatches = leagueMatches.filter(match => `${match.matchName} ${match.competitionName}`.toLowerCase().includes(searchQuery.trim().toLowerCase()))
  const isEnded = isMatchEnded
  const isLive = match => !isEnded(match) && (match.inPlay || ['in-play', 'live'].includes((match.status || '').toLowerCase()))
  const getMatchTier = match => isLive(match) ? 0 : isEnded(match) ? 2 : 1
  const getStartTime = match => {
    const value = match.startTime
    const parsed = typeof value === 'number' || /^\d+$/.test(String(value || ''))
      ? Number(value)
      : new Date(value || 0).getTime()
    return Number.isFinite(parsed) ? parsed : 0
  }
  const visibleMatches = currentMatches
    .filter(match => matchStatus === 'all' || matchStatus === 'live' && isLive(match) || matchStatus === 'completed' && isEnded(match) || matchStatus === 'upcoming' && !isLive(match) && !isEnded(match))
    .sort((a, b) => {
      const tierA = getMatchTier(a)
      const tierB = getMatchTier(b)
      if (tierA !== tierB) return tierA - tierB
      if (tierA === 1) return getStartTime(a) - getStartTime(b)
      if (tierA === 2) return getStartTime(b) - getStartTime(a)
      return 0
    })

  const allMatches = Object.values(competitions).flat()
  const liveCount = allMatches.filter(isLive).length

  return (
    <div className="sports-workspace flex overflow-hidden">
      <LeagueSidebar
        title="Tennis Leagues"
        ariaLabel="Tennis leagues"
        icon={CircleDot}
        allLabel="All Matches"
        allSubtitle="All active tournaments"
        competitions={competitions}
        selectedComp={selectedComp}
        allKey="ALL"
        hasSearch={Boolean(searchQuery.trim())}
        allMatchesCount={allMatches.length}
        liveCount={liveCount}
        isLiveMatch={isLive}
        leagueQuery={leagueQuery}
        onLeagueQueryChange={setLeagueQuery}
        loading={loading && !allMatches.length}
        onSelect={handleCompSelect}
        drawerOpen={Boolean(mobileMenu)}
        onCloseDrawer={() => setMobileMenu(false)}
        footerText="Click any league to filter matches"
      />

      {/* ── Main content ── */}
      <div ref={scrollRef} className="sports-content flex-1 overflow-y-auto">
        {matchId ? (
          <MatchDetail sport="tennis" />
        ) : (
          <div className="fade-in">
            <SportHubHeader title="Tennis matches" description="Follow tournaments, live markets and match activity."
              league={selectedComp} total={currentMatches.length} live={currentMatches.filter(isLive).length}
              upcoming={currentMatches.filter(match => !isLive(match) && !isEnded(match)).length} completed={currentMatches.filter(isEnded).length}
              search={searchQuery} onSearch={handleSearchChange} status={matchStatus} onStatus={handleStatusChange}
              onOpenLeagues={() => { if (window.innerWidth < 768) setMobileMenu(true); else document.querySelector('.league-sidebar input')?.focus() }} />
            <div className="hub-results">
              {visibleMatches.length > 0 ? (
              <>
                  <div className="flex items-center justify-between mb-3">
                    <h2 className="text-base font-black text-text-primary">{selectedComp === 'ALL' ? 'All tournaments' : selectedComp}</h2>
                    <span className="text-xs text-text-muted">{currentMatches.length} matches</span>
                  </div>
                  <div className="match-grid grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3">
                    {visibleMatches.map(match => {
                      const players = (match.matchName || 'Players to be confirmed').split(' v ')
                      const p1 = players[0] || 'Player 1'
                      const p2 = players[1] || 'Player 2'
                      const live = isLive(match)
                      const ended = isEnded(match)
                      return (
                        <button
                          key={match.matchId}
                          id={`tennis-card-${match.matchId}`}
                          onClick={() => {
                            saveHubScrollTarget('tennis', {
                              scrollTop: scrollRef.current?.scrollTop || 0,
                              matchId: match.matchId,
                            })
                            if (match.startTime != null) {
                              sessionStorage.setItem(`match_start_${match.matchId}`, String(match.startTime))
                            }
                            navigate(`/tennis/match/${match.matchId}`, {
                              state: { startTime: match.startTime ?? null, matchData: match },
                            })
                          }}
                          type="button" className="match-card match-card-v2" aria-label={`Open ${match.matchName}`}
                          type="button" className="match-card fc-card" aria-label={`Open ${match.matchName}`}
                        >
                          <div className="match-card-ribbon">
                            <div className="match-ribbon-left">
                              <div className="fc-head">
                                <div className="fc-meta">
                                  <span className="match-league">{match.competitionName}</span>
                                  <span className="fc-sep" aria-hidden="true">·</span>
                                  <span className="match-schedule">{fmtDateTime(match.startTime) || 'Schedule pending'}</span>
                                </div>
                                <span className={`match-status ${live ? 'is-live' : ended ? 'is-completed' : 'is-upcoming'}`}>{live ? 'Live' : ended ? 'Completed' : 'Upcoming'}</span>
                              </div>
                              <div className="match-arena">
                                <div className="match-fighter is-left">
                                  <div className="match-fighter-top">
                                    <span className="team-monogram team-monogram-0">{p1.split(' ').map(word => word[0]).join('').slice(0, 3)}</span>
                                    <div className="fc-rows">
                                      <div className="fc-row">
                                        <div className="fc-team">
                                          <span className="fc-dot is-t1" aria-hidden="true" />
                                          <strong className="fc-name">{p1}</strong>
                                        </div>
                                        <strong className="match-fighter-name">{p1}</strong>
                                      </div>
                                      <div className="match-vs-core" aria-hidden="true">
                                        <span className="match-vs-badge">VS</span>
                                      </div>
                                      <div className="match-fighter is-right">
                                        <div className="match-fighter-top">
                                          <span className="team-monogram team-monogram-1">{p2.split(' ').map(word => word[0]).join('').slice(0, 3)}</span>
                                          <div className="fc-row">
                                            <div className="fc-team">
                                              <span className="fc-dot is-t2" aria-hidden="true" />
                                              <strong className="fc-name">{p2}</strong>
                                            </div>
                                            <strong className="match-fighter-name">{p2}</strong>
                                          </div>
                                        </div>
                                        <div className="match-card-bottom">
                                          <span className="match-bottom-vol">€{Number(match.totalMatched || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })} volume</span>
                                          <span className="match-access">{!ended && !isPro && <Lock size={11} />}{ended ? 'Free' : isPro ? 'Active' : 'Pro'}</span>
                                          <ChevronRight size={16} />
                                          <div className="match-card-bottom fc-foot">
                                            <span className="fc-foot-left">€{Number(match.totalMatched || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })} vol</span>
                                            <span className="fc-foot-right">
                                              <span className="match-access">{!ended && !isPro && <Lock size={10} />}{ended ? 'Free' : isPro ? 'Active' : 'Pro'}</span>
                                              <ChevronRight size={14} />
                                            </span>
                                          </div>
                                        </button>
                  )})}
                                      </div>
                                    </>
                                    ) : (
                                    <div className="ui-empty-state">
                                      <Activity className="h-10 w-10 text-text-muted mx-auto mb-2" />
                                      <h2 className="text-xl font-bold">No matches to show</h2><p>Try another league or clear the match filters.</p><button className="ui-button ui-button-secondary" onClick={() => { handleSearchChange(''); handleStatusChange('all'); handleCompSelect('ALL') }}>Reset filters</button>
                                    </div>
            )}
                                  </div>
                                </div>
        )}
                              </div>
                            </div>
                            )
}

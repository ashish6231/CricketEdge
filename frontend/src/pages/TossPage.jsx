import PageLoading from '../components/PageLoading'
import useDebouncedValue from '../lib/useDebouncedValue'
import useVisibilityClock from '../lib/useVisibilityClock'
import { lazy, useEffect, useRef, useState, useMemo } from 'react'
import { useNavigate, useOutletContext, useParams } from 'react-router-dom'
import { Coins } from 'lucide-react'
import { getCachedFeed, getSocket, releaseFeed, requestTossFeed } from '../socket'
import { getTossMatches } from '../api'
import SportHubHeader from '../components/SportHubHeader'
import LeagueSidebar from '../components/LeagueSidebar'
import TossMarketCard from '../components/TossMarketCard'
import { isMatchEnded, isMatchLiveByStart } from '../utils/matchTiming'
import { routeLoaders } from '../lib/routePrefetch'
import {
  readHubStatus, writeHubStatus, readHubSearch, writeHubSearch,
  saveHubScrollTarget, clearHubScrollTarget, useHubScrollRestore,
} from '../lib/useHubRestore'

const TossDetail = lazy(routeLoaders.tossDetail)

const STORAGE_KEY = 'toss_selected_comp'

function formatTimeAndDate(ts) {
  if (!ts) return ''
  const d = new Date(ts)
  const hours = String(d.getHours()).padStart(2, '0')
  const mins = String(d.getMinutes()).padStart(2, '0')
  const day = d.getDate()
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec']
  const month = monthNames[d.getMonth()]
  return `${hours}:${mins} (${day} ${month})`
}

function formatCountdown(startTimeMs, now) {
  if (!startTimeMs) return null
  const diff = Number(startTimeMs) - now
  if (diff <= 0) return null

  const totalMinutes = Math.max(1, Math.ceil(diff / 60_000))
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60

  const pad = (n) => String(n).padStart(2, '0')
  if (hours >= 24) {
    const days = Math.floor(hours / 24)
    const remHours = hours % 24
    return `${days}d ${pad(remHours)}h ${pad(minutes)}m`
  }
  return hours > 0 ? `${hours}h ${pad(minutes)}m` : `${minutes}m`
}

function isEndedMatch(m) {
  return isMatchEnded(m)
}

function isLiveMatch(m) {
  return isMatchLiveByStart(m)
}

function getMatchTier(m) {
  if (isEndedMatch(m)) return 3 // Ended matches LAST
  if (isLiveMatch(m)) return 1  // Live matches FIRST
  return 2                      // Upcoming matches SECOND
}

function prepareTossFeed(data) {
  const rawList = Array.isArray(data?.matches)
    ? data.matches
    : Array.isArray(data?.matches?.matches)
    ? data.matches.matches
    : Array.isArray(data)
    ? data
    : []
  const sorted = rawList.slice().sort((a, b) => {
    const tierA = getMatchTier(a)
    const tierB = getMatchTier(b)
    if (tierA !== tierB) return tierA - tierB
    if (tierA === 1) return (b.startTime || 0) - (a.startTime || 0)
    if (tierA === 2) return (a.startTime || 0) - (b.startTime || 0)
    return (b.startTime || 0) - (a.startTime || 0)
  })
  const grouped = {}
  sorted.forEach((m) => {
    const comp = m.competitionName || 'Other'
    if (!grouped[comp]) grouped[comp] = []
    grouped[comp].push(m)
  })
  return { sorted, grouped }
}

export default function TossPage() {
  const navigate = useNavigate()
  const { mobileMenu, setMobileMenu } = useOutletContext() || {}
  const { matchId } = useParams()

  const initialCache = useMemo(() => {
    const cached = getCachedFeed('toss')
    return cached ? prepareTossFeed(cached) : null
  }, [])
  const [loading, setLoading] = useState(() => !initialCache?.sorted?.length)
  const [loadError, setLoadError] = useState('')
  const [matchStatus, setMatchStatus] = useState(() => readHubStatus('toss', { defaultStatus: 'all' }))
  const [leagueQuery, setLeagueQuery] = useState('')
  const [allMatches, setAllMatches] = useState(() => initialCache?.sorted || [])
  const [competitions, setCompetitions] = useState(() => initialCache?.grouped || {})
  const [selectedComp, setSelectedComp] = useState(() => {
    const saved = localStorage.getItem(STORAGE_KEY) || 'ALL'
    if (!initialCache?.grouped) return saved
    return (saved === 'ALL' || initialCache.grouped[saved]) ? saved : 'ALL'
  })
  const [searchQuery, setSearchQuery] = useState(() => readHubSearch('toss'))
  const debouncedSearch = useDebouncedValue(searchQuery)
  const now = useVisibilityClock()
  const scrollRef = useRef(null)
  const hasTossListRef = useRef(Boolean(initialCache?.sorted?.length))
  const isDetailView = Boolean(matchId)

  useHubScrollRestore({
    prefix: 'toss',
    matchId,
    loading: loading && !allMatches.length,
    scrollRef,
    cardIdPrefix: 'toss-card-',
  })

  const processMatches = (data) => {
    if (!data) return
    setLoadError('')
    const { sorted, grouped } = prepareTossFeed(data)

    setAllMatches(sorted)
    setCompetitions(grouped)
    hasTossListRef.current = sorted.length > 0

    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved && (saved === 'ALL' || grouped[saved])) {
      setSelectedComp(saved)
    } else {
      setSelectedComp('ALL')
    }
    setLoading(false)
  }

  useEffect(() => {
    if (isDetailView) {
      if (!hasTossListRef.current && !document.hidden) {
        getTossMatches().then(data => processMatches(data)).catch(() => {})
      }
      return undefined
    }

    const socket = getSocket()
    let cancelled = false
    let receivedFeed = false
    const fallbackTimer = setTimeout(() => {
      if (cancelled || receivedFeed || document.hidden) return
      getTossMatches().then(data => { if (!cancelled && !receivedFeed) processMatches(data) }).catch(error => { if (!cancelled && !receivedFeed) { setLoadError(error?.detail || 'Toss data is temporarily unavailable. Please try again.'); setLoading(false) } })
    }, 1200)

    const onTossUpdate = (payload) => {
      receivedFeed = true
      processMatches(payload)
    }

    socket.on('toss:matches', onTossUpdate)

    requestTossFeed()

    return () => {
      cancelled = true
      clearTimeout(fallbackTimer)
      socket.off('toss:matches', onTossUpdate)
      releaseFeed('toss')
    }
  }, [isDetailView])

  const handleCompSelect = (comp) => {
    setSelectedComp(comp)
    localStorage.setItem(STORAGE_KEY, comp)
    clearHubScrollTarget('toss')
    if (scrollRef.current) scrollRef.current.scrollTop = 0
    if (matchId) {
      navigate('/toss')
    }
  }

  const handleStatusChange = (nextStatus) => {
    setMatchStatus(nextStatus)
    writeHubStatus('toss', nextStatus)
    clearHubScrollTarget('toss')
    if (scrollRef.current) scrollRef.current.scrollTop = 0
  }

  const handleSearchChange = (value) => {
    setSearchQuery(value)
    writeHubSearch('toss', value)
  }

  const hasSearch = debouncedSearch.trim().length > 0

  // Filter matches based on selected competition and search query
  const displayedMatches = useMemo(() => {
    let list = selectedComp === 'ALL' || debouncedSearch.trim() ? allMatches : (competitions[selectedComp] || [])
    if (debouncedSearch.trim()) {
      const q = debouncedSearch.toLowerCase().trim()
      list = list.filter((m) => {
        const name = (m.matchName || '').toLowerCase()
        const comp = (m.competitionName || '').toLowerCase()
        return name.includes(q) || comp.includes(q)
      })
    }
    return list
  }, [selectedComp, allMatches, competitions, debouncedSearch])

  // Count active live matches (strictly non-ended)
  const liveCount = useMemo(() => {
    return allMatches.filter(match => isMatchLiveByStart(match, now)).length
  }, [allMatches, now])

  const renderMatchRow = match => (
    <TossMarketCard key={match.matchId} cardId={`toss-card-${match.matchId}`} match={match}
      isLive={isLiveMatch(match)} isEnded={isEndedMatch(match)}
      startLabel={formatTimeAndDate(match.startTime)} countdown={formatCountdown(match.startTime,now)}
      onOpen={() => {
        saveHubScrollTarget('toss', {
          scrollTop: scrollRef.current?.scrollTop || 0,
          matchId: match.matchId,
        })
        navigate(`/toss/match/${match.matchId}`,{state:{matchData:match}})
      }} />
  )

  if (!matchId && loading && !allMatches.length) return <PageLoading label="Loading toss markets" />

  if (!matchId && loadError && !allMatches.length) {
    return (
      <div className="flex h-[80vh] items-center justify-center px-6">
        <div className="max-w-md rounded-2xl border border-red-500/30 bg-red-500/10 px-6 py-5 text-center shadow-lg">
          <p className="text-sm font-bold text-red-400 mb-2">{loadError}</p>
          <button
            onClick={() => window.location.reload()}
            className="mt-4 rounded-xl bg-red-600 px-6 py-2 text-sm font-bold text-white hover:bg-red-500 transition-colors shadow-md"
          >
            Retry
          </button>
        </div>
      </div>
    )
  }

  const visibleMatches = displayedMatches.filter(m => matchStatus === 'all' || (matchStatus === 'live' && isLiveMatch(m)) || (matchStatus === 'upcoming' && !isLiveMatch(m) && !isEndedMatch(m)) || (matchStatus === 'completed' && isEndedMatch(m)))
  const liveMatches = visibleMatches.filter(isLiveMatch)
  const upcomingMatches = visibleMatches.filter((m) => !isLiveMatch(m) && !isEndedMatch(m))
  const endedMatches = visibleMatches.filter(isEndedMatch)

  return (
    <div className="sports-workspace flex overflow-hidden">
      <LeagueSidebar
        title="Toss Leagues"
        ariaLabel="Toss leagues"
        icon={Coins}
        allLabel="All Matches"
        allSubtitle="All active toss markets"
        competitions={competitions}
        selectedComp={selectedComp}
        allKey="ALL"
        hasSearch={hasSearch}
        allMatchesCount={allMatches.length}
        liveCount={liveCount}
        isLiveMatch={isLiveMatch}
        leagueQuery={leagueQuery}
        onLeagueQueryChange={setLeagueQuery}
        loading={loading && !allMatches.length}
        onSelect={handleCompSelect}
        drawerOpen={Boolean(mobileMenu)}
        onCloseDrawer={() => setMobileMenu?.(false)}
        footerText="Click any league to filter markets"
      />

      {/* ── Main Content Area: Toss Smart Money Table ── */}
      <div ref={scrollRef} className="sports-content flex-1 overflow-y-auto">
        {matchId ? (
          <TossDetail />
        ) : (
          <>
            <SportHubHeader title="Toss markets" description="Explore toss activity and pre-match signals by league."
              league={selectedComp} total={displayedMatches.length} live={displayedMatches.filter(isLiveMatch).length}
              upcoming={displayedMatches.filter(m => !isLiveMatch(m) && !isEndedMatch(m)).length} completed={displayedMatches.filter(isEndedMatch).length}
              search={searchQuery} onSearch={handleSearchChange} status={matchStatus} onStatus={handleStatusChange}
              onOpenLeagues={() => { if (window.innerWidth < 768) setMobileMenu?.(true); else document.querySelector('.league-sidebar input')?.focus() }} />

            {/* Search status banner */}
            {hasSearch && (
              <div className="px-3 sm:px-4 py-2 bg-[#121727] border-b border-[#1e263d] flex items-center justify-between text-xs text-slate-300">
                <span>
                  Searching toss markets for "<span className="text-amber-300 font-bold">{searchQuery}</span>" ({displayedMatches.length} found)
                </span>
                <button
                  onClick={() => handleSearchChange('')}
                  className="text-amber-400 hover:text-amber-300 font-bold ml-2 underline"
                >
                  Clear
                </button>
              </div>
            )}

            <div className="hub-results w-full space-y-6 fade-in">
              {/* Match Sections: Live first, Upcoming second, Completed at bottom */}
              {visibleMatches.length > 0 ? (
                <div className="space-y-4">
                  {/* 1. Live In-Play Toss Markets */}
                  {liveMatches.length > 0 && (
                    <div className="space-y-2">
                      <div className="flex items-center gap-1.5 px-0.5">
                        <span className="h-2 w-2 rounded-full bg-red-500 animate-pulse inline-block" />
                        <span className="text-xs font-black uppercase tracking-wider text-red-400">Live In-Play Toss</span>
                        <span className="text-[10px] font-mono font-bold text-red-400 bg-red-950/60 border border-red-800/40 px-1.5 py-0.2 rounded-full">
                          {liveMatches.length}
                        </span>
                      </div>
                      <div className="toss-exchange-list fixture-grid">
                        {liveMatches.map(renderMatchRow)}
                      </div>
                    </div>
                  )}

                  {/* 2. Upcoming Toss Fixtures */}
                  {upcomingMatches.length > 0 && (
                    <div className="space-y-2">
                      <div className="flex items-center gap-1.5 px-0.5">
                        <span className="h-2 w-2 rounded-full bg-sky-400 inline-block" />
                        <span className="text-xs font-black uppercase tracking-wider text-sky-400">Upcoming Toss Fixtures</span>
                        <span className="text-[10px] font-mono font-bold text-slate-300 bg-[#161a28] border border-slate-700/50 px-1.5 py-0.2 rounded-full">
                          {upcomingMatches.length}
                        </span>
                      </div>
                      <div className="toss-exchange-list fixture-grid">
                        {upcomingMatches.map(renderMatchRow)}
                      </div>
                    </div>
                  )}

                  {/* 3. Completed Toss Markets */}
                  {endedMatches.length > 0 && (
                    <div className="space-y-2 pt-2">
                      <div className="flex items-center gap-1.5 px-0.5">
                        <span className="h-2 w-2 rounded-full bg-slate-500 inline-block" />
                        <span className="text-xs font-black uppercase tracking-wider text-slate-400">Completed Toss Markets</span>
                        <span className="text-[10px] font-mono font-bold text-slate-400 bg-[#161a28] px-1.5 py-0.2 rounded-full">
                          {endedMatches.length}
                        </span>
                      </div>
                      <div className="toss-exchange-list fixture-grid">
                        {endedMatches.map(renderMatchRow)}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-2xl border border-[#1e2536] bg-[#0c1018] p-12 text-center shadow-xl">
                  <div className="w-12 h-12 rounded-full bg-amber-500/10 text-amber-400 flex items-center justify-center mx-auto mb-3">
                    <Coins size={24} />
                  </div>
                  <h3 className="text-base font-bold text-white mb-1">
                    {hasSearch ? 'No toss markets matching your search' : `No ${matchStatus === 'all' ? '' : matchStatus + ' '}toss markets in this league`}
                  </h3>
                  <p className="text-xs text-text-muted mb-4">
                    {hasSearch ? 'Try a different search keyword or clear filters.' : 'Select another league or view all matches.'}
                  </p>
                  <button
                    onClick={() => {
                      handleSearchChange('')
                      handleStatusChange('all')
                      handleCompSelect('ALL')
                    }}
                    className="px-4 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 text-xs font-bold transition-colors border border-amber-500/30"
                  >
                    View All Matches
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

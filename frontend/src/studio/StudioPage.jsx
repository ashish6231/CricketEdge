import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { Activity, Archive, ArrowLeft, CalendarDays, ChartNoAxesCombined, ChevronDown, ChevronRight, CloudSun, Crosshair, GitCompareArrows, History, LayoutGrid, RefreshCw, Search, Settings2, Sparkles, UserRound, UsersRound } from 'lucide-react'
import { Link, Navigate, useLocation, useNavigate, useOutletContext, useParams } from 'react-router-dom'
import { studioRequest } from '../api'
import useDebouncedValue from '../lib/useDebouncedValue'
import { useHistoryViewState } from '../lib/useHistoryView'
import StudioReport, { Empty } from './StudioReport'
import { localTime, reportTabs, show, studioAccessKey } from './presentation'
import { DeskCoverage, DeskFilters, DeskReportHeader, FixtureTrack, ReportSignals } from './StudioMatchDesk'
import BlurFade from './vendor/BlurFade'
import './studio.css'
import './studio-desk.css'

const StudioAdmin = lazy(() => import('./StudioAdmin'))
const cachedResources = new Map()
const defaultFilters = { limit: '20', format: '', gender: '', competition: '', season: '', from: '', to: '' }
const sectionIcons = { Overview: LayoutGrid, Pitch: Crosshair, Teams: UsersRound, Players: UserRound, Matchups: GitCompareArrows, Weather: CloudSun, 'Expert Analysis': Sparkles }
const fixtureViews = [['upcoming', 'Upcoming', CalendarDays], ['live', 'Live', Activity], ['recent', 'Recent', History], ['archive', 'Archive', Archive]]
const emptyFixtureFilters = { format: '', league: '' }
const reportViews = reportTabs.map(section => [section, section, sectionIcons[section]])

function useStudioData(path, access, refreshMs = 0) {
  const [revision, setRevision] = useState(0)
  const key = access + path
  const [state, setState] = useState({ key, loading: true, data: cachedResources.get(key) || null, error: null })

  useEffect(() => {
    if (!path || !refreshMs) return
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') setRevision(value => value + 1)
    }, refreshMs)
    return () => clearInterval(timer)
  }, [path, refreshMs])

  useEffect(() => {
    if (!path) return
    const controller = new AbortController()
    setState({ key, loading: true, data: cachedResources.get(key) || null, error: null })
    studioRequest(path, { access, signal: controller.signal, timeoutMs: 18000 }).then(data => {
      if (controller.signal.aborted) return
      if (data.status !== 'pending') {
        cachedResources.delete(key)
        cachedResources.set(key, data)
        if (cachedResources.size > 24) cachedResources.delete(cachedResources.keys().next().value)
      }
      setState({ key, data, error: null, loading: false })
    }).catch(error => {
      if (controller.signal.aborted) return
      setState({ key, data: cachedResources.get(key) || null, error, loading: false })
    })
    return () => controller.abort()
  }, [key, path, access, revision])

  return {
    ...(state.key === key ? state : { data: cachedResources.get(key) || null, error: null, loading: true }),
    retry: () => setRevision(n => n + 1),
  }
}

function Failure({ error, retry, cached }) {
  return <div className="studio-message studio-message-error" role="alert">
    <span>{cached ? 'Showing the last loaded report. ' : ''}{error.detail || 'Studio could not load this information.'}</span>
    <button type="button" className="studio-button" onClick={retry}><RefreshCw size={14} /> Retry</button>
  </div>
}

function Loading({ label }) {
  return <div className="studio-loading" data-history-loading role="status"><span>{label}</span><div /><div /><div /></div>
}

function StudioSidebar({ label, items, active, onSelect }) {
  return <nav aria-label={label} className="studio-side-tabs">
    <p>{label}</p>
    {items.map(([key, name, Icon]) => <button key={key} type="button" aria-pressed={key === active} onClick={() => onSelect(key)}>
      <Icon size={16} aria-hidden="true" /><span>{name}</span><ChevronRight size={14} aria-hidden="true" />
    </button>)}
  </nav>
}

function revealSection(ref) {
  const section = ref.current
  if (!section) return
  const main = section.closest('.site-main')
  const top = main ? main.getBoundingClientRect().top + parseFloat(getComputedStyle(main).paddingTop) : 0
  if (section.getBoundingClientRect().top < top) section.scrollIntoView({ block: 'start' })
}

function StudioHome({ access }) {
  const [view, setView] = useHistoryViewState('studio-fixture-view', 'upcoming')
  const [search, setSearch] = useHistoryViewState('studio-fixture-search', '')
  const [filtersByView, setFiltersByView] = useHistoryViewState('studio-fixture-filters-by-view', {})
  const [filtersOpen, setFiltersOpen] = useHistoryViewState('studio-fixture-filters-open', false)
  const fixtureSection = useRef(null)
  const filters = filtersByView[view] || emptyFixtureFilters
  const setFilters = next => setFiltersByView(previous => ({ ...previous, [view]: next }))
  const query = useDebouncedValue(search.trim(), 250)
  const archive = view === 'archive'
  const scheduleView = view === 'upcoming' || view === 'live'
  const schedule = useStudioData(scheduleView ? '/matches?view=upcoming' : null, access, 120000)
  const archiveState = useStudioData(scheduleView ? null : '/matches?' + new URLSearchParams({ view, ...(archive && query ? { q: query } : {}) }), access)
  const fixtureState = scheduleView ? schedule : archiveState
  const coverage = useStudioData(archive ? '/coverage' : null, access)
  const byView = fixtureState.data?.fixtures || []
  const all = scheduleView ? byView.filter(match => (match.status === 'live') === (view === 'live')) : byView
  const fixtures = all.filter(match =>
    (!filters.format || match.format === filters.format) && (!filters.league || match.competition === filters.league)
    && (archive || [match.teamA, match.teamB, match.venue, match.competition].join(' ').toLowerCase().includes(search.trim().toLowerCase())))
  const sorted = scheduleView ? [...fixtures].sort((left, right) => Date.parse(left.startAt) - Date.parse(right.startAt)) : fixtures
  const options = {
    formats: [...new Set(all.map(match => match.format).filter(Boolean))].sort(),
    leagues: [...new Set(all.map(match => match.competition).filter(Boolean))].sort(),
  }
  const hasFilters = search.trim() || filters.format || filters.league
  const waitingForSearch = archive && query !== search.trim()
  const clearFilters = () => {
    setFilters(emptyFixtureFilters)
    setSearch('')
  }
  const viewHeading = { upcoming: 'Upcoming fixtures', live: 'Live matches', recent: 'Recent results', archive: 'Match archive' }[view]

  if ([fixtureState.error?.code, coverage.error?.code].includes('STUDIO_LAUNCH_REQUIRED')) return <Navigate to="/" replace />

  return <div className="studio-desk-home">
    <div className="studio-desk-layout" ref={fixtureSection}>
      <aside className="studio-navigation">
        <StudioSidebar label="Fixture views" items={fixtureViews} active={view} onSelect={key => {
          if (view === key) return
          setView(key)
          requestAnimationFrame(() => revealSection(fixtureSection))
        }} />
      </aside>
      <section className="studio-stack studio-fixture-content" aria-labelledby="studio-fixtures-heading">
        <div className="studio-fixtures-title">
          <h1 id="studio-fixtures-heading">{viewHeading}</h1>
          {!waitingForSearch && fixtureState.data && <span>{show(sorted.length)} {archive ? 'shown' : sorted.length === 1 ? 'match' : 'matches'}</span>}
        </div>
        <DeskFilters filters={filters} setFilters={setFilters} options={options} search={search} setSearch={setSearch} archive={archive} open={filtersOpen} setOpen={setFiltersOpen} />
        {fixtureState.error && <Failure error={fixtureState.error} retry={fixtureState.retry} cached={Boolean(fixtureState.data)} />}
        {waitingForSearch || fixtureState.loading && !fixtureState.data ? <Loading label={archive && search ? 'Searching archive…' : 'Loading fixtures…'} /> : sorted.length ?
          <FixtureTrack fixtures={sorted} /> :
          <div className="studio-panel studio-fixture-empty">
            {hasFilters ? <Search size={22} aria-hidden="true" /> : <CalendarDays size={22} aria-hidden="true" />}
            <Empty>{hasFilters ? 'No fixtures match this search.' : { upcoming: 'No upcoming fixtures are available yet.', live: 'No matches are live right now.', recent: 'No recent results are available yet.', archive: 'No archived matches are available yet.' }[view]}</Empty>
            {hasFilters ? <button type="button" className="studio-button" onClick={clearFilters}>Clear search and filters</button>
              : view === 'live' && <button type="button" className="studio-button" onClick={() => setView('upcoming')}>See upcoming fixtures</button>}
          </div>}
        {archive && <DeskCoverage coverage={coverage.data} />}
      </section>
    </div>
  </div>
}

function ReportFilters({ onApply, busy }) {
  const [draft, setDraft] = useHistoryViewState('studio-report-filter-draft', defaultFilters)
  const [open, setOpen] = useHistoryViewState('studio-report-filters-open', false)
  const set = key => e => setDraft(old => ({ ...old, [key]: e.target.value }))
  return <details className="studio-filter-panel" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><Settings2 size={16} /> Historical filters <ChevronDown size={15} className="studio-filter-chevron" /></summary>
    <form className="studio-form-grid" onSubmit={e => {
      e.preventDefault()
      onApply(draft)
    }}>
      <label>Sample size <select value={draft.limit} onChange={set('limit')}>
        {[5, 10, 20, 50].map(limit => <option value={limit} key={limit}>Last {limit}</option>)}
      </select></label>
      <label>Format <select value={draft.format} onChange={set('format')}><option value="">Fixture format</option><option>T20</option><option>T20I</option></select></label>
      <label>Gender <select value={draft.gender} onChange={set('gender')}><option value="">Fixture gender</option><option value="male">Men</option><option value="female">Women</option></select></label>
      <label>Competition <input value={draft.competition} onChange={set('competition')} /></label>
      <label>Season <input value={draft.season} onChange={set('season')} /></label>
      <label>From <input type="date" value={draft.from} onChange={set('from')} /></label>
      <label>Through <input type="date" value={draft.to} onChange={set('to')} /></label>
      <div className="studio-filter-actions">
        <button className="studio-button studio-primary" type="submit" disabled={busy}>Apply</button>
        <button className="studio-button" type="button" onClick={() => { setDraft(defaultFilters); onApply(null) }}>Reset</button>
      </div>
    </form>
  </details>
}

function StudioBackLink({ className, children, onClick }) {
  const { state } = useLocation()
  const navigate = useNavigate()
  return <Link to="/studio" className={className} onClick={event => {
    if (event.button !== 0 || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return
    onClick?.()
    if (state?.fromStudioList) {
      event.preventDefault()
      navigate(-1)
    }
  }}>{children}</Link>
}

function MatchReport({ access, matchId }) {
  const { state } = useLocation()
  const [tab, setTab] = useHistoryViewState('studio-report-tab', 'Overview')
  const [language, setLanguage] = useHistoryViewState('studio-report-language', 'en')
  const [filters, setFilters] = useHistoryViewState('studio-report-filters', null)
  const [notesOpen, setNotesOpen] = useHistoryViewState('studio-report-notes-open', false)
  const [lastReport, setLastReport] = useState(null)
  const contentStart = useRef(null)
  const reportContent = useRef(null)
  const query = useMemo(() => filters ? '?' + new URLSearchParams(Object.entries(filters).filter(([, value]) => value)).toString() : '', [filters])
  const resource = useStudioData('/matches/' + encodeURIComponent(matchId) + '/report' + query, access, matchId.startsWith('history-') ? 0 : 120000)
  useEffect(() => {
    if (resource.data) setLastReport(resource.data)
  }, [resource.data])
  const report = resource.data || lastReport
  const fixture = state?.fixture?.id === matchId ? state.fixture : null
  const match = report?.match ? { ...fixture, ...report.match } : fixture
  if (resource.error?.code === 'STUDIO_LAUNCH_REQUIRED') return <Navigate to="/" replace />

  const selectTab = (section, fromOverview = false) => {
    if (section === tab) return
    setTab(section)
    requestAnimationFrame(() => {
      revealSection(contentStart)
      if (fromOverview) reportContent.current?.focus({ preventScroll: true })
    })
  }

  const hasTabs = report && report.status !== 'pending'
  return <div className="studio-stack studio-report">
    <div className="studio-report-toolbar">
      <StudioBackLink className="studio-back"><ArrowLeft size={15} /> Back to matches</StudioBackLink>
      {hasTabs && <ReportFilters onApply={setFilters} busy={resource.loading} />}
    </div>
    {resource.error && <Failure error={resource.error} retry={resource.retry} cached={Boolean(report)} />}
    {match && <DeskReportHeader match={match} report={report} />}
    <div className={`studio-report-layout${hasTabs ? ' has-rail' : ''}`} ref={contentStart}>
      {hasTabs && <aside className="studio-navigation"><StudioSidebar label="Report sections" items={reportViews} active={tab} onSelect={selectTab} /></aside>}
      <div className="studio-stack studio-report-content" ref={reportContent} tabIndex={-1}>
        {hasTabs && tab === 'Overview' && <ReportSignals report={report} selectTab={section => selectTab(section, true)} />}
        {resource.loading && !report && <Loading label="Loading match report…" />}
        {report && <>
          <BlurFade key={tab} aria-busy={resource.loading && !resource.data}>
            <StudioReport report={report} tab={tab} language={language} setLanguage={setLanguage} access={access} />
          </BlurFade>
          {hasTabs && <div className="studio-report-status">
            {report.coverage.count > 0 && <span><strong>{show(report.coverage.count)}</strong> covered matches {report.dataThrough && <>· through {report.dataThrough}</>}</span>}
            {report.generatedAt && <span className="studio-report-updated">Updated {localTime(report.generatedAt)}</span>}
            {report.stale && <span className="studio-tag">Fixture inputs changed</span>}
          </div>}
          {!!report.warnings?.length && <details className="studio-notes" open={notesOpen} onToggle={event => setNotesOpen(event.currentTarget.open)}><summary>Coverage notes ({report.warnings.length})</summary><ul>{report.warnings.map(w => <li key={w}>{w}</li>)}</ul></details>}
          {!!report.sources?.length && <footer className="studio-sources"><strong>Sources</strong>{report.sources.map(source => (
            <span key={source.name}><a href={source.url} target="_blank" rel="noreferrer">{source.name}</a>{source.license && <> · <a href={source.license} target="_blank" rel="noreferrer">License</a></>}</span>
          ))}</footer>}
        </>}
      </div>
    </div>
  </div>
}

function Workspace({ access, user, matchId }) {
  const [adminOpen, setAdminOpen] = useHistoryViewState('studio-admin-open', false)
  const admin = ['admin', 'superadmin'].includes(user?.role)
  return <div className="studio">
    <header className="studio-header studio-desk-top">
      {matchId || adminOpen
        ? <StudioBackLink className="studio-desk-wordmark" onClick={() => setAdminOpen(false)}><span><ChartNoAxesCombined size={17} /></span> CricEdge Studio</StudioBackLink>
        : <div className="studio-desk-wordmark"><span><ChartNoAxesCombined size={17} /></span> CricEdge Studio</div>}
      <div className="studio-actions">
        {admin && <button className="studio-button" aria-pressed={adminOpen} onClick={() => setAdminOpen(open => !open)}>
          <Settings2 size={16} /> {adminOpen ? 'Back to research' : 'Studio admin'}
        </button>}
        <Link to="/" className="studio-button studio-exit"><ArrowLeft size={15} /> CricEdge</Link>
      </div>
    </header>
    {adminOpen && admin ? <Suspense fallback={<Loading label="Loading Studio admin…" />}><StudioAdmin access={access} matchId={matchId} /></Suspense>
      : matchId ? <MatchReport key={matchId} access={access} matchId={matchId} /> : <StudioHome access={access} />}
  </div>
}

export default function StudioPage() {
  const { authReady, isLoggedIn, user } = useOutletContext() || {}
  const { matchId } = useParams()
  let access = null
  try { access = sessionStorage.getItem(studioAccessKey) } catch { /* Storage is unavailable. */ }
  if (!access || (authReady && !isLoggedIn)) return <Navigate to="/" replace />
  if (!authReady || !user) return <section className="studio"><Loading label="Checking your CricEdge session…" /></section>
  return <Workspace access={access} user={user} matchId={matchId} />
}

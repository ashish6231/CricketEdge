import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useOutletContext, useSearchParams } from 'react-router-dom'
import { Activity, ArrowLeft, BarChart3, ChevronRight, Coins, Layers3, LoaderCircle, Radar, RefreshCw, Trophy } from 'lucide-react'
import { getPolymarketMatches, getPolymarketSports } from '../api'
import { useMarketBranding } from '../lib/marketBranding'
import LeagueSidebar from '../components/LeagueSidebar'
import SportHubHeader from '../components/SportHubHeader'
import LoginRequiredGate from '../components/LoginRequiredGate'
import SubscriptionRequiredGate from '../components/SubscriptionRequiredGate'
import PolymarketMarkets from '../components/PolymarketMarkets'
import { boardReplay, usePrematch } from '../utils/usePolymarketPrematch'
import { Study } from '../components/PolymarketPrematch'
import { money, percent, price, stamp, title, coversView, tossCoverageMessage, teamIndex, signalLabels, skipLabels } from '../utils/polymarketDisplay'
import './PolymarketPage.css'

const isLive = match => match.state === 'live'
const matchLabel = match => match.teams.join(' vs ')
const VIEWS = [
  { key: 'match', label: 'Match', icon: Activity },
  { key: 'toss', label: 'Toss', icon: Coins },
  { key: 'session', label: 'Session', icon: BarChart3 },
  { key: 'other', label: 'Other markets', icon: Layers3 },
]

function Notice({ message, retry }) {
  const brand = useMarketBranding()
  return <div className="poly-notice" role="alert">{brand.message(message)}
    {retry && <button type="button" onClick={retry}>Retry</button>}
  </div>
}

function CricketFixturePick({ match, preview }) {
  const anchor = useRef(null)
  const [visible, setVisible] = useState(false)
  // Request histories only for visible fixtures missing from the archived board.
  useEffect(() => {
    if (preview || visible || !anchor.current) return
    if (typeof IntersectionObserver === 'undefined') { setVisible(true); return }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setVisible(true)
    })
    observer.observe(anchor.current)
    return () => observer.disconnect()
  }, [preview, visible])
  const fetchHistory = visible && !preview
  const markets = useMemo(() => {
    if (!fetchHistory) return []
    if (!match.binary) return [{ id: match.outcomes[0].marketId, kind: 'match', runners: match.outcomes }]
    return match.outcomes.map(row => ({
      id: row.marketId, kind: 'match', contract: row.name, runners: [{ name: 'Yes' }, { name: 'No' }],
    }))
  }, [fetchHistory, match.binary, match.outcomes])
  const history = usePrematch('cricket', { summary: match, markets }, 'match')
  const pre = preview || history.replay
  const current = (preview?.opening || history.opening)?.findLast(item => !item.provisional)
  const pick = current?.pick || pre?.pick
  const { winner } = match.analysis
  return <>
    <span ref={anchor}>{current?.pick ? '+' + current.seconds / 60 + ' min' : 'Pre-match'} <b>{pick ||
      (history.error ? 'View analysis' : !pre ? 'Reading trades…' : skipLabels[pre.issue] || 'No pick')}</b>
      {current?.pick && pre?.pick && pick !== pre.pick && <span> · Changed</span>}
      {current && !current.pick && <span> · No +{current.seconds / 60} update</span>}
      {!current?.pick && (pre?.band || pre?.signal?.band) && <span> · {signalLabels[pre.band || pre.signal.band]}</span>}
    </span>
    {pick && winner && <strong>{winner === pick ? 'Hit' : 'Miss'}</strong>}
  </>
}

export function PolymarketFixture({ match, view, sport, onOpen }) {
  const market = view === 'match' ? match : view === 'toss' ? match.toss : null
  const lines = view === 'session' ? match.sessions : match.other
  const { pick, winner } = market?.analysis || {}
  const preview = view === 'match' && match.state === 'finished' ? boardReplay(sport, match) : null
  const timed = sport === 'cricket' && view === 'match' && match.outcomes.length > 0 && match.state !== 'upcoming'
  const label = VIEWS.find(item => item.key === view).label
  const state = match.state === 'finished' ? 'completed' : match.state
  const rows = market?.outcomes.length ? market.outcomes.map(selection => ({
    name: selection.name, index: teamIndex(selection, match.teams), selection,
  })) : match.teams.map((name, index) => ({ name, index }))
  return (
    <button type="button" className="match-card fc-card poly-fixture" onClick={onOpen}>
      <div className="fc-head">
        <div className="fc-meta">
          <span className="match-league">{match.league}</span>
          <span className="match-schedule">{stamp(match.start)}</span>
        </div>
        <span className={'match-status is-' + state}>{title(state)}</span>
      </div>
      <div className="fc-rows">
        {rows.map(({ name, index, selection }) => <div key={name} className="fc-row">
          <div className="fc-team">
            <i className={'fc-dot poly-team-' + index} aria-hidden="true" />
            <strong className="fc-name">{name}</strong>
            {selection?.probability != null && <span className="fc-score">{percent(selection.probability)} implied</span>}
          </div>
          {market && <span className="fc-odds" title={label + ' odds'}>{winner ? name === winner ? 'Won' : '—' : price(selection?.odds)}</span>}
        </div>)}
      </div>
      {match.score && view === 'match' && <span className="poly-score">{match.score}</span>}
      {market ? <>
        {rows.every(r => r.selection?.probability != null) && <div className="match-flow" aria-hidden="true">
          {rows.map(row => <span key={row.name} className={'poly-team-' + row.index} style={{ width: row.selection.probability + '%' }} />)}
        </div>}
        <span className="poly-fixture-pick"><Trophy size={13} />
          {timed ? <CricketFixturePick match={match} preview={preview} /> : winner || state === 'completed' ? <>
            <span>{view === 'toss' ? 'Pre-toss' : 'Pre-match'} <b>{preview ? preview.pick || skipLabels[preview.issue] || 'No pick' : 'View analysis'}</b></span>
            {preview?.pick && winner && <strong>{preview.pick === winner ? 'Hit' : 'Miss'}</strong>}
          </> : <>
            <span>Market favourite <b>{pick || 'No clear pick'}</b></span>
            {pick && <strong>{percent(market.analysis.probability)}</strong>}
          </>}
        </span>
      </> : <span className="poly-fixture-pick">{lines.slice(0, 2).join(' · ')}{lines.length > 2 && ' +' + (lines.length - 2)}</span>}
      <div className="match-card-bottom fc-foot">
        <span className="fc-foot-left">{market ? market.matched == null ? 'Volume pending' : money(market.matched) + (market.partial ? '+ volume' : ' volume')
          : lines.length + (view === 'session' ? ' lines' : ' markets')}</span>
        <span className="fc-foot-right"><span className="fc-open-txt">View {view === 'other' ? 'markets' : view}</span><ChevronRight size={14} /></span>
      </div>
    </button>
  )
}

function MatchData({ sport, id, view, checkedAt }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let current = true
    setError('')
    getPolymarketMatches(sport, id).then(item => {
      if (current) setData(item)
    }).catch(e => { if (current) setError(e.detail || 'Could not load markets.') })
    return () => { current = false }
  }, [sport, id, attempt, checkedAt])
  if (error) return <Notice message={error} retry={() => setAttempt(a => a + 1)} />
  if (!data) return <div className="poly-empty" role="status">Loading markets…</div>
  return <PolymarketMarkets data={data} sport={sport} view={view} key={view} />
}
function byLeague(matches) {
  const groups = Object.create(null)
  for (const match of matches) (groups[match.league] ??= []).push(match)
  return groups
}

function Board({ sports, sport, onSport }) {
  const { mobileMenu, setMobileMenu } = useOutletContext()
  const { label, source } = useMarketBranding()
  const [result, setResult] = useState(null)
  const [error, setError] = useState(null)
  const [pending, setPending] = useState(true)
  const [attempt, setAttempt] = useState(0)
  const [league, setLeague] = useState('ALL')
  const [leagueQuery, setLeagueQuery] = useState('')
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('all')
  const [params, setParams] = useSearchParams()
  const scroll = useRef(null)
  const returnScroll = useRef(0)
  const refresh = () => setAttempt(a => a + 1)
  useEffect(() => {
    let current = true
    setPending(true)
    setError(null)
    getPolymarketMatches(sport).then(data => {
      if (current) setResult(data)
    }).catch(e => {
      if (!current) return
      if (e.status === 401 || e.status === 403) setResult(null)
      setError(e)
    }).finally(() => { if (current) setPending(false) })
    return () => { current = false }
  }, [sport, attempt])

  useEffect(() => {
    if (!result || pending) return
    const refreshVisible = () => {
      if (!document.hidden && Date.now() - result.checkedAt >= 25000) setAttempt(a => a + 1)
    }
    const timer = setInterval(refreshVisible, 30000)
    document.addEventListener('visibilitychange', refreshVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refreshVisible)
    }
  }, [result, pending])

  const matches = useMemo(() => {
    const rank = { live: 0, upcoming: 1, finished: 2 }
    return [...(result?.matches || [])].sort((a, b) =>
      rank[a.state] - rank[b.state] || (a.state === 'finished' ? -1 : 1) * (Date.parse(a.start) - Date.parse(b.start)))
  }, [result])
  const id = params.get('match')
  const selected = matches.find(m => m.id === id)
  const tabs = VIEWS.filter(tab => sport === 'cricket' || tab.key === 'match' || matches.some(m => coversView(m, tab.key)))
  const view = tabs.find(tab => tab.key === params.get('view'))?.key || 'match'
  const activeMatches = matches.filter(m => coversView(m, view))
  const groups = byLeague(activeMatches)
  const active = groups[league] ? league : 'ALL'
  const term = search.toLowerCase().trim()
  const filtered = (term ? activeMatches : groups[active] || activeMatches).filter(m =>
    (matchLabel(m) + ' ' + m.league).toLowerCase().includes(term))
  const visible = filtered.filter(m => status === 'all' || m.state === (status === 'completed' ? 'finished' : status))
  const tossMessage = sport === 'cricket' && view === 'toss' && !term && active === 'ALL'
    && !error && !result?.warnings.length && tossCoverageMessage(matches, status)
  const navigateView = (next, match) => {
    if (!id && match) returnScroll.current = scroll.current?.scrollTop || 0
    setParams({ sport, view: next, ...(match ? { match } : {}) })
  }
  useEffect(() => {
    scroll.current?.scrollTo(0, id ? 0 : returnScroll.current)
    if (!id) returnScroll.current = 0
  }, [id, view])
  const chooseLeague = name => {
    setLeague(name)
    setSearch('')
    setStatus('all')
    returnScroll.current = 0
    if (id) navigateView(view)
    else scroll.current?.scrollTo(0, 0)
  }
  const selectView = next => {
    if (!id) chooseLeague('ALL')
    navigateView(next, id)
  }

  return (
    <div className="sports-workspace flex overflow-hidden">
      <LeagueSidebar title={title(sport) + ' leagues'} ariaLabel={label + ' leagues'} icon={Radar}
        competitions={groups} selectedComp={active} allMatchesCount={activeMatches.length} hasSearch={Boolean(term)}
        liveCount={activeMatches.filter(isLive).length} isLiveMatch={isLive} onSelect={chooseLeague}
        leagueQuery={leagueQuery} onLeagueQueryChange={setLeagueQuery} loading={pending && !result}
        drawerOpen={Boolean(mobileMenu)} onCloseDrawer={() => setMobileMenu(false)} />
      <div className="sports-content poly-page flex-1 overflow-y-auto" ref={scroll}>
        <div className="poly-inner">
          <header className="poly-header">
            <div>
              <div className="poly-brand"><h1>{label}</h1>
                <select aria-label="Sport" value={sport} onChange={event => onSport(event.target.value)}>
                  {sports.map(item => <option key={item} value={item}>{title(item)}</option>)}
                </select>
              </div>
              <p>Active &amp; recent markets · USD</p>
            </div>
            <div className="poly-refresh">
              {result && <small>Checked {stamp(result.checkedAt, true)}</small>}
              <button type="button" disabled={pending} onClick={refresh}><RefreshCw size={15} className={pending ? 'animate-spin' : ''} /> Refresh</button>
            </div>
          </header>
          <div className="poly-toolbar">
            {id && <button className="match-detail-back" type="button" onClick={() => navigateView(view)}><ArrowLeft size={14} /> Back</button>}
            <div className="poly-switch" role="group" aria-label={label + ' by type'}>
              {tabs.map(({ key, label, icon: Icon }) => (
                <button key={key} type="button" aria-pressed={key === view} onClick={() => selectView(key)}>
                  <Icon size={16} /><span>{label}</span>
                  {!id && <small>{matches.filter(m => coversView(m, key)).length}</small>}
                </button>
              ))}
            </div>
          </div>
          {error && <Notice message={(result ? 'Showing the previous snapshot. ' : '') + (error.detail || 'Could not load matches.')} retry={refresh} />}
          {result?.warnings.map(warning => <Notice key={warning} message={warning} />)}
          {pending && !result && <div className="poly-empty" role="status"><LoaderCircle className="animate-spin" /> Loading {title(sport)} markets…</div>}
          {result && (id ? selected
            ? <MatchData key={id} checkedAt={result.checkedAt} sport={sport} id={id} view={view} />
            : <Notice message={`This fixture is no longer in the ${source || 'market'} feed.`} />
            : <>
              {view === 'match' && <Study sport={sport} />}
              <SportHubHeader title={source ? source + ' ' + title(view) : title(view) + ' markets'} description="Market odds and volume"
                league={active} total={filtered.length} live={filtered.filter(isLive).length}
                upcoming={filtered.filter(m => m.state === 'upcoming').length} completed={filtered.filter(m => m.state === 'finished').length}
                search={search} onSearch={setSearch} status={status} onStatus={setStatus}
                onOpenLeagues={() => { if (window.innerWidth < 768) setMobileMenu(true); else document.querySelector('.league-sidebar input')?.focus() }} />
              {tossMessage && <div className="poly-toss-coverage" role="status">
                <span>{tossMessage}</span>
                <Link to="/toss">Check CricEdge Toss <ChevronRight size={14} /></Link>
              </div>}
              {visible.length > 0 ? <div className="fixture-grid match-grid">
                {visible.map(match => <PolymarketFixture match={match} sport={sport} view={view} key={match.id} onOpen={() => navigateView(view, match.id)} />)}
              </div> : !tossMessage && <div className="poly-empty">{activeMatches.length
                ? <>No fixtures match these filters.<button onClick={() => chooseLeague('ALL')}>Clear filters</button></>
                : 'No ' + (view === 'other' ? 'additional' : view) + ' markets are available for this sport right now.'}</div>}
            </>)}
        </div>
      </div>
    </div>
  )
}

export default function PolymarketPage() {
  const { authReady, isLoggedIn } = useOutletContext()
  const { label, source } = useMarketBranding()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const [catalog, setCatalog] = useState(null)
  const [error, setError] = useState(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!authReady || !isLoggedIn) return
    let current = true
    getPolymarketSports().then(data => { if (current) setCatalog(data) })
      .catch(e => { if (current) setError(e) })
    return () => { current = false }
  }, [authReady, isLoggedIn, attempt])
  if (authReady && (!isLoggedIn || error?.status === 401)) return <LoginRequiredGate description="Sign in to view markets and match analysis." />
  if (error?.code === 'SUBSCRIPTION_REQUIRED') return <SubscriptionRequiredGate featureLabel={source || 'market'} onBack={() => navigate('/')} />
  if (error) return <Notice message={error.detail} retry={() => { setError(null); setAttempt(a => a + 1) }} />
  if (!authReady || !catalog) return <div className="poly-empty" role="status">Loading {label}…</div>
  const requested = params.get('sport')
  const sport = catalog.sports.includes(requested) ? requested : catalog.sports.includes('cricket') ? 'cricket' : catalog.sports[0]
  return <Board key={sport} {...catalog} sport={sport} onSport={sport => setParams({ sport })} />
}

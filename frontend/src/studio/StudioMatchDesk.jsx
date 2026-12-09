import { useState } from 'react'
import { ArrowUpRight, ChevronDown, Clock3, CloudSun, Database, MapPin, Search, Settings2, Sparkles, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { resolveCrexScores } from '../utils/crexScore'
import { localTime, show } from './presentation'
import teamLogos from './teamLogos.json'

const zone = 'Asia/Kolkata'
const dateLabel = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: zone })
const monthLabel = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: zone })
const timeLabel = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: zone })
const dayKey = new Intl.DateTimeFormat('en-CA', { dateStyle: 'short', timeZone: zone })
const jerseyColors = ['mint', 'blue', 'gold', 'violet', 'rose']

const safeDate = date => date && Number.isFinite(Date.parse(date)) ? new Date(date) : null
const todayKey = () => dayKey.format(new Date())
const matchDay = date => safeDate(date) ? dayKey.format(new Date(date)) : ''
const matchClock = date => safeDate(date) ? timeLabel.format(new Date(date)) : 'Time pending'
const matchDate = date => safeDate(date) ? dateLabel.format(new Date(date)) : 'Date pending'
const reportPath = id => '/studio/matches/' + encodeURIComponent(id)

const teamSlug = name => name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const logoAliases = {
  'central-stags': 'central-districts',
  'sharjah-warriors': 'sharjah-warriorz',
  auckland: 'auckland-aces',
  canterbury: 'canterbury-kings',
  otago: 'otago-volts',
  wellington: 'wellington-firebirds',
  england: 'england-under-19s',
  pakistan: 'pakistan-under-19s',
  'west-indies': 'west-indies-women',
  'melbourne-renegades': 'melbourne-renegades-women',
  'adelaide-strikers': 'adelaide-strikers-women',
  'brisbane-heat': 'brisbane-heat-women',
  'hobart-hurricanes': 'hobart-hurricanes-women',
  'melbourne-stars': 'melbourne-stars-women',
  'perth-scorchers': 'perth-scorchers-women',
  'sydney-sixers': 'sydney-sixers-women',
  'sydney-thunder': 'sydney-thunder-women',
}

function getTeamLogo(name) {
  const key = teamSlug(name).replace(/-w$/, '-women').replace(/-u19$/, '-under-19s')
  return teamLogos[key] || teamLogos[logoAliases[key]]
}

export function TeamBadge({ name, className = '' }) {
  const [failedLogo, setFailedLogo] = useState(null)
  const initials = name.trim().split(/\s+/).slice(0, 3).map(part => part[0]).join('').toUpperCase()
  const color = jerseyColors[[...name].reduce((code, letter) => code + letter.codePointAt(0), 0) % jerseyColors.length]
  const logo = getTeamLogo(name)
  const showLogo = logo && failedLogo !== logo
  return <span aria-hidden="true" className={`studio-team-badge studio-team-${color}${showLogo ? ' has-logo' : ''} ${className}`}>
    {showLogo ? <img src={`/studio/team-logos/${logo}.webp`} alt="" decoding="async" loading="lazy" onError={() => setFailedLogo(logo)} /> : initials}
  </span>
}

function PhasePill({ status }) {
  const phase = { live: 'Live', scheduled: 'Upcoming', completed: 'Final', postponed: 'Postponed', cancelled: 'Cancelled' }[status] || status
  return <span className={`studio-phase studio-phase-${status}`}><i aria-hidden="true" />{phase}</span>
}

function resultText(match) {
  return match.resultText || (match.winner ? `${match.winner} won${match.method ? ` (${match.method})` : ''}`
    : ({ tie: 'Match tied', 'no result': 'No result' })[match.result])
}

function Matchup({ match, heading: Heading = 'div', ...props }) {
  const { team1Score, team2Score } = resolveCrexScores(match.crex, match.teamA, match.teamB)
  const teams = [[match.teamA, team1Score], [match.teamB, team2Score]]
  return <Heading {...props} className="studio-desk-fixture-matchup">
    {teams.map(([team, liveScore], index) => {
      const innings = match.scores?.filter(score => score.team === team) || []
      return <span key={team} className={`studio-desk-team studio-desk-team-${index}`}>
        <TeamBadge name={team} />
        <span className="studio-desk-team-info">
          <strong>{team}</strong>
          {innings.length > 0 ? <span className="studio-fixture-innings">{innings.map((score, inningsIndex) => (
            <span className="studio-fixture-score" key={inningsIndex}>{score.runs}/{score.wickets} {Number.isFinite(score.balls) && <small>({Math.floor(score.balls / 6)}.{score.balls % 6} ov)</small>}</span>
          ))}</span> : liveScore && <span className="studio-fixture-score">{liveScore}</span>}
        </span>
      </span>
    })}
    <span className="studio-fixture-versus" aria-hidden="true">VS</span>
  </Heading>
}

export function DeskReportHeader({ match, report }) {
  const archived = match.id?.startsWith('history-')
  const result = resultText(match)
  return <section className={`studio-report-hero studio-fixture-${match.status}`} aria-labelledby="studio-report-title">
    <div className="studio-desk-fixture-top">
      <PhasePill status={match.status} />
      <span className="studio-desk-league">{match.competition || 'Cricket'}</span>
      {match.format && <span className="studio-desk-format">{match.format}</span>}
    </div>
    <Matchup heading="h1" id="studio-report-title" match={match} aria-label={`${match.teamA} vs ${match.teamB}`} />
    <div className="studio-fixture-detail">
      {result && <strong className="studio-fixture-result">{result}</strong>}
      <div className="studio-fixture-meta">
        <time dateTime={match.startAt}><Clock3 size={14} aria-hidden="true" />{archived ? matchDate(match.startAt) : localTime(match.startAt)}</time>
        {match.venue && <span><MapPin size={14} aria-hidden="true" />{match.venue}</span>}
        {report?.status === 'partial' && <span className="studio-desk-format">Partial coverage</span>}
      </div>
    </div>
  </section>
}

function FixtureCard({ match }) {
  const result = resultText(match)
  return <Link to={reportPath(match.id)} state={{ fromStudioList: true, fixture: match }} className={`studio-desk-fixture studio-fixture-${match.status}`} aria-label={`Match analysis: ${match.teamA} versus ${match.teamB}`}>
    <div className="studio-desk-fixture-top">
      <PhasePill status={match.status} />
      <span className="studio-desk-league">{match.competition || 'Cricket'}</span>
      {match.format && <span className="studio-desk-format">{match.format}</span>}
    </div>
    <Matchup match={match} />
    <div className="studio-fixture-detail">
      <div>
        {result && <strong className="studio-fixture-result">{result}</strong>}
        <div className="studio-fixture-meta">
          <time dateTime={match.startAt}><Clock3 size={13} aria-hidden="true" />{match.status === 'completed' ? matchDate(match.startAt) : `${matchClock(match.startAt)} IST`}</time>
          {match.venue && <span><MapPin size={13} aria-hidden="true" />{match.venue}</span>}
        </div>
      </div>
      <ArrowUpRight className="studio-desk-fixture-cta" size={16} aria-hidden="true" />
    </div>
  </Link>
}

export function FixtureTrack({ fixtures }) {
  const groups = new Map()
  const today = todayKey()
  for (const match of fixtures) {
    const date = safeDate(match.startAt)
    const key = match.status === 'live' ? 'In play' : match.status === 'completed' && date ? monthLabel.format(date)
      : matchDay(match.startAt) === today ? 'Today' : matchDate(match.startAt)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(match)
  }
  return <div className="studio-desk-track">
    {[...groups].map(([key, matches]) => (
      <section key={key} className="studio-desk-group">
        <h3><span>{key}</span>
          <small>{matches.length} {matches.length === 1 ? 'match' : 'matches'}</small>
        </h3>
        <div className="studio-fixture-grid">
          {matches.map(match => <FixtureCard key={match.id} match={match} />)}
        </div>
      </section>
    ))}
  </div>
}

export function DeskCoverage({ coverage }) {
  const archiveTotal = coverage?.groups?.reduce((count, group) => count + group.count, 0) || 0
  if (!archiveTotal) return null
  return <details className="studio-notes studio-desk-coverage">
    <summary><Database size={15} aria-hidden="true" /> Historical coverage <span>{show(archiveTotal)} matches</span></summary>
    <ul>{coverage.groups.map(group => <li key={group.format + group.gender}>
      <span>{group.format} · {group.gender === 'male' ? 'Men' : 'Women'}</span><b>{show(group.count)}</b>
    </li>)}</ul>
    <a href="https://cricsheet.org/licensing/" target="_blank" rel="noreferrer">Cricsheet data source <ArrowUpRight size={13} aria-hidden="true" /></a>
  </details>
}

export function DeskFilters({ filters, setFilters, options, search, setSearch, archive, open, setOpen }) {
  const fields = [
    ['format', 'Format', options.formats],
    ['league', 'League', options.leagues],
  ].filter(([key, , list]) => list.length || filters[key])
  const selected = Number(Boolean(filters.format)) + Number(Boolean(filters.league))
  return <div className="studio-desk-filters">
    <div className="studio-desk-search">
      <label htmlFor="studio-fixture-search" className="sr-only">Search matches</label>
      <Search size={17} aria-hidden="true" />
      <input id="studio-fixture-search" type="search" value={search} onChange={event => setSearch(event.target.value)}
        onKeyDown={event => { if (event.key === 'Escape') setSearch('') }} placeholder="Search teams, leagues or venues" />
      {search && <button type="button" aria-label="Clear match search" onClick={() => setSearch('')}><X size={16} aria-hidden="true" /></button>}
    </div>
    {!archive && fields.length > 0 && <details className="studio-fixture-filters" open={open} onToggle={event => setOpen(event.currentTarget.open)} onBlur={event => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false)
    }} onKeyDown={event => {
      if (event.key !== 'Escape' || !open) return
      event.currentTarget.querySelector('summary')?.focus()
      setOpen(false)
    }}>
      <summary><Settings2 size={16} aria-hidden="true" /> Filters{selected > 0 && <span className="studio-filter-count">{selected}</span>}<ChevronDown size={14} aria-hidden="true" /></summary>
      <div className="studio-fixture-filter-fields">
        {fields.map(([key, label, list]) => (
          <label className="studio-desk-select" key={key}>
            <span>{label}</span>
            <select value={filters[key]} onChange={event => setFilters({ ...filters, [key]: event.target.value })}>
              <option value="">All {label.toLowerCase()}s</option>
              {[...new Set([...list, filters[key]].filter(Boolean))].map(value => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
        ))}
        {selected > 0 && <button type="button" className="studio-button" onClick={() => setFilters({ format: '', league: '' })}>Clear filters</button>}
      </div>
    </details>}
  </div>
}

export function ReportSignals({ report, selectTab }) {
  const pitch = report.venueAnalysis
  const prediction = report.expertAnalysis?.prediction
  const forecast = report.weather
  const temperature = forecast?.temperature
  const needsWeather = temperature == null
  return <div className="studio-desk-signals">
    {[
      ['Pitch', MapPin, 'Pitch report', pitch?.averageFirst != null ? `${show(pitch.averageFirst)} avg. first innings` : 'Limited venue data', pitch?.sample?.count ? `${pitch.sample.count} comparable matches` : 'Venue history and surface notes'],
      ['Weather', CloudSun, forecast?.live ? 'Weather during play' : 'Match-time weather', needsWeather ? 'Forecast unavailable' : [show(temperature, '°C'), forecast.humidity != null && show(forecast.humidity, '% humidity')].filter(Boolean).join(' · '),
        needsWeather ? forecast?.reason || 'Waiting for venue data' : forecast.precipitation == null ? 'Rain amount unavailable' : `${show(forecast.precipitation, ' mm')} rain in forecast`],
      ['Expert Analysis', Sparkles, prediction?.winner ? 'Predicted winner' : 'Expert analysis', prediction?.winner || report.expertAnalysis?.headline || 'Match briefing', prediction?.winner && prediction.confidence ? `${prediction.confidence} confidence` : 'Form, conditions and matchups'],
    ].map(([tab, Icon, label, value, detail]) => (
      <button key={tab} className="studio-desk-signal" type="button" onClick={() => selectTab(tab)}>
        <span className="studio-desk-signal-top"><span className="studio-desk-signal-icon"><Icon size={17} /></span><span>{label}</span><ArrowUpRight className="studio-desk-signal-arrow" size={16} /></span>
        <strong>{value}</strong><small>{detail}</small>
      </button>
    ))}
  </div>
}

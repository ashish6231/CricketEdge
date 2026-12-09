import { useEffect, useState } from 'react'
import { useHistoryViewState } from '../lib/useHistoryView'
import { Activity, CalendarDays, CloudRain, Droplets, GitCompareArrows, Layers, ShieldCheck, Sparkles, Target, Trophy, Users, Wind } from 'lucide-react'
import { studioRequest } from '../api'
import { localTime, show } from './presentation'
const overs = balls => balls == null ? '—' : Math.floor(balls / 6) + '.' + balls % 6
const euro = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'EUR' })
const forecastClock = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })
const recordDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const cricbuzzSchedule = 'https://www.cricbuzz.com/cricket-schedule/upcoming-series/international'

export function Sample({ value, label = 'matches' }) {
  if (!value?.count) return <p className="studio-sample">No covered {label}</p>
  return <p className="studio-sample">{show(value.count)} {label} · {value.from === value.through ? value.from : `${value.from} to ${value.through}`}</p>
}

export function Empty({ children }) {
  return <p className="studio-empty">{children}</p>
}

function Stats({ items }) {
  return <dl className="studio-stats">{items.map(([label, value, suffix]) => (
    <div key={label}><dt>{label}</dt><dd>{show(value, suffix)}</dd></div>
  ))}</dl>
}

function Table({ columns, rows, label, empty = 'No covered records.' }) {
  if (!rows?.length) return <Empty>{empty}</Empty>
  return (
    <div className="studio-table-wrap" tabIndex={0} aria-label={label} role="region">
      <table className="studio-table" aria-label={label}>
        <thead><tr>{columns.map(column => <th scope="col" key={column}>{column}</th>)}</tr></thead>
        <tbody>{rows.map((row, index) => (
          <tr key={index}>{row.map((cell, i) => <td key={i}>{cell ?? '—'}</td>)}</tr>
        ))}</tbody>
      </table>
    </div>
  )
}

function RecentResults({ rows }) {
  return <Table label="Recent results" columns={['Date', 'Match', 'Score', 'Result']} rows={rows?.map(row => [
    row.date, row.teams.join(' vs '), row.scores.map(score => `${score.runs}/${score.wickets}`).join(' · '),
    [row.winner || row.result, row.method || (row.shortened ? 'shortened' : null)].filter(Boolean).join(' · '),
  ])} />
}

function UpcomingMarket({ market }) {
  if (!market) return null
  return <section className="studio-panel studio-stack" aria-label="Pre-match market">
    <div className="studio-section-heading">
      <h2><Activity size={19} /> Pre-match market</h2>
      {market.matched != null && <p className="studio-sample">{euro.format(market.matched)} matched</p>}
    </div>
    {market.selections.some(selection => selection.odds != null) && <Table label="Pre-match odds" columns={['Team', 'Latest back price']}
      rows={market.selections.map(selection => [selection.name, selection.odds?.toFixed(2)])} />}
  </section>
}

function Phases({ rows, label }) {
  return <Table label={label} columns={['Phase', 'Innings', 'Runs', 'Wickets', 'Run rate', 'Dots', 'Boundary %']} rows={rows?.map(p => [
    p.phase, show(p.innings), show(p.runs), show(p.wickets), show(p.rate), show(p.dots), show(p.boundaryRate, '%'),
  ])} empty="No comparable powerplay, middle or death overs were available." />
}

function Pitch({ report }) {
  const data = report.venueAnalysis
  const pitch = report.pitchObservation
  const peak = Math.max(1, ...data.distribution.map(bin => bin.count))
  return (
    <div className="studio-stack">
      <section className="studio-panel">
        <div className="studio-section-heading"><h2>Venue history</h2><Sample value={data.sample} /></div>
        <Stats items={[
          ['Average first innings', data.averageFirst, ' runs'], ['Median first innings', data.medianFirst, ' runs'],
          ['Average second innings', data.averageSecond, ' runs'], ['Chasing wins', data.chaseRate, '%'],
          ['Highest first innings', data.highest], ['Lowest first innings', data.lowest],
          ['Highest chase', data.highestChase], ['Lowest defended', data.lowestDefended],
        ]} />
        <p className="studio-sample">{data.chaseWins} chasing wins and {data.defendingWins} defending wins in {data.decisive} decisive matches. {data.eligible} comparable two-innings matches for scoring; {data.ties} ties, {data.noResults} no results, {data.shortened} shortened or adjusted.</p>
        <p className="studio-sample">Toss decisions in this sample · {data.toss.bat} bat · {data.toss.field} field</p>
      </section>
      <section className="studio-panel">
        <div className="studio-section-heading"><h2>Match-day pitch</h2>{pitch.status === 'verified' && <span className="studio-tag"><ShieldCheck size={14} /> Verified</span>}</div>
        {pitch.notes ? <><p className="studio-editorial">{pitch.notes}</p><p className="studio-sample">{pitch.surface && pitch.surface + ' · '}{localTime(pitch.observedAt)} · <a href={pitch.source} target="_blank" rel="noreferrer">Observation source</a></p></> :
          <Empty>A verified match-day pitch observation is unavailable.</Empty>}
      </section>
      <section className="studio-panel">
        <div className="studio-section-heading"><h2>First-innings score distribution</h2><p className="studio-sample">{data.eligible} innings</p></div>
        {data.distribution.length ? <ul className="studio-histogram" aria-label="First innings scores by run range">{data.distribution.map(bin => (
          <li key={bin.range}><span>{bin.range}</span><div><i style={{ '--score-bar': `${100 * bin.count / peak}%` }} /></div><b>{bin.count}</b></li>
        ))}</ul> : <Empty>No scores for this venue and filter.</Empty>}
      </section>
      <section className="studio-panel"><h2>Innings by phase</h2><Phases rows={data.phases} label="Venue phase statistics" /></section>
      <section className="studio-panel"><h2>Bowling at this venue</h2><Table label="Venue bowling styles" columns={['Style', 'Balls', 'Runs', 'Wickets', 'Economy', 'Strike rate']}
        rows={data.bowling.map(b => [b.type, show(b.balls), show(b.runs), show(b.wickets), show(b.economy), show(b.strikeRate)])} /></section>
      <section className="studio-panel"><h2>Recent venue scorecards</h2><RecentResults rows={data.recent} /></section>
    </div>
  )
}

function Teams({ report }) {
  return (
    <div className="studio-two">
      {report.teamAnalysis.map(team => (
        <section key={team.team} className="studio-panel studio-stack">
          <div><h2>{team.team}</h2><Sample value={team.sample} /></div>
          <Stats items={[
            ['Average total', team.averageTotal], ['Batting run rate', team.runRate], ['Wickets lost / innings', team.averageWicketsLost],
            ['Bowling economy', team.bowlingEconomy], ['Chasing wins', team.chaseWins], ['Defending wins', team.defendingWins],
            ['Venue wins', team.venueWins], ['Venue matches in sample', team.venueSample],
          ]} />
          <div><h3>Batting phases</h3><Phases rows={team.battingPhases} label={team.team + ' batting phases'} /></div>
          <div><h3>Bowling phases</h3><Phases rows={team.bowlingPhases} label={team.team + ' bowling phases'} /></div>
          <div><h3>Recent form</h3><RecentResults rows={team.recent} /></div>
        </section>
      ))}
    </div>
  )
}

function Batting({ data }) {
  return data ? <Stats items={[
    ['Runs', data.runs], ['Innings', data.innings], ['Dismissals', data.outs],
    ['Not outs', data.notOuts], ['Average', data.average], ['Strike rate', data.strikeRate],
    ['Highest', data.highest], ['50s / 100s', `${data.fifties} / ${data.hundreds}`], ['Ducks', data.ducks],
    ['Fours / sixes', `${data.fours} / ${data.sixes}`], ['Dots', data.dots],
  ]} /> : <Empty>No covered batting innings.</Empty>
}

function Bowling({ data }) {
  return data ? <Stats items={[
    ['Balls', data.balls], ['Overs', overs(data.balls)], ['Innings', data.innings], ['Wickets', data.wickets],
    ['Runs conceded', data.runs], ['Economy', data.economy], ['Average', data.average], ['Strike rate', data.strikeRate],
    ['Best', data.best.join('/')], ['Dots', data.dots], ['Wides', data.wides], ['No-balls', data.noBalls],
    ['Boundaries', data.boundaries], ['Wicketless innings', data.wicketless],
  ]} /> : <Empty>No covered bowling innings.</Empty>
}

function PlayerPhases({ innings, bowling }) {
  const fields = new Map()
  for (const entry of innings || []) {
    for (const [phase, stats] of Object.entries(entry.phases || {})) {
      const total = fields.get(phase) || { runs: 0, balls: 0, wickets: 0, outs: 0 }
      for (const key of Object.keys(total)) total[key] += stats[key] || 0
      fields.set(phase, total)
    }
  }
  return <Table label="Player phase statistics" columns={['Phase', 'Balls', 'Runs', bowling ? 'Wickets' : 'Dismissals']}
    rows={Array.from(fields, ([phase, stats]) => [phase, stats.balls, stats.runs, bowling ? stats.wickets : stats.outs])} />
}

function Players({ report, access }) {
  const [index, setIndex] = useHistoryViewState('studio-player-index', 0)
  const [mode, setMode] = useHistoryViewState('studio-player-mode', 'recent')
  const [discipline, setDiscipline] = useHistoryViewState('studio-player-discipline', 'batting')
  const [career, setCareer] = useState(null)
  const player = report.playerAnalysis[index] || report.playerAnalysis[0]
  const context = mode === 'venue' ? player?.byVenue : mode === 'opposition' ? player?.byOpposition : player
  const bowling = discipline === 'bowling'
  const innings = bowling ? context?.recentBowling : context?.recentBatting
  const playerKey = player?.key
  const { format, gender } = report.coverage
  const cutoff = [report.match.startAt.slice(0, 10), new Date().toISOString().slice(0, 10)].sort()[0]
  useEffect(() => {
    if (mode !== 'career' || !playerKey || !format || !gender) return
    const controller = new AbortController()
    setCareer(null)
    const query = new URLSearchParams({ format, gender, asOf: cutoff })
    studioRequest('/players/' + encodeURIComponent(playerKey) + '/' + discipline + '?' + query, { access, signal: controller.signal })
      .then(data => setCareer(data)).catch(error => {
        if (!controller.signal.aborted) setCareer({ error: error.detail || 'Career statistics are unavailable.' })
      })
    return () => controller.abort()
  }, [mode, playerKey, format, gender, cutoff, discipline, access])
  const { lineups, match } = report
  const lineupLink = report.sources?.find(source => source.url?.startsWith('https://www.cricbuzz.com/'))?.url || cricbuzzSchedule
  const lineupLabel = {
    unconfirmed: 'Lineups unconfirmed', probable: lineups.scope === 'series' ? 'Series squads' : lineups.scope === 'match' ? 'Match squads' : 'Probable squads',
    confirmed: 'Confirmed XI', recorded: 'Recorded participants', recent: 'Recent participants',
  }[lineups.status]
  return (
    <section className="studio-panel studio-stack">
      <div className="studio-section-heading"><h2>Squad research</h2><span className="studio-tag">{lineupLabel}</span></div>
      {lineups.status === 'recent' && <div className="studio-lineup-context">
        <p>Current squads are unconfirmed. Player stats below use the latest covered matches for each team.</p>
        <ul>{['teamA', 'teamB'].map(side => <li key={side}><strong>{match[side]}</strong>
          {lineups.records?.[side] ? <time dateTime={lineups.records[side].date}>{recordDate.format(new Date(lineups.records[side].date))}</time> : <span>No recent match in the archive</span>}</li>)}</ul>
      </div>}
      {lineups.source && <p className="studio-sample"><a href={lineups.source} target="_blank" rel="noreferrer">{lineups.status === 'recent' ? 'Cricsheet player records' : 'View lineup source'}</a></p>}
      {!player ? <div>
        <Empty>Verified player records are unavailable for this fixture.</Empty>
        <p className="studio-sample"><a href={lineupLink} target="_blank" rel="noreferrer">Check Cricbuzz</a></p>
      </div> : <>
        <div className="studio-controls">
          <label>Player <select value={index} onChange={event => setIndex(Number(event.target.value))}>
            {['teamA', 'teamB'].filter(side => lineups[side]?.length).map(side => <optgroup key={side} label={match[side]}>
              {report.playerAnalysis.map((p, i) => p.side === side && <option key={i} value={i}>{p.name}</option>)}
            </optgroup>)}
          </select></label>
          <label>Context <select value={mode} onChange={event => setMode(event.target.value)}>
            <option value="recent">Recent form</option><option value="career">Covered career</option><option value="venue">At this venue</option><option value="opposition">Opposition</option>
          </select></label>
          <label>Discipline <select value={discipline} onChange={event => setDiscipline(event.target.value)}>
            <option value="batting">Batting</option><option value="bowling">Bowling</option>
          </select></label>
        </div>
        {!player.key && <Empty>A verified Cricsheet player ID is needed for this player.</Empty>}
        {player.key && mode === 'career' && <>
          <Sample value={career?.careerSample} />
          {career?.error ? <Empty>{career.error}</Empty> : !career ? <Empty>{format && gender ? 'Loading covered career…' : 'Select a format and gender to view career statistics.'}</Empty> :
            bowling ? <Bowling data={career.career} /> : <Batting data={career.career} />}
        </>}
        {player.key && mode !== 'career' && <>
          <Sample value={context?.sample} />
          {bowling ? <Bowling data={context?.bowling} /> : <Batting data={context?.batting} />}
          <div><h3>{bowling ? 'Recent bowling innings' : 'Recent batting innings'}</h3>
            <Table label="Player innings" columns={['Date', 'Venue', 'Runs', bowling ? 'Overs' : 'Balls', bowling ? 'Wickets' : 'Dismissal', ...(bowling ? [] : ['Position'])]}
              rows={innings?.map(i => [i.date, i.venue, i.runs, bowling ? overs(i.balls) : i.balls, bowling ? i.wickets : i.dismissal || 'Not out', ...(bowling ? [] : [i.position])])} />
          </div>
          <div><h3>Phase breakdown</h3><PlayerPhases innings={innings} bowling={bowling} /></div>
          <div><h3>{bowling ? 'By batter hand' : 'By bowling style'}</h3>
            <Table label="Player style splits" columns={['Style', 'Runs', 'Balls faced', 'Dismissals', 'Strike rate']}
              rows={context?.splits?.[discipline]?.map(row => [row.key, row.runs, row.balls, row.outs, show(row.strikeRate)])} />
          </div>
          {!bowling && context?.batting && <div><h3>Dismissals</h3>
            <Table label="Dismissal counts" columns={['Type', 'Count']} rows={Object.entries(context.batting.dismissals)} />
          </div>}
        </>}
      </>}
    </section>
  )
}

function Matchups({ report }) {
  const [search, setSearch] = useHistoryViewState('studio-matchups-search', '')
  const [playedOnly, setPlayedOnly] = useHistoryViewState('studio-matchups-played', true)
  const [page, setPage] = useHistoryViewState('studio-matchups-page', 1)
  const matches = report.matchups.filter(pair => (!playedOnly || pair.sample?.balls) && (pair.batter + ' ' + pair.bowler).toLowerCase().includes(search.toLowerCase().trim()))
  const maxPage = Math.max(1, Math.ceil(matches.length / 24))
  return (
    <section className="studio-panel studio-stack">
      <div className="studio-section-heading"><h2>Batter vs bowler</h2><p className="studio-sample">Small samples · fewer than 20 balls</p></div>
      {report.lineups.status === 'recent' && <p className="studio-sample">Pairings use recently recorded participants. Current squads are unconfirmed.</p>}
      <div className="studio-controls">
        <label>Find a player <input type="search" value={search} onChange={e => { setSearch(e.target.value); setPage(1) }} /></label>
        <label className="studio-check"><input type="checkbox" checked={playedOnly} onChange={e => { setPlayedOnly(e.target.checked); setPage(1) }} /> Show recorded pairings</label>
      </div>
      <Table label="Opposing squad matchups" columns={['Batter', 'Bowler', 'Runs', 'Balls', 'Outs', 'SR', 'Avg', 'Boundaries', 'Dots', 'Coverage']}
        rows={matches.slice((Math.min(page, maxPage) - 1) * 24, Math.min(page, maxPage) * 24).map(({ batter, bowler, sample }) => [
          batter, bowler, sample?.runs, sample?.balls, sample?.outs, show(sample?.strikeRate), show(sample?.average), sample?.boundaries, sample?.dots,
          sample ? `${sample.from} · ${sample.through}` : 'Unrecorded',
        ])} empty="No pairings match this selection. Include unrecorded pairings to see both squads." />
      {maxPage > 1 && <div className="studio-pager"><button type="button" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Previous</button><span>Page {Math.min(page, maxPage)} of {maxPage}</span><button type="button" disabled={page >= maxPage} onClick={() => setPage(p => p + 1)}>Next</button></div>}
    </section>
  )
}

function Weather({ forecast }) {
  const hasForecast = Boolean(forecast?.time)
  return (
    <section className="studio-panel studio-stack studio-weather-panel">
      <div className="studio-section-heading"><h2><CloudRain size={21} /> {forecast?.live ? 'Weather during play' : 'Match-time forecast'}</h2>{forecast?.status === 'stale' && <span className="studio-tag">Cached forecast</span>}</div>
      {hasForecast ? <>
        <div className="studio-weather-now">
          <div className="studio-weather-temp"><CloudRain size={33} /><strong>{show(forecast.temperature)}<sup>°C</sup></strong></div>
          <div><strong>{forecast.precipitation == null ? 'Rain amount unavailable' : forecast.precipitation > 0 ? 'Rain forecast' : 'Dry forecast'}</strong>
            <p>{localTime(forecast.time)}</p></div>
          <div className="studio-weather-side"><span><Droplets size={16} /> {show(forecast.humidity, '%')} humidity</span>
            <span><Wind size={16} /> {show(forecast.wind == null ? null : forecast.wind * 3.6, ' km/h')} wind</span></div>
        </div>
        <Stats items={[
          ['Cloud cover', forecast.cloud, '%'],
          [forecast.periodHours ? `Rain over ${forecast.periodHours}h` : 'Rain', forecast.precipitation, ' mm'],
          [forecast.estimatedDewPoint ? 'Estimated dew point' : 'Dew point', forecast.dewPoint, ' °C'],
        ]} />
        {forecast.dewPossibility != null && <p className="studio-sample">Dew estimate · {forecast.dewPossibility ? 'Possible' : 'Low indication'}</p>}
        {!!forecast.timeline?.length && <div className="studio-forecast">
          <div className="studio-section-heading"><h3 id="studio-forecast-window">Forecast window</h3><span className="studio-sample">IST</span></div>
          <ol aria-labelledby="studio-forecast-window">{forecast.timeline.map(slot => <li key={slot.time}>
            <time dateTime={slot.time} title={localTime(slot.time)}>{forecastClock.format(new Date(slot.time))}</time>
            <strong>{show(slot.temperature, ' °C')}</strong>
            <span><Droplets size={13} aria-hidden="true" /> {show(slot.precipitation, slot.periodHours ? ` mm / ${slot.periodHours}h` : ' mm')}</span>
          </li>)}</ol>
        </div>}
        <p className="studio-sample">Updated {localTime(forecast.asOf)}{forecast.venueSource && <> · <a href={forecast.venueSource} target="_blank" rel="noreferrer">{forecast.area ? forecast.area + ' area coordinates' : 'Venue coordinates'}</a></>}</p>
      </> : <Empty>{forecast?.reason || 'A match-time forecast is unavailable.'}</Empty>}
    </section>
  )
}

const analysisIcons = { form: Activity, head: GitCompareArrows, pitch: Layers, toss: Trophy, weather: CloudRain, players: Users }

function ExpertAnalysis({ report }) {
  const analysis = report.expertAnalysis
  const prediction = analysis?.prediction
  return <div className="studio-stack">
    {analysis && <>
      <div className="studio-expert-lead">
        <section className="studio-expert-brief">
          <div className="studio-expert-brief-label"><Sparkles size={17} /><h2>Expert Analysis</h2><span>Auto-generated</span></div>
          <h3>{analysis.headline}</h3><p>{analysis.context}</p>
        </section>
        {prediction && <section className="studio-panel studio-winner-pick" aria-label="Predicted winner">
          <div className="studio-winner-pick-icon"><Trophy size={22} aria-hidden="true" /></div>
          <div className="studio-winner-pick-content">
            <h3>Predicted winner</h3>
            <strong>{prediction.winner || 'No clear pick'}</strong>
            {prediction.winner ? <p>{prediction.scope}</p> : <p>{prediction.reason}</p>}
            {prediction.confidence && <span className="studio-winner-confidence">{prediction.confidence} confidence</span>}
            {prediction.reasons.length > 0 && <ul aria-label="Factors behind the pick">
              {prediction.reasons.map(reason => <li key={reason}>{reason}</li>)}
            </ul>}
          </div>
        </section>}
      </div>
      <div className="studio-expert-factors">
        {analysis.factors.map(factor => {
          const Icon = analysisIcons[factor.id]
          return <section className="studio-panel studio-expert-factor" key={factor.id}>
            <div className="studio-section-heading"><h3>{Icon && <Icon size={17} />}{factor.title}</h3>
              <span className={'studio-analysis-grade studio-analysis-' + factor.grade}>{({ covered: 'Covered', limited: 'Partial', missing: 'Unavailable' })[factor.grade]}</span></div>
            <p>{factor.text}</p>
          </section>
        })}
      </div>
    </>}
    {report.editorialAnalysis?.text && <section className="studio-panel"><h2>Editor’s note</h2>
      <p className="studio-editorial">{report.editorialAnalysis.text}</p><p className="studio-sample">Updated {localTime(report.editorialAnalysis.updatedAt)}</p>
    </section>}
  </div>
}

function Overview({ report, language, setLanguage }) {
  const market = <UpcomingMarket market={report.market} />
  if (!report.coverage.format) return <div className="studio-stack">
    {market}
    <section className="studio-panel">
      <h2>Historical coverage</h2>
      <Empty>Historical analysis is available for T20 and T20I fixtures with a confirmed match category.</Empty>
    </section>
  </div>

  const head = report.overview.h2h
  return (
    <div className="studio-stack">
      {market}
      <div className="studio-two">
        <section className="studio-panel studio-stack">
          <div className="studio-section-heading"><h2><Target size={20} /> Research highlights</h2>
            <label className="studio-language"><span className="sr-only">Summary language</span><select value={language} onChange={e => setLanguage(e.target.value)}>
              <option value="en">English</option><option value="hi">हिन्दी</option><option value="hinglish">Hinglish</option>
            </select></label>
          </div>
          <ul className="studio-insights">{report.overview.narratives[language].map(text => <li key={text}>{text}</li>)}</ul>
          <Stats items={[
            ['First innings avg', report.venueAnalysis.averageFirst, ' runs'],
            ['Chasing win rate', report.venueAnalysis.chaseRate, '%'],
            ['Venue match sample', report.venueAnalysis.sample.count],
          ]} />
        </section>
        <section className="studio-panel studio-stack">
          <div className="studio-section-heading"><h2>Head to head</h2><Sample value={head.sample} /></div>
          <Stats items={[[report.match.teamA, head.sample.count ? head.winA : null], [report.match.teamB, head.sample.count ? head.winB : null], ['Ties / no results', head.sample.count ? `${head.ties} / ${head.noResults}` : null]]} />
          {report.playerAnalysis.some(p => p.batting || p.bowling) && <div><h3>Players to research</h3><p className="studio-sample">{report.playerAnalysis.filter(p => p.batting || p.bowling).sort((a, b) => (b.batting?.innings || 0) + (b.bowling?.innings || 0) - (a.batting?.innings || 0) - (a.bowling?.innings || 0)).slice(0, 4).map(p => p.name).join(' · ')}</p></div>}
        </section>
      </div>
      <section className="studio-panel"><h2><CalendarDays size={19} /> Recent meetings</h2><RecentResults rows={head.recent} /></section>
    </div>
  )
}

export default function StudioReport({ report, tab, language, setLanguage, access }) {
  if (report.status === 'pending') return <div className="studio-stack">
    <UpcomingMarket market={report.market} />
    <Empty>This fixture is waiting for a published report.</Empty>
  </div>
  switch (tab) {
    case 'Pitch': return <Pitch report={report} />
    case 'Teams': return <Teams report={report} />
    case 'Players': return <Players report={report} access={access} />
    case 'Matchups': return <Matchups report={report} />
    case 'Weather': return <Weather forecast={report.weather} />
    case 'Expert Analysis': return <ExpertAnalysis report={report} />
    default: return <Overview report={report} language={language} setLanguage={setLanguage} />
  }
}

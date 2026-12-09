import { useCallback, useEffect, useState } from 'react'
import { ArrowUpRight, History, Plus, RefreshCw, Save } from 'lucide-react'
import { studioRequest } from '../api'
import { Empty } from './StudioReport'
import { localTime, show } from './presentation'

const emptyFixture = {
  teamA: '', teamB: '', competition: '', venue: '', venueKey: '', latitude: '', longitude: '',
  startAt: '', startZone: '+05:30', gender: '', format: '', status: 'scheduled', sourceUrl: '',
  lineupType: 'unconfirmed', lineupSource: '', teamAPlayers: '', teamBPlayers: '',
}

function dateInput(value) {
  return value ? new Date(+new Date(value) + 330 * 60_000).toISOString().slice(0, 16) : ''
}

function initialFixture(fixture) {
  if (!fixture) return emptyFixture
  const lineup = fixture.lineups || {}
  const text = rows => rows?.map(player => player.name + (player.key ? ' | ' + player.key : '')).join('\n') || ''
  return {
    ...emptyFixture, ...Object.fromEntries(Object.keys(emptyFixture).filter(key => fixture[key] != null).map(key => [key, fixture[key]])),
    startAt: dateInput(fixture.startAt), lineupType: lineup.status || 'unconfirmed', lineupSource: lineup.source || '',
    teamAPlayers: text(lineup.teamA), teamBPlayers: text(lineup.teamB),
  }
}

function FixtureEditor({ fixture, save, busy }) {
  const [values, setValues] = useState(() => initialFixture(fixture))
  const change = key => event => setValues(old => ({ ...old, [key]: event.target.value }))
  const roster = text => text.split('\n').map(line => line.trim()).filter(Boolean).map(line => {
    const [name, key] = line.split('|').map(s => s.trim())
    return { name, key: key || null }
  })
  return (
    <form className="studio-panel studio-stack" onSubmit={e => {
      e.preventDefault()
      const { teamAPlayers, teamBPlayers, lineupType, lineupSource, startZone, ...fields } = values
      save({
        ...fields, startAt: fields.startAt + ':00' + startZone,
        lineups: { status: lineupType, source: lineupSource, teamA: roster(teamAPlayers), teamB: roster(teamBPlayers) },
      })
    }}>
      <h2>{fixture ? 'Edit fixture' : 'New manual fixture'}</h2>
      <div className="studio-form-grid">
        {[
          ['teamA', 'Team A', true], ['teamB', 'Team B', true], ['competition', 'Competition'], ['venue', 'Venue'],
          ['venueKey', 'Cricsheet venue ID'], ['latitude', 'Latitude'], ['longitude', 'Longitude'],
          ['sourceUrl', 'Fixture source URL'],
        ].map(([key, label, required]) => <label key={key}>{label}<input required={required} value={values[key]} onChange={change(key)} type={key === 'sourceUrl' ? 'url' : 'text'} /></label>)}
        <label>Start time (IST) <input required type="datetime-local" value={values.startAt} onChange={change('startAt')} /></label>
        <label>Format <select value={values.format} onChange={change('format')}><option value="">Unknown</option><option>T20</option><option>T20I</option></select></label>
        <label>Gender <select value={values.gender} onChange={change('gender')}><option value="">Unknown</option><option value="male">Men</option><option value="female">Women</option></select></label>
        <label>Status <select value={values.status} onChange={change('status')}>
          {['scheduled', 'live', 'completed', 'postponed', 'cancelled'].map(state => <option key={state}>{state}</option>)}
        </select></label>
        <label>Lineups <select value={values.lineupType} onChange={change('lineupType')}>
          <option value="unconfirmed">Unconfirmed</option><option value="probable">Probable squads</option><option value="confirmed">Confirmed XI</option>
        </select></label>
        <label>Lineup source URL <input type="url" value={values.lineupSource} onChange={change('lineupSource')} /></label>
        <label>{values.teamA || 'Team A'} squad <textarea rows={5} value={values.teamAPlayers} onChange={change('teamAPlayers')} /></label>
        <label>{values.teamB || 'Team B'} squad <textarea rows={5} value={values.teamBPlayers} onChange={change('teamBPlayers')} /></label>
      </div>
      <p className="studio-sample">Enter one player per line. Use Name | Cricsheet ID when the ID is known.</p>
      <button className="studio-button studio-primary" disabled={busy} type="submit"><Save size={15} /> Save fixture</button>
    </form>
  )
}

function Notes({ fixture, send, busy }) {
  const [pitch, setPitch] = useState(() => ({
    notes: fixture.pitch?.notes || '', surface: fixture.pitch?.surface || '',
    source: fixture.pitch?.source || '', observedAt: dateInput(fixture.pitch?.observedAt),
  }))
  const [editorial, setEditorial] = useState(fixture.editorial?.text || '')
  const root = '/admin/reports/' + encodeURIComponent(fixture.id)
  return (
    <div className="studio-two">
      <form className="studio-panel studio-stack" onSubmit={e => {
        e.preventDefault()
        send(root + '/pitch', 'PATCH', { ...pitch, observedAt: pitch.observedAt ? pitch.observedAt + ':00+05:30' : '' }, 'Pitch observation saved.')
      }}>
        <h2>Verified pitch observation</h2>
        <label>Observation <textarea rows={4} value={pitch.notes} onChange={e => setPitch(old => ({ ...old, notes: e.target.value }))} /></label>
        <label>Surface <input value={pitch.surface} onChange={e => setPitch(old => ({ ...old, surface: e.target.value }))} /></label>
        <label>Source URL <input type="url" value={pitch.source} onChange={e => setPitch(old => ({ ...old, source: e.target.value }))} /></label>
        <label>Observed at (IST) <input type="datetime-local" value={pitch.observedAt} onChange={e => setPitch(old => ({ ...old, observedAt: e.target.value }))} /></label>
        <button className="studio-button" disabled={busy}>Save observation</button>
      </form>
      <form className="studio-panel studio-stack" onSubmit={e => {
        e.preventDefault()
        send(root + '/editorial', 'PATCH', { notes: editorial }, 'Editorial note saved.')
      }}>
        <h2>Expert Analysis</h2>
        <label>Original analyst notes <textarea rows={9} value={editorial} onChange={e => setEditorial(e.target.value)} /></label>
        <button className="studio-button" disabled={busy}>Save editorial</button>
      </form>
    </div>
  )
}

function MappingQueue({ mappings, send, busy }) {
  const [chosen, setChosen] = useState('')
  const [target, setTarget] = useState('')
  const mapping = mappings.find((m, i) => String(i) === chosen)
  const [metadata, setMetadata] = useState({ id: '', name: '', battingHand: '', bowlingType: '', bowlingArm: '' })
  const change = key => e => setMetadata(old => ({ ...old, [key]: e.target.value }))
  return (
    <div className="studio-two">
      <form className="studio-panel studio-stack" onSubmit={event => {
        event.preventDefault()
        if (!mapping) return
        send('/admin/mappings/resolve', 'POST', { kind: mapping.kind, provider: mapping.provider, externalId: mapping.externalId, label: mapping.label, entityKey: target }, 'Player mapping verified.')
      }}>
        <div className="studio-section-heading"><h2>Mapping review</h2><span className="studio-tag">{mappings.length} unresolved</span></div>
        {mappings.length ? <>
          <label>Player <select value={chosen} onChange={e => { setChosen(e.target.value); setTarget('') }}>
            <option value="">Select unresolved player</option>{mappings.map((row, i) => <option key={row.externalId} value={i}>{row.label} · {row.metadata?.team || row.kind}</option>)}
          </select></label>
          <label>Verified Cricsheet ID <input list="studio-candidates" required value={target} onChange={e => setTarget(e.target.value)} /></label>
          <datalist id="studio-candidates">{mapping?.metadata?.candidates?.map(id => <option key={id} value={id} />)}</datalist>
          <button className="studio-button" disabled={busy || !mapping}>Verify mapping</button>
        </> : <Empty>No unresolved entity mappings.</Empty>}
      </form>
      <form className="studio-panel studio-stack" onSubmit={e => {
        e.preventDefault()
        send('/admin/mappings/resolve', 'POST', {
          kind: 'player', provider: 'studio-metadata', externalId: metadata.id, entityKey: metadata.id, label: metadata.name,
          battingHand: metadata.battingHand, bowlingType: metadata.bowlingType, bowlingArm: metadata.bowlingArm,
        }, 'Verified player metadata saved.')
      }}>
        <h2>Verified player metadata</h2>
        <div className="studio-form-grid">
          <label>Cricsheet ID <input required value={metadata.id} onChange={change('id')} /></label>
          <label>Name <input required value={metadata.name} onChange={change('name')} /></label>
          {[
            ['battingHand', 'Batting hand', ['left', 'right']], ['bowlingType', 'Bowling style', ['pace', 'spin']],
            ['bowlingArm', 'Bowling arm', ['left', 'right']],
          ].map(([key, label, options]) => <label key={key}>{label}<select value={metadata[key]} onChange={change(key)}><option value="">Unknown</option>{options.map(v => <option key={v}>{v}</option>)}</select></label>)}
        </div>
        <button className="studio-button" disabled={busy}>Save metadata</button>
      </form>
    </div>
  )
}

export default function StudioAdmin({ access, matchId }) {
  const [state, setState] = useState(null)
  const [selected, setSelected] = useState(matchId?.startsWith('history-') ? '' : matchId || '')
  const [record, setRecord] = useState(null)
  const [notice, setNotice] = useState(null)
  const [busy, setBusy] = useState(false)
  const [archive, setArchive] = useState('daily')
  const refresh = useCallback(async (id = selected) => {
    const [admin, current] = await Promise.all([
      studioRequest('/admin', { access }),
      id ? studioRequest('/admin/reports/' + encodeURIComponent(id), { access }) : null,
    ])
    setState(admin)
    setRecord(current)
  }, [access, selected])

  useEffect(() => {
    refresh().catch(error => setNotice({ error: true, text: error.detail || 'Could not load Studio admin.' }))
  }, [refresh])

  async function send(path, method, body, message) {
    setBusy(true)
    setNotice(null)
    try {
      const result = await studioRequest(path, { access, method, body, timeoutMs: 30000 })
      const next = path === '/admin/fixtures' ? result.id : selected
      if (next !== selected) setSelected(next)
      else await refresh(next)
      setNotice({ text: result.status === 'busy' ? 'A history import is already running.' : message })
    } catch (error) {
      setNotice({ error: true, text: error.detail || 'Studio could not save this change.' })
    } finally {
      setBusy(false)
    }
  }
  const fixture = record?.fixture?.id === selected ? record.fixture : null
  const root = '/admin/reports/' + encodeURIComponent(selected)
  return (
    <div className="studio-stack">
      <section className="studio-panel">
        <div className="studio-section-heading"><h2><History size={20} /> History import</h2><span className="studio-tag">{state?.sync?.status || 'Idle'}</span></div>
        <div className="studio-controls">
          <label>Archive <select value={archive} onChange={event => setArchive(event.target.value)}>
            <option value="daily">Recently added · 7 days</option><option value="weekly">Recently added · 30 days</option>
            <option value="t20">T20 international archive</option><option value="ipl">IPL archive</option><option value="full">Full reconciliation</option>
          </select></label>
          <button className="studio-button" disabled={busy || state?.sync?.status === 'processing'} onClick={() => send('/admin/import', 'POST', { preset: archive }, 'History import started.')}>Run import</button>
          <button className="studio-button" disabled={busy} onClick={() => refresh().catch(error => setNotice({ error: true, text: error.detail }))}><RefreshCw size={15} /> Refresh status</button>
        </div>
        <p className="studio-sample">Last successful sync · {localTime(state?.sync?.successAt)}{state?.sync?.summary?.failed ? ' · ' + show(state.sync.summary.failed) + ' failed files' : ''}</p>
        {!!state?.sync?.summary?.errors?.length && <details><summary>Import errors</summary><ul>{state.sync.summary.errors.map(error => <li key={error.matchId}>{error.matchId} · {error.error}</li>)}</ul></details>}
      </section>
      {notice && <div role={notice.error ? 'alert' : 'status'} className={'studio-message' + (notice.error ? ' studio-message-error' : '')}>{notice.text}</div>}
      <section className="studio-panel studio-controls">
        <label>Fixture <select value={selected} onChange={e => setSelected(e.target.value)}>
          <option value="">New manual fixture</option>
          {selected && !state?.fixtures.some(f => f.id === selected) && <option value={selected}>{selected}</option>}
          {state?.fixtures.map(f => <option key={f.id} value={f.id}>{f.teamA} vs {f.teamB}</option>)}
        </select></label>
        <button className="studio-button" onClick={() => { setSelected(''); setRecord(null) }}><Plus size={16} /> New fixture</button>
      </section>
      {(!selected || fixture) ? <FixtureEditor key={selected || 'new'} fixture={fixture} busy={busy} save={body =>
        send(fixture ? '/admin/fixtures/' + encodeURIComponent(fixture.id) : '/admin/fixtures', fixture ? 'PATCH' : 'POST', body, 'Fixture saved.')} /> : <Empty>Loading fixture details…</Empty>}
      {fixture && <>
        <Notes key={fixture.id} fixture={fixture} send={send} busy={busy} />
        <section className="studio-panel studio-stack">
          <div className="studio-section-heading"><h2>Report versions</h2>
            <button className="studio-button studio-primary" disabled={busy} onClick={() => send(root + '/generate', 'POST', {}, 'Report version generated.')}>Generate draft</button>
          </div>
          {fixture.publishedVersion && <div className="studio-controls"><a className="studio-button" href={'/studio/matches/' + encodeURIComponent(fixture.id)}>View published match <ArrowUpRight size={14} /></a>
            <button className="studio-button" disabled={busy} onClick={() => send(root + '/publication', 'PATCH', { version: null }, 'Report unpublished.')}>Unpublish</button></div>}
          {record.reports.length ? <ul className="studio-version-list">{record.reports.map(report => (
            <li key={report.version}><div><strong>Version {report.version}</strong><p className="studio-sample">{report.status} · {localTime(report.generatedAt)}</p></div>
              {fixture.publishedVersion === report.version ? <span className="studio-tag">Published</span> :
                <button className="studio-button" disabled={busy} onClick={() => send(root + '/publication', 'PATCH', { version: report.version }, 'Report version published.')}>{fixture.publishedVersion > report.version ? 'Roll back' : 'Publish'}</button>}
            </li>))}</ul> : <Empty>No versions have been generated.</Empty>}
        </section>
      </>}
      <MappingQueue mappings={state?.mappings || []} send={send} busy={busy} />
    </div>
  )
}

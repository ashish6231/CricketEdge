import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Check, Clock, Pencil, Trophy } from 'lucide-react'
import { getTossPrediction, updateTossPrediction } from '../api'
import { getSocket } from '../socket'
import { getTossBetsRule, predictTossWinner } from '../utils/tossBetsPredictor'

// The market can stop polling once closed. Updates to the pick must still reach viewers.
export default function TossPrediction({ matchId, role, snapshot, closed }) {
  const [pick, setPick] = useState(null)
  const [failed, setFailed] = useState(false)
  const pending = useRef(null)
  const canonicalId = useRef(matchId)
  const refresh = useCallback(async () => {
    if (!matchId) return
    pending.current?.abort()
    const request = new AbortController()
    pending.current = request
    try {
      const result = await getTossPrediction(matchId, request.signal)
      if (request.signal.aborted) return
      canonicalId.current = result.matchId || matchId
      setPick(result)
      setFailed(false)
    } catch (err) {
      if (request.signal.aborted) return
      if (err.status === 401 || err.status === 403) setPick(null)
      setFailed(true)
    }
  }, [matchId])

  useEffect(() => {
    if (!matchId) return
    const socket = getSocket()
    const onChange = event => {
      if (String(event?.matchId) === String(canonicalId.current)) refresh()
    }
    const onVisible = () => { if (!document.hidden) refresh() }
    socket.on('toss:prediction-changed', onChange)
    socket.on('connect', refresh)
    document.addEventListener('visibilitychange', onVisible)
    const timer = setInterval(onVisible, 60000)
    refresh()
    return () => {
      pending.current?.abort()
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      socket.off('toss:prediction-changed', onChange)
      socket.off('connect', refresh)
    }
  }, [matchId, refresh])

  async function save(winnerName) {
    const result = await updateTossPrediction(matchId, winnerName)
    pending.current?.abort()
    setPick(result)
    setFailed(false)
  }

  if (matchId && !pick) return (
    <div className="toss-rule-prediction" role="status">
      <Clock size={16} />
      {failed ? <>Prediction unavailable <button className="toss-edit" type="button" onClick={refresh}>Retry</button></> : 'Checking toss prediction…'}
    </div>
  )
  return <TossPredictionCard pick={pick} role={role} snapshot={snapshot} closed={closed} onSave={save} stale={failed} />
}

export function TossPredictionCard({ pick, role, snapshot, closed, onSave, stale }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const canEdit = role === 'admin' || role === 'superadmin'
  const manual = pick?.winnerName
  const prediction = manual ? { winnerName: manual } : snapshot && predictTossWinner(snapshot)
  const waitingRule = !prediction && !closed && snapshot ? getTossBetsRule(snapshot) : null
  const pendingMetric = { load: 'Toss Load', matched: 'Total matched', pl: 'Backers P/L' }[waitingRule?.mode]
  const direction = prediction?.ruleDirection || waitingRule?.ruleDirection
  const RuleIcon = direction === 'profit' ? ArrowUp : ArrowDown
  const StatusIcon = prediction ? Trophy : Clock

  if (!prediction && !pendingMetric && !canEdit) return null

  async function submit(event) {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setError('')
    try {
      await onSave(draft)
      setEditing(false)
    } catch (err) {
      setError(err.detail || 'Could not save. Please retry.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="toss-rule-prediction" aria-label="Toss winner prediction">
      <StatusIcon size={18} aria-hidden="true" />
      <div className="toss-pick-summary" aria-live="polite">
        <small>
          {closed && !manual ? 'Rule-selected team' : 'Predicted toss winner'}
          {direction && (
            <span className={'match-pnl-rule-icon is-' + direction} aria-label={direction === 'profit' ? 'Higher Backers P/L' : 'Lower Backers P/L'}>
              <RuleIcon size={14} aria-hidden="true" />
            </span>
          )}
        </small>
        {prediction ? <h2>{prediction.winnerName}</h2> : <p>{pendingMetric ? 'Prediction shows when ' + pendingMetric + ' updates' : 'No automatic prediction'}</p>}
        {manual && <div className="toss-pick-tags"><span>Admin pick</span><span>Load by betfair</span></div>}
        {stale && <p>Prediction may be out of date. Reconnecting…</p>}
      </div>
      {canEdit && !editing && (
        <button type="button" className="toss-edit" onClick={() => { setDraft(manual || null); setError(''); setEditing(true) }}>
          <Pencil size={13} /> Edit prediction
        </button>
      )}
      {canEdit && editing && (
        <form className="toss-pick-form" onSubmit={submit}>
          <fieldset disabled={saving}>
            <legend>Choose the predicted toss winner for all viewers</legend>
            <div className="toss-pick-options">
              {pick?.teams.map(team => (
                <button type="button" key={team} aria-pressed={draft === team} onClick={() => setDraft(team)}>
                  {draft === team && <Check size={15} />} {team}
                </button>
              ))}
            </div>
            {!pick?.teams.length && <p>Waiting for both toss teams.</p>}
            <div className="toss-pick-actions">
              {manual && <button type="button" aria-pressed={draft === null} onClick={() => setDraft(null)}>Use automatic</button>}
              <button type="button" onClick={() => setEditing(false)}>Cancel</button>
              <button type="submit" className="ui-button-primary" disabled={draft === (manual || null) || (draft !== null && !pick?.teams.includes(draft))}>
                {saving ? 'Saving…' : draft === null && manual ? 'Restore automatic' : 'Save prediction'}
              </button>
            </div>
          </fieldset>
          {error && <p role="alert" className="text-loss">{error}</p>}
        </form>
      )}
    </section>
  )
}

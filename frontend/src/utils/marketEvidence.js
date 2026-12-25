import { factors } from '../../../server/shared/cricketResearch.mjs'
import { finiteNumber, isDrawOutcomeName } from './bookiePl.js'

const features = [
  ['trueLoad', 'True market load', 'totalSupport', 'true market load'],
  ['synthetic', 'Synthetic support', 'supportProduct', 'synthetic support'],
  ['net', 'Net support', 'netSupportValue', 'net support'],
  ['sentiment', 'Sentiment', 'sentimentScore', 'sentiment'],
  ['exposure', 'Net exposure', 'netExposure'],
]

function comparison([key, label, field, term], value, teams) {
  const pair = key === 'trueLoad' || key === 'exposure'
    ? [value?.team1, value?.team2] : [value?.teamA, value?.teamB]
  const mismatch = pair.some((part, i) => {
    const name = part?.teamName || part?.name
    return name && name !== teams[i]?.name
  })
  const values = pair.map(part => mismatch ? null : finiteNumber(part?.[field]))
  const [a, b] = values
  const complete = a != null && b != null && (key !== 'trueLoad' || (a >= 0 && b >= 0))
  // Signed balances and price counts are context. Neither identifies a favourite.
  const leader = term && complete && a !== b ? (a > b ? 0 : 1) : null
  const reported = value?.strongerTeam ?? value?.heavierSide
  const conflict = leader != null && reported && reported !== teams[leader]?.name
  return {
    key, label, term, values, value, leader: conflict ? null : leader,
    warning: mismatch ? 'Team names do not match this market.'
      : conflict ? 'The provider label disagrees with the measured values.' : null,
  }
}

const list = new Intl.ListFormat('en', { type: 'conjunction', style: 'long' })

// Describe disagreements without treating related support measures as extra votes.
function insight(teams, metrics, fields, tennis) {
  const byTeam = teams.map((_, i) => metrics.filter(m => m.leader === i).map(m => m.term))
  const known = name => name && teams.some(team => team.name === name)
  if (byTeam.length === 2 && byTeam.every(group => group.length)) {
    const text = byTeam.map((group, i) => {
      const subject = list.format(group)
      return subject[0].toUpperCase() + subject.slice(1) + (group.length === 1 ? ' favours ' : ' favour ') + teams[i].name + '.'
    })
    return { title: 'Support is split', text: text.join(' '), split: true }
  }
  if (known(fields.most) && known(fields.favourite) && fields.most !== fields.favourite) {
    return {
      title: 'Crowd and bookmaker disagree', split: true,
      text: `Most bets are on ${fields.most}. The bookmaker prefers a win for ${fields.favourite}.`,
    }
  }
  const i = byTeam.findIndex(group => group.length >= 2)
  if (i !== -1) {
    return { title: 'Support is aligned', text: `${teams[i].name} ${tennis ? 'leads' : 'lead'} on ${list.format(byTeam[i])}.` }
  }
  return null
}

export function marketEvidence(row, tennis = false) {
  const fields = factors(row)
  const teams = row.teams.filter(team => !isDrawOutcomeName(team.name)).slice(0, 2)
  const metrics = features.map(feature => comparison(feature, fields[feature[0]], teams))
  const summary = row.hasDraw || row.teams.length !== 2 || row.teams[0].name === row.teams[1].name
    ? null : insight(row.teams, metrics, fields, tennis)
  return { fields, metrics, summary, teams }
}

const { formulas, leagueInfo, evaluateWindow, matchTeams, windows } = require('../shared/leagueFormulas.mjs')
const { timestamp } = require('../utils/bookiePl.mjs')
const { providerStartTime } = require('../utils/providerTotals.mjs')

function score(rows, rule) {
  let wins = 0, count = 0
  for (const row of rows) {
    const pick = row.picks[rule.minutes]?.[rule.id]
    if (!pick || !row.teamNames.includes(pick)) continue
    count++
    if (pick === row.winner) wins++
  }
  // Wilson lower bound favours a supported rule over one lucky match.
  const z = 1.96
  const lower = count ? (wins + z*z/2 - z*Math.sqrt(wins*(1-wins/count) + z*z/4)) / (count+z*z) : 0
  return { id: rule.id, wins, count, lower }
}

function rankLeague(samples, fixedRule = null) {
  const rows = samples.filter(r => r.winner && r.teamNames.includes(r.winner))
    .sort((a,b) => a.startTime - b.startTime || a.matchId.localeCompare(b.matchId))
  const rank = data => Array.from(formulas.values(), f => score(data, f))
    .filter(s => s.count).sort((a,b) => b.lower - a.lower || b.count - a.count)
  // Select only on the older block. Never search the validation block for a replacement.
  const split = rows.length - Math.max(3, Math.floor(rows.length / 4))
  const trained = split >= 5 && rank(rows.slice(0,split)).find(s => s.count >= Math.max(5,split/2))
  const check = trained && score(rows.slice(split), formulas.get(trained.id))
  const passed = trained && trained.wins / trained.count >= 0.6 &&
    check.count >= 3 && check.wins / check.count >= 2/3
  return {
    activeRule: fixedRule || (passed ? trained.id : null),
  }
}

const teamKey = v => String(v || '').toLowerCase().replace(/women['’]?s?/g,'w').replace(/[^a-z0-9]/g,'')
function verifiedResult(match, detail, teams) {
  const start = providerStartTime(match)
  const sameFixture = time => start && time && Math.abs(start - time) <= 3600000
  const link = match.crex
  if (!link?.matched || !sameFixture(timestamp(link.startTime))) return null
  const card = detail?.scorecard
  if (detail?.slug && link.slug && detail.slug !== link.slug) return null
  // A cached live detail can lag a completed overview.
  if (link.status === 'completed' && (card?.status || detail?.status) !== 'completed') {
    detail = null
  }
  if ((detail?.scorecard?.status || detail?.status || link.status) !== 'completed') return null
  const sides = [1,2].map(i => {
    const side = detail?.scorecard?.['team'+i]
    const name = side?.name || link['team'+i+'Name']
    const short = side?.shortName || (!side && link['team'+i+'Short'])
    return [teamKey(name), teamKey(short)].filter(Boolean)
  })
  const mapped = sides.map(names => teams.find(team => names.includes(teamKey(team))))
  if (mapped.some(n => !n) || mapped[0] === mapped[1]) return null
  for (const text of [detail?.scorecard?.matchResult, detail?.statusText, link.statusText]) {
    const hit = String(text || '').trim().match(/^(.+?)\s+(?:won|win)\s+by\s+\d+\s*(?:runs?|wickets?|wkts?|innin)/i)
    if (!hit) continue
    const winners = sides.map((names,i) => names.includes(teamKey(hit[1])) ? mapped[i] : null).filter(Boolean)
    if (winners.length === 1) return { winner: winners[0], source: 'CREX ' + link.crexMatchId }
  }
  return null
}

function capture(match, snapshot, previous, activeRule, now) {
  const start = providerStartTime(match)
  if (!start || now < start || !snapshot || snapshot.error || snapshot._seeded) return previous
  const s = { ...snapshot, startTime: start, competitionName: match.competitionName }
  const teams = matchTeams(s), asOf = timestamp(s.serverTime)
  if ((snapshot.matchId && String(snapshot.matchId) !== String(match.matchId)) || !teams || !asOf || asOf < start || asOf > now + 60000) return previous
  if (previous && (previous.winner || +previous.startTime !== start || !teams.every(n => previous.teamNames.includes(n)))) return previous
  const picks = { ...previous?.picks }
  let changed = false
  for (const m of [0,...windows]) {
    if (picks[m] || asOf < start + m*60000) continue
    // A late page open cannot retroactively train an early-window prediction.
    if (asOf > start + (m + 5)*60000 || now > start + (m + 5)*60000) continue
    const values = evaluateWindow(s, m)
    if (!values || (!m && !Object.keys(values).length)) continue
    picks[m] = values
    changed = true
  }
  if (!changed) return previous
  return { matchId: String(match.matchId), leagueKey: leagueInfo(match.competitionName, s).key,
    startTime: new Date(start), teamNames: teams, picks,
    ruleAtStart: previous ? previous.ruleAtStart : activeRule || null }
}
module.exports = { rankLeague, verifiedResult, capture }

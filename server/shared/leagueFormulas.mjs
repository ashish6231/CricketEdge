import { finiteNumber, isDrawOutcomeName, timestamp, tradeSide, tradeTimestamp } from '../utils/bookiePl.mjs'
import { isWomensMatch } from '../utils/providerTotalMatchPredictor.mjs'
import { providerStartTime } from '../utils/providerTotals.mjs'

// The old formula IDs are retained for offline comparisons. Live match rules
// use the same competition keys and aliases, with counts in leaguePnlRules.
const definitions = [
  ['International Twenty20 Matches', 'high-stake', 'International T20', 'International T20 Matches', 'International Twenty20', 'T20I', 'Mens International Twenty20 Matches', 'Mens T20I'],
  ['International Twenty20 Matches Grade B', null, 'International T20 Matches Grade B', 'International Twenty20 Grade B', 'International T20 Grade B', 'T20I Grade B'],
  ['Womens International Twenty20 Matches', 'low-bets', 'Womens International T20', 'Womens International T20 Matches', 'Womens T20I', 'WT20I'],
  ['Womens One Day Internationals', 'low-bets', 'Womens One Day International Matches', 'Womens ODI', 'WODI'],
  ['One Day Internationals', 'low-lay', 'One Day International Matches', 'Mens One Day Internationals', 'Mens ODI', 'ODI', 'ODIs'],
  ['Test Matches', 'high-back', 'Tests', 'Test', 'International Test Matches'],
  ['Oman D20', 'high-lay-30', 'Oman D20 League'],
  ['International League T20', 'low-lay', 'ILT20', 'DP World ILT20', 'DP World International League T20'],
  ['ICC World Cup Qualifier', 'low-bets', 'ICC Cricket World Cup Qualifier', 'ICC Cricket World Cup Qualifier Play-off'],
  ['CSA One-Day Challenge Div 2', 'high-back', 'CSA One-Day Div 2', 'CSA One-Day Challenge Division Two', 'CSA One-Day Challenge Division II', 'CSA Provincial One-Day Challenge Division Two'],
  ["Women's Big Bash League", 'high-pnl', 'WBBL', "Women's Big Bash", 'Womens Twenty20 Big Bash', 'Womens T20 Big Bash', 'Women Big Bash League', 'Big Bash League Women'],
  ['Twenty20 Big Bash', null, 'BBL', 'Big Bash League', 'T20 Big Bash'],
  ['Syed Mushtaq Ali Trophy', null, 'SMAT', 'Syed Mushtaq Ali', 'SMAT Elite', 'Syed Mushtaq Ali Trophy Elite', 'Syed Mustaq Ali Trophy', 'Syed Mustak Ali Trophy', 'Syed Mustak Ali League'],
  ['Emirates D20 League', null, 'Emirates D20'],
  ["Women's T20 Spring Challenge", null, 'T20 Spring Challenge', 'Womens Spring T20', 'Women Spring Twenty20 Challenge'],
  ['Emirates D10', null, 'Emirates D10 League', 'Emirates D10 Tournament', 'DafaNews D10'],
  ['World Championship of Legends T20', null, 'World Championship of Legends', 'WCL', 'WCL T20'],
  ['Caribbean Premier League', null, 'CPL'],
  ["Women's Caribbean Premier League", null, 'WCPL'],
  ['Uttar Pradesh Premier League', null, 'UPT20', 'UP Premier League'],
  ['Delhi Premier League', null, 'DPL'],
  ['Nepal Premier League', null, 'NPL'],
  ['European T20 Premier League', null, 'ETPL'],
  ['Abu Dhabi T10', null, 'Abu Dhabi T10 League'],
  ['South Africa T20 Challenge', null, 'CSA T20 Challenge'],
  ['Under-19s Asia Cup', null, 'U19 Asia Cup', 'Under 19 Asia Cup'],
  ['Australia NCL Women', null, 'WNCL', "Women's National Cricket League"],
  ['European Cricket Series', null, 'ECS'],
]
const clean = name => String(name || '').trim().toLowerCase()
  .replace(/\s*20\d{2}(?:[-–/]\d{2,4})?$/, '').replace(/[^\p{L}\p{N}]/gu, '')
const aliases = new Map()
for (const [name, rule, ...other] of definitions) {
  for (const alias of [name, ...other]) aliases.set(clean(alias), { name, key: clean(name), rule })
}
export const knownLeagueNames = definitions.map(([name]) => name)
export const fixedLeagueNames = definitions.filter(([,rule]) => rule).map(([name]) => name)
export function leagueInfo(name, snapshot) {
  const key = clean(name)
  const comp = String(name || '').toLowerCase()
  if (/\bwbbl\b/.test(comp) || (key.includes('bigbash') || key === 'bbl') &&
      (/wom[ae]n|\bw\b/.test(comp) || isWomensMatch(snapshot))) {
    return aliases.get('wbbl')
  }
  return aliases.get(key) || { key, name: String(name || '').trim(), rule: null }
}

export const windows = [10, 15, 30, 60]
export const formulas = new Map()
function add(id, label, minutes, select) {
  formulas.set(id, { id, label, minutes, select })
}
function pair(field, label, minutes = 0) {
  const suffix = minutes ? '-' + minutes : ''
  for (const [side, adjective, sign] of [['high', 'Higher', 1], ['low', 'Lower', -1]]) {
    add(side + '-' + field + suffix, adjective + ' ' + label, minutes, (pre, live) => sign * (minutes ? live : pre)[field])
  }
}
pair('stake', 'pre-match Back + Lay')
pair('back', 'pre-match Back')
pair('lay', 'pre-match Lay')
pair('bets', 'pre-match Total Bets')
pair('pnl', 'pre-match P/L')
pair('net', 'pre-match net exposure')
const agree = (a, b) => a === b ? a : 0
const combo = f => agree(f.back, -f.bets)
add('combo', 'Higher pre-match Back + lower Total Bets', 0, combo)
add('exposure', 'Higher pre-match Back + lower net exposure', 0, f => agree(f.back, -f.net))
for (const m of windows) {
  const period = 'first ' + m + ' min'
  pair('back', period + ' Back', m)
  pair('lay', period + ' Lay', m)
  const confirmed = (f, live) => agree(combo(f), live.back)
  const label = 'Higher pre-match Back + lower Total Bets + higher ' + period + ' Back'
  add('agree-' + m, 'Higher Back pre-match and in ' + period, m, (f, live) => agree(f.back, live.back))
  add('combo-' + m, label, m, confirmed)
  add('reverse-' + m, 'Opposite of ' + label, m, (f, live) => -confirmed(f, live))
  add('split-' + m, label + ' (reversed for men)', m, (f, live, women) => confirmed(f, live) * (women ? 1 : -1))
}

export function matchTeams(s) {
  const names = s?.teamNames
  if (!Array.isArray(names) || names.some(n => typeof n !== 'string' || !n.trim())) return null
  const teams = names.filter(n => !isDrawOutcomeName(n))
  return teams.length === 2 && clean(teams[0]) !== clean(teams[1]) ? teams : null
}
function diff(a, b) {
  if (a == null || b == null || Math.abs(a - b) < 1e-6) return 0
  return Math.sign(a - b)
}
function amount(v) {
  const n = finiteNumber(v)
  return n != null && n >= 0 ? n : null
}
function preFeatures(s, teams) {
  const rows = teams.map(name => {
    const key = 'team' + (s.teamNames.indexOf(name) + 1)
    const volume = s.preMatchVolume?.[key]
    const back = amount(volume?.back), lay = amount(volume?.lay)
    return { back, lay, stake: back != null && lay != null ? back + lay : null,
      bets: amount(s.preMatchTotalBets?.[key]), pnl: finiteNumber(s.preMatchPnl?.[key]) }
  })
  for (const [i, row] of rows.entries()) {
    const other = rows[1-i]
    row.net = other.stake != null && row.pnl != null ? other.back - other.lay - row.pnl : null
  }
  return Object.fromEntries(Object.keys(rows[0]).map(k => [k, diff(rows[0][k], rows[1][k])]))
}
export function windowReady(s, minutes) {
  if (!minutes) return true
  const start = providerStartTime(s)
  const asOf = timestamp(s.serverTime) ?? Date.now()
  return start != null && asOf >= start + minutes * 60000
}
function liveFeatures(s, teams, minutes) {
  const start = providerStartTime(s), end = start + minutes * 60000
  const rows = teams.map(name => {
    const totals = { back: 0, lay: 0 }
    const trades = s.teams?.[name]?.trades
    if (!Array.isArray(trades)) return null
    for (const t of trades) {
      const time = tradeTimestamp(t), side = tradeSide(t), size = amount(t?.size)
      if (time != null && time >= start && time < end && side && size > 0) totals[side] += size
    }
    return totals.back || totals.lay ? totals : null
  })
  if (!rows.every(Boolean)) return null
  return { back: diff(rows[0].back, rows[1].back), lay: diff(rows[0].lay, rows[1].lay) }
}

// Values are team names, never runner indexes. Save each completed window once.
export function evaluateWindow(s, minutes = 0) {
  const teams = matchTeams(s)
  if (!teams || s.error || s._seeded || !windowReady(s, minutes)) return null
  const live = minutes ? liveFeatures(s, teams, minutes) : null
  if (minutes && !live) return null
  const pre = preFeatures(s, teams), women = isWomensMatch(s)
  const picks = {}
  for (const rule of formulas.values()) {
    if (rule.minutes !== minutes) continue
    const value = rule.select(pre, live, women)
    if (value) picks[rule.id] = teams[value > 0 ? 0 : 1]
  }
  return picks
}

export function matchFormula(s) {
  if (String(s?.sport || '').trim().toLowerCase() === 'tennis') return null
  const info = leagueInfo(s?.competitionName, s)
  const stored = s?.leagueFormula?.key === info.key && formulas.get(s.leagueFormula.id)
  return stored || formulas.get(info.rule) || null
}
export function formulaPrediction(s, rule) {
  const teams = matchTeams(s)
  if (!teams || s.error || s._seeded || !windowReady(s, rule.minutes) || [s.status,s.crex?.status,s.crex?.scorecard?.status].some(v => /^(cancelled|canceled|abandoned)$/i.test(v))) return null
  const saved = s.leagueFormula
  const winner = saved?.id === rule.id && saved.key === leagueInfo(s.competitionName, s).key && saved.locked
    ? saved.winner : evaluateWindow(s, rule.minutes)?.[rule.id]
  if (!teams.includes(winner)) return null
  return {
    winner, winnerIdx: s.teamNames.indexOf(winner), ruleFamily: 'league-formula', formulaId: rule.id,
    condition: rule.label, tier: 'LEAGUE_FORMULA', reason: rule.label,
    inputTiming: rule.minutes ? 'first-' + rule.minutes + '-minutes' : 'pre-match',
    algorithmId: 'cricket-' + leagueInfo(s.competitionName, s).key + '-' + rule.id,
    algorithmStrategy: rule.id, algorithmLeague: s.competitionName, leagueRegistered: true,
    confidence: 'League rule', confidenceCalibrated: false, validation: 'rule-based',
  }
}

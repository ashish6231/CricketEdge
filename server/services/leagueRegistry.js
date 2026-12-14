const fs = require('node:fs/promises')
const path = require('node:path')
const { leagueInfo, knownLeagueNames, formulas } = require('../shared/leagueFormulas.mjs')
const { rankLeague, verifiedResult, capture } = require('./leagueLearning')
const { providerStartTime } = require('../utils/providerTotals.mjs')

const active = new Map()
const usable = info => info.key && info.key !== 'other' && info.key.length <= 191 && info.name.length <= 191

// Pending windows and validation samples exist only in this worker's memory.
// The only durable writes are competition names and reusable rule IDs.
const live = new Map()
const trials = new Map()

async function refresh(db) {
  const rows = await db.cricketLeague.findMany({ select: { key: true, activeRule: true } })
  active.clear()
  for (const { key, activeRule } of rows) {
    active.set(key, formulas.has(activeRule) ? activeRule : null)
    if (active.get(key)) trials.delete(key)
  }
}

async function register(db, names) {
  const distinct = new Map()
  for (const name of names) {
    const info = leagueInfo(name)
    if (usable(info) && !active.has(info.key)) distinct.set(info.key, info)
  }
  if (!distinct.size) return
  const data = [...distinct.values()].map(({ key, name, rule }) => ({
    key, name, activeRule: rule || initialRules.get(key) || null,
  }))
  await db.cricketLeague.createMany({ data, skipDuplicates: true })
  await refresh(db)
}

const seed = require('../data/league_rules.json')
const initialRules = new Map()
for (const name of [...knownLeagueNames, ...Object.keys(seed)]) {
  const { key, rule } = leagueInfo(name)
  const id = rule || seed[name]
  if (!id) continue
  if (!formulas.has(id)) throw new Error(`Unknown formula for ${name}: ${id}`)
  initialRules.set(key, id)
}

// Existing installations already have league rows. Fill only empty rule slots.
async function activateMissingRules(db) {
  const groups = new Map()
  for (const [key, id] of initialRules) {
    if (active.get(key) !== null) continue
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id).push(key)
  }
  if (!groups.size) return
  await db.$transaction([...groups].map(([activeRule, keys]) =>
    db.cricketLeague.updateMany({
      where: { key: { in: keys }, activeRule: null }, data: { activeRule },
    })
  ))
  await refresh(db)
}

async function initialize(db, names = []) {
  const migration = await fs.readFile(path.join(__dirname, '../prisma/migrations/20261214010000_cricket_leagues/migration.sql'), 'utf8')
  await db.$executeRawUnsafe(migration.trim())
  const { LEAGUE_MATCH_ALGORITHMS } = require('../utils/normalLeagueMatchPredictor.mjs')
  await refresh(db)
  await register(db, [...knownLeagueNames, ...LEAGUE_MATCH_ALGORITHMS.map(a => a.league),
    ...Object.keys(seed), ...names])
  await activateMissingRules(db)
}

async function sync(db, feed, now = Date.now()) {
  const matches = feed.getCricketMatches()
  await refresh(db)
  await register(db, matches.map(m => m.competitionName))
  const ids = new Set(matches.map(m => String(m.matchId)))
  for (const [id, row] of live) {
    if (!ids.has(id) || now - +row.startTime > 7 * 86400000) live.delete(id)
  }
  for (const m of matches) {
    if (m.matchId == null) continue
    const id = String(m.matchId), start = providerStartTime(m)
    if (!start || start > now || now - start > 7 * 86400000) continue
    const bundle = feed.getMatchBundle(id)
    const info = leagueInfo(m.competitionName, bundle.cricket || m)
    if (!usable(info)) continue
    const cached = live.get(id)
    const previous = cached?.leagueKey === info.key && +cached.startTime === start ? cached : null
    const rule = active.get(info.key) || info.rule
    const samples = trials.get(info.key)
    if (samples?.has(id)) continue
    const row = capture(m, bundle.cricket, previous, rule, now)
    if (!row) continue
    live.set(id, row)
    if (rule) continue
    const result = verifiedResult(m, bundle.crex, row.teamNames)
    if (!result) continue
    const group = samples || new Map()
    group.set(id, { ...row, winner: result.winner })
    trials.set(info.key, group)
    live.delete(id)
    if (group.size > 100) group.delete(group.keys().next().value)
  }
  for (const [key, samples] of trials) {
    const { activeRule } = rankLeague([...samples.values()])
    if (!activeRule) continue
    // Another worker may have saved a formula while we were evaluating this league.
    await db.cricketLeague.updateMany({ where: { key, activeRule: null }, data: { activeRule } })
    await refresh(db)
  }
}

function attachLeagueFormula(s) {
  if (!s || s.sport === 'tennis') return
  delete s.leagueFormula
  const { key, rule } = leagueInfo(s.competitionName, s)
  const row = live.get(String(s.matchId))
  const saved = row?.leagueKey === key && +row.startTime === providerStartTime(s) ? row : null
  const id = saved ? saved.ruleAtStart : active.get(key) || rule
  const formula = formulas.get(id)
  if (!formula) return
  const picks = saved?.picks[formula.minutes]
  s.leagueFormula = { key, id, locked: !!picks, winner: picks?.[id] ?? null }
}

async function startLeagueRegistry(db, feed, ingest) {
  let ready = false, running = false
  async function tick() {
    if (running) return
    running = true
    try {
      if (!ready) {
        await initialize(db, feed.getCricketMatches().map(m => m.competitionName))
        ready = true
      }
      if (ingest) await sync(db, feed)
      else await refresh(db)
    } catch (error) {
      console.warn('[LeagueRegistry] Sync failed, retrying next cycle', error.code || error.message)
    } finally { running = false }
  }
  await tick()
  const timer = setInterval(tick, 30000)
  timer.unref()
  return () => clearInterval(timer)
}
module.exports = { initialize, sync, attachLeagueFormula, startLeagueRegistry }

const fs = require('node:fs/promises')
const path = require('node:path')
const { leagueInfo } = require('../shared/leagueFormulas.mjs')
const { getLeaguePnlRule, leaguePnlRules } = require('../shared/leaguePnlRules.mjs')

// The reviewed snapshot is authoritative on both clients, even on a cold
// start. Mirror the rule IDs for the registry without retraining from results.
const registered = new Set()
async function register(db, names) {
  const rows = new Map()
  for (const label of names) {
    const { key, name } = leagueInfo(label)
    if (!key || key === 'other' || key.length > 191 || name.length > 191 || registered.has(key)) continue
    const rule = getLeaguePnlRule({ competitionName: name })
    rows.set(key, { key, name, activeRule: rule?.id ?? null })
  }
  if (!rows.size) return
  await db.cricketLeague.createMany({ data: [...rows.values()], skipDuplicates: true })
  for (const key of rows.keys()) registered.add(key)
}

async function initialize(db, names = []) {
  const migration = await fs.readFile(path.join(__dirname, '../prisma/migrations/20261214010000_cricket_leagues/migration.sql'), 'utf8')
  await db.$executeRawUnsafe(migration.trim())
  const existing = await db.cricketLeague.findMany({ select: { key: true, activeRule: true } })
  registered.clear()
  const current = new Map(existing.map(row => [row.key, row.activeRule]))
  for (const key of current.keys()) registered.add(key)
  await register(db, [...leaguePnlRules.map(r => r.league), ...names])

  // Update reviewed leagues only. A tied or undecided league has no active pick.
  const changes = new Map()
  for (const { key, id } of leaguePnlRules) {
    if (!current.has(key) || current.get(key) === id) continue
    if (!changes.has(id)) changes.set(id, [])
    changes.get(id).push(key)
  }
  if (changes.size) await db.$transaction([...changes].map(([activeRule, keys]) =>
    db.cricketLeague.updateMany({ where: { key: { in: keys } }, data: { activeRule } })))
}

async function sync(db, feed) {
  await register(db, feed.getCricketMatches().map(m => m.competitionName))
}

function attachLeagueFormula(s) {
  if (!s || s.sport === 'tennis') return
  delete s.leagueFormula
  const rule = getLeaguePnlRule(s)
  if (rule?.id) s.leagueFormula = { key: rule.key, id: rule.id, locked: false, winner: null }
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

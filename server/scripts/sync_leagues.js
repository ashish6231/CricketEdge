require('dotenv').config({ path: require('node:path').join(__dirname, '../.env'), quiet: true })
const db = require('../db/prisma')
const { initialize } = require('../services/leagueRegistry')

async function main() {
  const names = []
  if (process.argv[2]) {
    const list = JSON.parse(await require('node:fs/promises').readFile(process.argv[2], 'utf8'))
    for (const m of list.matches) names.push(m.competitionName)
  }
  await initialize(db, names)
  console.log('Cricket leagues:', await db.cricketLeague.count(), 'Saved conditions:',
    await db.cricketLeague.count({ where: { activeRule: { not: null } } }))
}
main().then(() => process.exit(0)).catch(err => { console.error(err.code || err.message); process.exit(1) })

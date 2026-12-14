const test = require('node:test')
const assert = require('node:assert/strict')
const { predictMatchWinner } = require('../utils/matchWinnerPredictor')
const { evaluateWindow, formulas, leagueInfo } = require('../shared/leagueFormulas.mjs')
const { rankLeague, verifiedResult, capture } = require('../services/leagueLearning')
const { sync, attachLeagueFormula } = require('../services/leagueRegistry')

const startTime = Date.UTC(2026,11,13)
const input = {
  matchId: 'fixture1', startTime, teamNames: ['Alpha','Beta'],
  status: 'live', serverTime: startTime + 30*60000,
  preMatchVolume: {team1:{back:50,lay:3,total:999},team2:{back:30,lay:25,total:1}},
  preMatchTotalBets:{team1:70,team2:18}, inPlayPnl:{team1:400,team2:-100},
  teams: {
    Alpha:{trades:[{type:'lay',size:1000,updatedAt:startTime-1},{type:'back',size:20,updatedAt:startTime},
      {type:'lay',size:1000,updatedAt:startTime+30*60000}]},
    Beta:{trades:[{type:'lay',size:3,updatedAt:startTime+30*60000-1}]},
  },
}
test('the ten league rules select from provider fields and timed trades on both clients', async () => {
  const {predictMatchStart} = await import('../../frontend/src/utils/matchStartPredictor.js')
  assert.equal(formulas.size,46)
  for (const [competitionName,id,winner] of [
    ['International T20','high-stake','Beta'], ["Women's International T20",'low-bets','Beta'],
    ["Women's ODI",'low-bets','Beta'], ["Men's ODI",'low-lay','Alpha'], ['Test Matches','high-back','Alpha'],
    ['Oman D20 League 2026','high-lay-30','Beta'], ['International League T20','low-lay','Alpha'], ['WBBL','high-pnl','Beta'],
    ['ICC World Cup Qualifier','low-bets','Beta'], ['CSA One-Day Challenge Div 2','high-back','Alpha'],
  ]) {
    const s={...input, competitionName, preMatchPnl:{team1:-10,team2:15}}
    const p=predictMatchWinner(s)
    assert.equal(p.formulaId,id)
    assert.equal(p.winner,winner)
    assert.equal(predictMatchStart(s).winnerName,winner)
    assert.equal(predictMatchStart(s).condition,p.condition)
    assert.equal(predictMatchWinner({...s,status:'cancelled'}),null)
  }
  assert.equal(leagueInfo('ILT20 Development Tournament').rule,null)
  assert.equal(leagueInfo('Womens One Day Internationals').rule,'low-bets')
  assert.equal(leagueInfo('ICC Women’s T20 World Cup').rule,null)
  assert.equal(leagueInfo('BBL').key,leagueInfo('Twenty20 Big Bash').key)
  assert.equal(leagueInfo('WBBL').key,leagueInfo("Women's Big Bash League").key)
  assert.notEqual(leagueInfo('BBL').key,leagueInfo('WBBL').key)
  assert.notEqual(predictMatchWinner({...input,competitionName:'ODI',sport:'tennis'})?.formulaId,'low-lay')
  assert.equal(predictMatchWinner({...input,competitionName:'Tests',teamNames:['Alpha','The Draw','Beta'],
    preMatchVolume:{team1:{back:3},team2:{back:900},team3:{back:7}}}).winnerIdx,2)
})

test('wait for a complete Oman window and never include a later update or an untimed trade', () => {
  const s={...input,competitionName:'Oman D20'}
  assert.equal(predictMatchWinner({...s,serverTime:s.serverTime-1}),null)
  assert.equal(predictMatchWinner({...s,teams:{Alpha:s.teams.Alpha}}),null)
  assert.equal(predictMatchWinner({...s,teams:{...s.teams,Beta:{trades:[{type:'lay',size:8}]}}}),null)
  const m={...s}
  const row=capture(m,s,null,'high-lay-30',s.serverTime)
  assert.equal(row.picks[30]['high-lay-30'],'Beta')
  assert.equal(capture(m,{...s,teams:{}},row,'low-lay',s.serverTime),row)
  assert.equal(capture(m,s,null,null,s.serverTime+600000),null)
  assert.equal(predictMatchWinner({...s,teams:{},leagueFormula:{key:'omand20',id:'high-lay-30',locked:true,winner:'Beta'}}).winner,'Beta')
})

test('missing, tied and unsupported values cannot trigger legacy P/L or another league rule', () => {
  for(const value of [null,'',-1,NaN,Infinity,25]){
    assert.equal(predictMatchWinner({...input,competitionName:'ODI',
      preMatchVolume:{team1:{lay:value},team2:{lay:25}}}),null)
  }
  assert.equal(predictMatchWinner({...input,competitionName:'WT20I',preMatchTotalBets:null}),null)
  assert.equal(predictMatchWinner({...input,competitionName:'T20I',preMatchVolume:{team1:{back:1},team2:{back:2}}}),null)
  assert.equal(evaluateWindow({...input,preMatchTotalBets:{team1:0,team2:3}})['low-bets'],'Alpha')
})

test('only unambiguous same-fixture results count, never a toss or a score estimate', () => {
  const match={startTime,crex:{matched:true,startTime,crexMatchId:'ABC',status:'completed',
    team1Name:'Beta',team2Name:'Alpha',team1Short:'B',team2Short:'A',statusText:'B won by 7 wickets'}}
  const get=changes=>verifiedResult({...match,crex:{...match.crex,...changes}},null,input.teamNames)
  assert.equal(get({}).winner,'Beta')
  for(const statusText of ['B won the toss','Draw','No result','Tied','Other won by 8 wickets'])assert.equal(get({statusText}),null)
  assert.equal(get({startTime:startTime-86400000}),null)
  assert.equal(get({status:'live'}),null)
})

test('holdout misses reject the leading formula, manual rules stay pinned', () => {
  const data=Array.from({length:8},(_,i)=>({matchId:String(i),teamNames:input.teamNames,
    startTime:new Date(startTime+i*86400000),winner:i<5?'Alpha':'Beta',picks:{0:{'high-back':'Alpha'}}}))
  assert.equal(rankLeague(data).activeRule,null)
  assert.equal(rankLeague(data,'low-lay').activeRule,'low-lay')
  assert.equal(rankLeague(data.slice(0,5)).activeRule,null)
  assert.equal(rankLeague(data.map(x=>({...x,winner:'Alpha'}))).activeRule,'high-back')
})

test('new feed league registers once, learns from verified fixtures, and supplies the rule to later matches',async()=>{
  const leagues = new Map()
  const writes = []
  const db = {
    cricketLeague: {
      createMany: async ({ data }) => {
        for (const row of data) {
          assert.deepEqual(Object.keys(row).sort(), ['activeRule','key','name'])
          writes.push(row)
          if (!leagues.has(row.key)) leagues.set(row.key,row)
        }
      },
      findMany: async () => [...leagues.values()],
      updateMany: async ({ where, data }) => {
        assert.deepEqual(Object.keys(data), ['activeRule'])
        assert.deepEqual(where, { key:'newcricketcup',activeRule:null })
        writes.push(data)
        leagues.set(where.key,{...leagues.get(where.key),...data})
      },
    },
  }
  const competitionName='New Cricket Cup'
  for(let i=0;i<8;i++){
    const time=startTime+i*86400000
    const m={competitionName,matchId:'m'+i,startTime:time}
    const feed={getCricketMatches:()=>[m],getMatchBundle:()=>({cricket:{...input,matchId:m.matchId,startTime:time,serverTime:time}})}
    await sync(db,feed,time)
    m.crex={matched:true,startTime:time,status:'completed',team1Name:'Alpha',team2Name:'Beta',statusText:'Beta won by 8 runs'}
    await sync(db,feed,time+7200000)
    await sync(db,feed,time+7200000)
  }
  assert.equal(leagues.size,1)
  assert.deepEqual(writes, [
    {key:'newcricketcup', name:competitionName, activeRule:null},
    {activeRule:'high-stake'},
  ])
  const next={...input,competitionName,matchId:'next',status:'upcoming'}
  attachLeagueFormula(next)
  assert.equal(predictMatchWinner(next).winner,'Beta')
  assert.equal(next.leagueFormula.id,'high-stake')
})


test('a cold start reuses the stored league formula on fresh teams without any match table', async () => {
  const path = require.resolve('../services/leagueRegistry')
  delete require.cache[path]
  const registry = require(path)
  const competitionName = 'City Cup 2027'
  const db = { cricketLeague: {
    findMany: async () => [
      {key:'citycup', name:'City Cup 2026', activeRule:'low-back'},
      {key:'testmatches', name:'Test Matches', activeRule:'low-lay'},
    ],
  }}
  const next = {...input, competitionName, matchId:'another-match', teamNames:['Red','Blue']}
  await registry.sync(db, {getCricketMatches:()=>[next]}, startTime - 60000)
  registry.attachLeagueFormula(next)
  assert.equal(next.leagueFormula.id,'low-back')
  assert.equal(next.leagueFormula.locked,false)
  assert.equal(predictMatchWinner(next).winner,'Blue')
  assert.equal(predictMatchWinner({...next, preMatchVolume:{team1:{back:5},team2:{back:20}}}).winner,'Red')
  const {predictMatchStart} = await import('../../frontend/src/utils/matchStartPredictor.js')
  assert.equal(predictMatchStart(next).winnerName,'Blue')
  const overridden = {...input, competitionName:'Test Matches'}
  registry.attachLeagueFormula(overridden)
  assert.equal(predictMatchWinner(overridden).formulaId, 'low-lay')
  assert.equal(predictMatchStart(overridden).condition, 'Lower pre-match Lay')
})

test('activate 34 missing rules once and use the 46 selections on backend and frontend', async () => {
  const {predictMatchStart} = await import('../../frontend/src/utils/matchStartPredictor.js')
  const {initialize, attachLeagueFormula} = require('../services/leagueRegistry')
  const {fixedLeagueNames} = require('../shared/leagueFormulas.mjs')
  const seed = require('../data/league_rules.json')
  const previous = new Set([...fixedLeagueNames, 'Sher E Punjab T20 League', 'Metro Bank Womens One Day Cup'])
  const rows = new Map()
  for (const name of [...fixedLeagueNames, ...Object.keys(seed)]) {
    const {key,rule} = leagueInfo(name)
    rows.set(key, {key,name,activeRule: previous.has(name) ? rule || seed[name] : null})
  }
  const changed = new Set()
  let transactions = 0
  const db = {
    $executeRawUnsafe: async sql => assert.match(sql, /^CREATE TABLE IF NOT EXISTS CricketLeague/),
    $transaction: async writes => { transactions++; await Promise.all(writes) },
    cricketLeague: {
      findMany: async () => [...rows.values()],
      createMany: async ({data}) => data.forEach(row=>rows.set(row.key,row)),
      updateMany: async ({where,data}) => {
        assert.equal(where.activeRule,null)
        for (const key of where.key.in) {
          const row = rows.get(key)
          assert.equal(row.activeRule,null)
          assert.ok(!previous.has(row.name))
          changed.add(key)
          row.activeRule = data.activeRule
        }
      },
    },
  }
  await initialize(db)
  await initialize(db)
  assert.equal(transactions,1)
  assert.equal(changed.size,34)
  const enabled = [...rows.values()].filter(r=>r.activeRule)
  assert.equal(enabled.length,46)
  for (const {name,activeRule} of enabled) {
    const s = {...input,matchId:'new-'+name,competitionName:name,
      preMatchPnl:{team1:4,team2:-7},serverTime:startTime+60*60000,
      teams:{...input.teams,Beta:{trades:[{type:'lay',size:3,updatedAt:startTime+60000}]}},
    }
    attachLeagueFormula(s)
    const backend = predictMatchWinner(s)
    const frontend = predictMatchStart(s)
    assert.equal(backend?.formulaId,activeRule,name)
    assert.equal(frontend?.winnerName,backend.winner,name)
    assert.equal(frontend?.condition,formulas.get(activeRule).label,name)
  }
  assert.equal(rows.get('twenty20bigbash').activeRule,'high-stake')
  assert.equal(rows.get('vijayhazaretrophy').activeRule,null)
  rows.get('twenty20bigbash').activeRule = 'low-pnl'
  await initialize(db)
  assert.equal(rows.get('twenty20bigbash').activeRule,'low-pnl')
})

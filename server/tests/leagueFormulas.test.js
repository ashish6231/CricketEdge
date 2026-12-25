const test = require('node:test')
const assert = require('node:assert/strict')
const { predictMatchWinner } = require('../utils/matchWinnerPredictor')
const { evaluateWindow, formulas, leagueInfo, formulaPrediction, matchFormula } = require('../shared/leagueFormulas.mjs')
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
test('historical formulas remain available to offline replays', () => {
  assert.equal(formulas.size,46)
  for (const [competitionName,id,winner] of [
    ['International T20','high-stake','Beta'], ["Women's International T20",'low-bets','Beta'],
    ["Women's ODI",'low-bets','Beta'], ["Men's ODI",'low-lay','Alpha'], ['Test Matches','high-back','Alpha'],
    ['Oman D20 League 2026','high-lay-30','Beta'], ['International League T20','low-lay','Alpha'], ['WBBL','high-pnl','Beta'],
    ['ICC World Cup Qualifier','low-bets','Beta'], ['CSA One-Day Challenge Div 2','high-back','Alpha'],
  ]) {
    const s={...input, competitionName, preMatchPnl:{team1:-10,team2:15}}
    const p=formulaPrediction(s,matchFormula(s))
    assert.equal(p.formulaId,id)
    assert.equal(p.winner,winner)
    assert.equal(predictMatchWinner({...s,status:'cancelled'}),null)
  }
  assert.equal(leagueInfo('ILT20 Development Tournament').rule,null)
  assert.equal(leagueInfo('Womens One Day Internationals').rule,'low-bets')
  assert.equal(leagueInfo('ICC Women’s T20 World Cup').rule,null)
  assert.equal(leagueInfo('BBL').key,leagueInfo('Twenty20 Big Bash').key)
  assert.equal(leagueInfo('WBBL').key,leagueInfo("Women's Big Bash League").key)
  assert.notEqual(leagueInfo('BBL').key,leagueInfo('WBBL').key)
  assert.notEqual(predictMatchWinner({...input,competitionName:'ODI',sport:'tennis'})?.formulaId,'low-lay')
  assert.equal(formulaPrediction({...input,competitionName:'Tests',teamNames:['Alpha','The Draw','Beta'],
    preMatchVolume:{team1:{back:3},team2:{back:900},team3:{back:7}}}, formulas.get('high-back')).winnerIdx,2)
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
  assert.equal(predictMatchWinner({...s,teams:{},leagueFormula:{key:'omand20',id:'high-lay-30',locked:true,winner:'Beta'}}),null)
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

test('new leagues register once and cannot auto-select a volume rule', async () => {
  const writes = []
  const db = {cricketLeague:{createMany: async ({data}) => writes.push(...data)}}
  const competitionName = 'New Cricket Cup'
  const feed = {getCricketMatches: () => [{competitionName}]}
  await sync(db, feed)
  await sync(db, feed)
  assert.deepEqual(writes, [{key:'newcricketcup',name:competitionName,activeRule:null}])
  const next = {...input, competitionName, leagueFormula:{id:'high-back',locked:true,winner:'Alpha'}}
  attachLeagueFormula(next)
  assert.equal(next.leagueFormula, undefined)
  assert.equal(predictMatchWinner(next), null)
})

test('the reviewed snapshot supersedes stale stored formulas, including tied leagues', async () => {
  const {initialize} = require('../services/leagueRegistry')
  const rows = new Map([
    ['womensbigbashleague','high-pnl'], ['twenty20bigbash','high-stake'],
    ['southafricat20challenge','low-bets'], ['unrelated','custom'], ['internationaltwenty20matches',null],
    ['vijayhazaretrophy',null], ['d3trophyt20',null],
  ])
  let transactions = 0
  const db = {
    $executeRawUnsafe: async sql => assert.match(sql, /^CREATE TABLE IF NOT EXISTS CricketLeague/),
    $transaction: async writes => { transactions++; await Promise.all(writes) },
    cricketLeague: {
      findMany: async () => [...rows].map(([key,activeRule])=>({key,activeRule})),
      createMany: async ({data}) => data.forEach(row=>{
        assert.ok(!rows.has(row.key))
        rows.set(row.key,row.activeRule)
      }),
      updateMany: async ({where,data}) => {
        for(const key of where.key.in) rows.set(key,data.activeRule)
      }
    }
  }
  await initialize(db)
  await initialize(db)
  assert.equal(transactions,1)
  assert.equal(rows.get('womensbigbashleague'),'pnl-positive-to-negative')
  assert.equal(rows.get('twenty20bigbash'),'pnl-negative-to-positive')
  assert.equal(rows.get('southafricat20challenge'),'pnl-positive-difference')
  assert.equal(rows.get('internationaltwenty20matchesgradeb'),'pnl-negative-difference')
  assert.equal(rows.get('unrelated'),'custom')
  assert.equal(rows.get('pakistannationalt20cupsilver'),'pnl-negative-difference')
  assert.equal(rows.get('internationaltwenty20matches'),'pnl-positive-difference')
  assert.equal(rows.get('omand20'),'pnl-positive-difference')
  assert.equal(rows.get('vijayhazaretrophy'),'pnl-negative-prematch')
  assert.equal(rows.get('d3trophyt20'),'pnl-positive-prematch')
  assert.equal([...rows.values()].filter(v=>v?.startsWith('pnl-')).length,56)
  for(const competitionName of ['WBBL','BBL','South Africa T20 Challenge']){
    const s={...input,competitionName,preMatchPnl:{team1:-10,team2:15},
      leagueFormula:{key:leagueInfo(competitionName).key,id:'high-stake',locked:true,winner:'Alpha'}}
    attachLeagueFormula(s)
    assert.equal(s.leagueFormula?.id ?? null,rows.get(leagueInfo(competitionName).key))
    assert.equal(predictMatchWinner(s)?.winner,({WBBL:'Beta',BBL:'Alpha','South Africa T20 Challenge':'Alpha'})[competitionName])
  }
})

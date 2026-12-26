const test=require('node:test');
const assert=require('node:assert/strict');
const {createCompletedRefresh,staleCompleted}=require('../services/completedCricket');
const info={status:'completed',startTime:Date.parse('2026-12-24T08:15:00Z')};
const cached={matchId:'36463566',serverTime:'2026-12-23T15:00:36.041Z',teamNames:['Melbourne Renegades','Hobart Hurricanes'],preMatchPnl:{team1:null,team2:null}};
const fresh={...cached,serverTime:'2026-12-24T17:30:24.940Z',preMatchPnl:{team1:37777.1482,team2:-38682.6708},
  inPlayPnl:{team1:-7564.9359,team2:17103.2431},preMatchTotalBets:{team1:124327.3486,team2:178138.7045},inPlayTotalBets:{team1:581342.2104,team2:675190.7032}};

test('a pre-start cached bundle cannot freeze completed market readings',async()=>{
  let fetches=0,writes=0;
  const read=createCompletedRefresh({fetchSnapshot:async()=>{fetches++;return fresh;},ingest:async(id,s)=>{writes++;return s;}});
  const [a,b]=await Promise.all([read(cached.matchId,info,cached),read(cached.matchId,info,cached)]);
  assert.equal(fetches,1);
  assert.equal(writes,1);
  assert.equal(a,b);
  assert.equal(a.preMatchPnl.team1,37777.1482);
  assert.equal(a.inPlayTotalBets.team2,675190.7032);
  assert.equal(staleCompleted(info,a),false);
  assert.equal(staleCompleted({...info,status:'live'},cached),false);
});

test('preserve zero and remap prior readings by team on partial updates',async()=>{
  const read=createCompletedRefresh({fetchSnapshot:async()=>({...fresh,teamNames:[...fresh.teamNames].reverse(),preMatchPnl:{team1:0,team2:null}}),ingest:async(id,s)=>s});
  const row=await read(cached.matchId,info,{...cached,preMatchPnl:{team1:75,team2:-99}});
  assert.deepEqual(row.preMatchPnl,{team1:0,team2:75});
});

test('a failed or wrong-fixture response does not evict an existing snapshot',async()=>{
  for(const response of [null,{...fresh,matchId:'other'},cached]){
    const read=createCompletedRefresh({fetchSnapshot:async()=>response,ingest:async()=>assert.fail()});
    assert.equal(await read(cached.matchId,info,cached),cached);
  }
});

test('cold ended detail waits for the actual snapshot',async()=>{
  const read=createCompletedRefresh({fetchSnapshot:async()=>fresh,ingest:async(id,s)=>s});
  assert.equal((await read(cached.matchId,info,null)).inPlayPnl.team1,-7564.9359);
});

test('slow prediction storage does not block trades or trigger a second provider fetch', async()=>{
  let release, calls=0;
  const read=createCompletedRefresh({ ingestWaitMs:5, fetchSnapshot:async()=>{calls++;return fresh;},
    ingest:()=>new Promise(resolve=>{ release=resolve; }) });
  const partial=await read(cached.matchId,info,null);
  assert.equal(partial.refreshPending,true);
  assert.equal(partial.inPlayPnl.team2,17103.2431);
  assert.equal(await read(cached.matchId,info,null),partial);
  assert.equal(calls,1);
  release(fresh);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(await read(cached.matchId,info,fresh),fresh);
});

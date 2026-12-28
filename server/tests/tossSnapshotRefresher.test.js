const test=require('node:test');
const assert=require('node:assert/strict');
const {createTossSnapshotRefresher}=require('../services/tossSnapshotRefresher');

test('idle toss markets wake for checkpoints, retry within the window and ignore unrelated fixtures',async()=>{
  const startTime = Date.parse('2026-12-30T13:00:00Z');
  const at = startTime - 120 * 60000;
  let time = at - 1000;
  const fetched = [], jobs = [];
  const worker = createTossSnapshotRefresher({ now:()=>time,
    fetchSnapshot: async id => {
      fetched.push(id);
      return fetched.length === 1 ? null : { matchId: id, teamNames: ['A','B'] };
    },
    ingestSnapshot: async (id, data, fixture) => jobs.push({id, data, fixture}),
  });
  const matches = [{matchId:'due',startTime,status:'upcoming'},
    {matchId:'late',startTime:startTime+3600000}, {matchId:'done',startTime,status:'closed'}];
  assert.equal(await worker.refresh(matches), at);
  assert.deepEqual(fetched, []);
  time = at;
  assert.equal(await worker.refresh(matches), at + 15000);
  assert.deepEqual(fetched, ['due']);
  assert.equal(jobs.length, 0);
  time = at + 15000;
  await worker.refresh(matches);
  assert.equal(jobs[0].fixture.startTime, startTime);
  time = at + 60000;
  assert.equal(await worker.refresh(matches), startTime - 90 * 60000);
  assert.deepEqual(fetched, ['due','due']);
});

test('toss-list viewers receive snapshots for toss-only IDs and refreshed values on later cycles',async()=>{
  let time=0,value=10;const fetched=[],ingested=[];
  const worker=createTossSnapshotRefresher({now:()=>time,fetchSnapshot:async id=>{fetched.push(id);return {value};},
    ingestSnapshot:async(id,data)=>ingested.push({id,...data})});
  const matches=[{matchId:'toss-only',status:'live'}];
  await worker.refresh(matches);assert.equal(fetched.length,0);
  await worker.refresh(matches,{watchingFeed:true});assert.deepEqual(ingested,[{id:'toss-only',value:10}]);
  time=9999;await worker.refresh(matches,{watchingFeed:true});assert.equal(fetched.length,1);
  time=10000;value=20;await worker.refresh(matches,{watchingFeed:true});assert.equal(ingested.at(-1).value,20);
});

test('detail subscribers are refreshed even when absent from the match list',async()=>{
  const fetched=[];
  const worker=createTossSnapshotRefresher({fetchSnapshot:async id=>{fetched.push(id);return {};},ingestSnapshot:async()=>{}});
  await worker.refresh([],{subscribedIds:['detail-only']});assert.deepEqual(fetched,['detail-only']);
});

test('overlapping refreshes coalesce and failed feeds do not publish invented snapshots',async()=>{
  let finish,calls=0;const ingested=[];
  const worker=createTossSnapshotRefresher({fetchSnapshot:async()=>{calls++;return new Promise(resolve=>{finish=resolve;});},
    ingestSnapshot:async(id,data)=>ingested.push(data)});
  const first=worker.refresh([{id:'one',status:'live'}],{watchingFeed:true});
  await Promise.resolve();
  await worker.refresh([{id:'one',status:'live'}],{watchingFeed:true});
  assert.equal(calls,1);finish({error:'HTTP 401'});await first;assert.equal(ingested.length,0);
});

test('completed list cards warm gradually while upcoming cards retain a slower cadence',async()=>{
  let time=0;const fetched=[];
  const worker=createTossSnapshotRefresher({now:()=>time,fetchSnapshot:async id=>{fetched.push(id);return {};},ingestSnapshot:async()=>{}});
  const matches=[{id:'soon',status:'upcoming'},...['a','b','c'].map(id=>({id,status:'ended'}))];
  await worker.refresh(matches,{watchingFeed:true});assert.deepEqual(fetched,['soon','a','b']);
  time=10000;await worker.refresh(matches,{watchingFeed:true});assert.deepEqual(fetched,['soon','a','b','c']);
  time=60000;await worker.refresh(matches,{watchingFeed:true});assert.equal(fetched.at(-1),'soon');
});

test('subscribed completed toss matches do not re-poll every 10s once fetched', async () => {
  let time = 0;
  const fetched = [];
  const worker = createTossSnapshotRefresher({
    now: () => time,
    fetchSnapshot: async id => { fetched.push(id); return {}; },
    ingestSnapshot: async () => {},
  });
  const matches = [{ id: 'ended-toss', status: 'completed', inPlay: false }];
  await worker.refresh(matches, { subscribedIds: ['ended-toss'] });
  assert.deepEqual(fetched, ['ended-toss']);
  time = 15000;
  await worker.refresh(matches, { subscribedIds: ['ended-toss'] });
  time = 60000;
  await worker.refresh(matches, { subscribedIds: ['ended-toss'] });
  assert.deepEqual(fetched, ['ended-toss']);
});

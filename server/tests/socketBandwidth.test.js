const test = require('node:test');
const assert = require('node:assert/strict');

function stub(path, exports) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}
let current = { matches: [], total: 0 };
let bundleBuilder = async id => ({ matchId: id, cricket: { teams: {} }, toss: null, session: null, crex: null });
const builders = {
  getMatchBundlePayload: (...args) => bundleBuilder(...args),
  ...Object.fromEntries(['Cricket', 'Toss', 'Tennis', 'Session'].map(feed => [`get${feed}MatchesPayload`, async () => structuredClone(current)])),
};
let currentSocketUser = null;
let cricketMatches = [];
const immediateMatchFetches = [];
stub('../middleware/auth', { resolveBearerUser: async () => ({ user: currentSocketUser }) });
stub('../db/prisma', {});
stub('../services/dataCache', { getCricketMatches: () => cricketMatches });
stub('../services/matchPayloadService', builders);
stub('../services/scraper-crex', {});
stub('../services/scraper-tennisliveload', {
  triggerImmediateMatchFetch: (matchId, opts) => immediateMatchFetches.push({ matchId, opts }),
});
const service = require('../services/socketService');

function setup() {
  const io = { engine: { clientsCount: 0 }, sockets: { sockets: new Map(), adapter: { rooms: new Map() } },
    use() {}, on(event, fn) { this[event] = fn; },
    to(room) { return { emit: (event, data) => {
      for (const id of io.sockets.adapter.rooms.get(room) || []) io.sockets.sockets.get(id).emit(event, data);
    } }; },
  };
  service.init(io);
  function connect(id, feedDeltas = true) {
    const handlers = new Map();
    const socket = { id, connected: true, rooms: new Set(), handshake: { auth: { feedDeltas } }, sent: [],
      on(event, fn) { handlers.set(event, fn); },
      emit(event, data) { this.sent.push({ event, data }); },
      receive(event, data) { return handlers.get(event)(data); },
      join(room) { this.rooms.add(room); const members = io.sockets.adapter.rooms.get(room) || new Set(); members.add(id); io.sockets.adapter.rooms.set(room, members); },
      leave(room) { this.rooms.delete(room); io.sockets.adapter.rooms.get(room)?.delete(id); },
    };
    io.sockets.sockets.set(id, socket);
    io.engine.clientsCount++;
    io.connection(socket);
    return socket;
  }
  return { connect, io };
}

test('mixed clients get lossless feeds; duplicate requests and unchanged polls send nothing', async () => {
  const { connect } = setup();
  current = { matches: Array.from({ length: 100 }, (_, i) => ({ matchId: String(i), matchName: `A${i} v B${i}`, price: 2 })), total: 100 };
  const modern = connect('modern'), legacy = connect('legacy', false);
  await Promise.all([modern.receive('feed:cricket'), legacy.receive('feed:cricket')]);
  assert.equal(modern.sent[0].event, 'cricket:matches');
  await modern.receive('feed:cricket');
  await service.broadcastAllMatches();
  assert.equal(modern.sent.length, 1);
  current.matches[0].price = 1.5;
  await service.broadcastAllMatches();
  assert.equal(modern.sent.at(-1).event, 'feed:delta');
  assert.equal(modern.sent.at(-1).data.changed.length, 1);
  assert.equal(legacy.sent.at(-1).event, 'cricket:matches');
  const { applyFeedDelta } = await import('../../frontend/src/utils/feedDelta.js');
  assert.deepEqual(applyFeedDelta(modern.sent[0].data, modern.sent[1].data), legacy.sent[1].data);
  await modern.receive('feed:cricket', { force: true });
  assert.equal(modern.sent.at(-1).event, 'cricket:matches');
  await modern.receive('feed:unsubscribe', 'cricket');
  const count = modern.sent.length;
  current.matches[1].price = 3;
  await service.broadcastAllMatches();
  assert.equal(modern.sent.length, count);
});

test('duplicate in-flight subscriptions build once and leaving during a build does not rejoin', async () => {
  const { connect } = setup();
  const socket = connect('viewer');
  let resolveBundle, calls = 0;
  bundleBuilder = async id => { calls++; return new Promise(resolve => { resolveBundle = () => resolve({ matchId: id, cricket: { odds: 2 } }); }); };
  const first = socket.receive('match:subscribe', { matchId: 'one' });
  await socket.receive('match:subscribe', { matchId: 'one' });
  assert.equal(calls, 1);
  await socket.receive('match:unsubscribe', { matchId: 'one' });
  resolveBundle();
  await first;
  assert.equal(socket.rooms.has('match:one'), false);
  assert.equal(socket.sent.length, 0);
});

test('overlapping ingestion events share a single full-bundle broadcast', async () => {
  const { connect } = setup();
  const socket = connect('viewer');
  socket.join('match:coalesced');
  let calls = 0;
  bundleBuilder = async id => { calls++; await new Promise(resolve => setImmediate(resolve)); return { matchId: id, cricket: { odds: 2 } }; };
  await Promise.all(Array.from({ length: 5 }, () => service.broadcastMatchBundle('coalesced', { force: true })));
  assert.equal(calls, 1);
  assert.equal(socket.sent.length, 1);
});

test('Tennis broadcasts recheck the current plan and remove a downgraded viewer', async () => {
  const { connect } = setup();
  const socket = connect('tennis-subscriber');
  socket.token = 'test-session';
  currentSocketUser = { role: 'user', subPlanSlug: 'pro' };
  const seen = [];
  bundleBuilder = async (id, viewer, sport) => {
    seen.push([viewer?.subPlanSlug, sport]);
    return viewer?.subPlanSlug === 'pro' ? { matchId: id, cricket: { odds: 2 } }
      : { matchId: id, error: 'subscription_required', code: 'SUBSCRIPTION_REQUIRED' };
  };
  await socket.receive('match:subscribe', { matchId: 'tennis-access', sport: 'tennis' });
  assert.equal(socket.rooms.has('match:tennis-access'), true);
  currentSocketUser = { role: 'user', subPlanSlug: 'lite' };
  await service.broadcastMatchBundle('tennis-access', { force: true });
  assert.deepEqual(seen, [['pro', 'tennis'], ['lite', 'tennis']]);
  assert.equal(socket.sent.at(-1).data.code, 'SUBSCRIPTION_REQUIRED');
  assert.equal(socket.rooms.has('match:tennis-access'), false);
  currentSocketUser = null;
});

test('ingestion sees remote viewers while cluster demand replies contain only local viewers',async()=>{
  const previous=process.env.REDIS_URL;
  process.env.REDIS_URL='redis://unused-offline-test';
  try {
    const {io}=setup();
    io.serverSideEmitWithAck=async()=>[{ids:['remote-match','remote-tennis'],tennisIds:['remote-tennis'],clients:2,feeds:['toss']}];
    await service.refreshClusterDemand();
    assert.deepEqual(service.getActiveSubscribedMatchIds(),['remote-match','remote-tennis']);
    assert.deepEqual(service.getActiveSubscribedMatchIds('tennis'),['remote-tennis']);
    assert.equal(service.getConnectedClientsCount(),2);
    assert.equal(service.hasActiveFeedSubscribers('toss'),true);
    let reply;
    io['worker:demand'](value=>{reply=value});
    assert.deepEqual(reply,{ids:[],tennisIds:[],clients:0,feeds:[]});
  }finally{
    if(previous===undefined)delete process.env.REDIS_URL;else process.env.REDIS_URL=previous;
  }
});

test('unchanged bundle poll does not block an immediately following P/L snapshot broadcast', async () => {
  const { connect } = setup();
  let pnl = 100;
  bundleBuilder = async id => ({
    matchId: id,
    cricket: {
      inPlayPnl: { team1: pnl, team2: -pnl },
      deepMetrics: { simplePL: { team1_win: pnl * 2, team2_win: -pnl * 2 } },
    },
  });
  const socket = connect('pl-viewer');
  cricketMatches = [{ matchId: 'live-1', status: 'in-play', inPlay: true }];
  immediateMatchFetches.length = 0;

  await socket.receive('match:subscribe', { matchId: 'live-1', sport: 'cricket' });
  assert.equal(immediateMatchFetches.length, 1);
  assert.equal(socket.sent.length, 1);

  // Ended match with cached snapshot should not trigger an immediate upstream fetch on subscribe
  cricketMatches = [{ matchId: 'ended-1', status: 'ended', inPlay: false }];
  await socket.receive('match:subscribe', { matchId: 'ended-1', sport: 'cricket' });
  assert.equal(immediateMatchFetches.length, 1);

  // Cold-cache ended match (cricket: null) triggers one immediate fetch without odds so first open shows data
  bundleBuilder = async id => ({ matchId: id, cricket: null, toss: null, session: null, crex: null });
  cricketMatches = [{ matchId: 'ended-cold', status: 'ended', inPlay: false }];
  await socket.receive('match:subscribe', { matchId: 'ended-cold', sport: 'cricket' });
  assert.equal(immediateMatchFetches.length, 2);
  assert.equal(immediateMatchFetches[1].matchId, 'ended-cold');
  assert.equal(immediateMatchFetches[1].opts.skipOdds, true);
  assert.equal(immediateMatchFetches[1].opts.coldEnded, true);
});

test('throttled bundle updates schedule a trailing flush instead of dropping fresh P/L', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const { connect } = setup();
  let pnl = 100;
  bundleBuilder = async id => ({
    matchId: id,
    cricket: {
      inPlayPnl: { team1: pnl, team2: -pnl },
      deepMetrics: { simplePL: { team1_win: pnl * 2, team2_win: -pnl * 2 } },
    },
  });
  cricketMatches = [{ matchId: 'live-2', status: 'in-play', inPlay: true }];
  const socket = connect('pl-trailing');
  await socket.receive('match:subscribe', { matchId: 'live-2', sport: 'cricket' });
  assert.equal(socket.sent.length, 1);

  // Snapshot updates 1s later inside the 5s cooldown window: schedules trailing flush
  t.mock.timers.tick(1000);
  pnl = 450;
  const early = await service.broadcastMatchBundle('live-2');
  assert.equal(early, false);
  assert.equal(socket.sent.length, 1);

  // Advance remaining 4s so the trailing timer fires and delivers pnl=450
  t.mock.timers.tick(4000);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(socket.sent.length, 2);
  assert.equal(socket.sent[1].data.cricket.inPlayPnl.team1, 450);

  // After cooldown (at t+10s), an unchanged list-triggered broadcast is a no-op
  // and must NOT consume the cooldown for an actual snapshot arriving right after
  t.mock.timers.tick(5000);
  assert.equal(await service.broadcastMatchBundle('live-2'), false);
  pnl = 900;
  const immediateAfterNoop = await service.broadcastMatchBundle('live-2');
  assert.equal(immediateAfterNoop, true);
  assert.equal(socket.sent.at(-1).data.cricket.deepMetrics.simplePL.team1_win, 1800);
});

test('section bundle deltas send only changed crex updates and suppress duplicate crex frames', async () => {
  const { connect } = setup();
  let crexRuns = '45-1';
  const cricketSection = {
    teamNames: ['Alpha', 'Beta'],
    teams: { Alpha: { trades: Array.from({ length: 50 }, (_, i) => ({ price: 2, size: i + 1 })) } },
  };
  bundleBuilder = async id => ({
    matchId: id,
    cricket: cricketSection,
    toss: { totalMatched: 500 },
    session: { trades: [] },
    crex: { scorecard: { team1: { score: crexRuns } } },
  });

  const modern = connect('bundle-delta-viewer');
  modern.handshake.auth.bundleDeltas = true;
  await modern.receive('match:subscribe', { matchId: 'sec-1', sport: 'cricket' });
  assert.equal(modern.sent.length, 1);
  assert.ok(modern.sent[0].data.cricket);

  // Only CREX changed: patch must omit unchanged cricket/toss/session sections
  crexRuns = '51-1';
  await service.broadcastMatchBundle('sec-1', { force: true });
  assert.equal(modern.sent.length, 2);
  const patch = modern.sent[1].data;
  assert.equal('cricket' in patch, false);
  assert.equal('toss' in patch, false);
  assert.equal('session' in patch, false);
  assert.equal(patch.crex.scorecard.team1.score, '51-1');

  // Matching CREX frame via broadcastCrexForMatch is deduplicated instead of re-sending
  currentSocketUser = { role: 'admin', subPlanSlug: 'pro' };
  modern.token = 'admin-token';
  await service.broadcastCrexForMatch('sec-1', { scorecard: { team1: { score: '51-1' } } });
  assert.equal(modern.sent.length, 2);

  // Newer CREX frame via broadcastCrexForMatch delivers once and updates section baseline
  await service.broadcastCrexForMatch('sec-1', { scorecard: { team1: { score: '57-1' } } });
  assert.equal(modern.sent.length, 3);
  assert.equal(modern.sent[2].event, 'match:crex:sec-1');
  crexRuns = '57-1';
  await service.broadcastMatchBundle('sec-1', { force: true });
  assert.equal(modern.sent.length, 3);
  currentSocketUser = null;
});

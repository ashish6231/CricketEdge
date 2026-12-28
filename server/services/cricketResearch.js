const { marketReading, tossReading, tossMinutes, movements, quality } = require('../shared/cricketResearch.mjs');
const { observeMatchFlow } = require('../utils/preMatchFlow.mjs');
const { providerStartTime, providerTimestamp } = require('../utils/providerTotals.mjs');
const { isScorecardFinal } = require('../shared/cricketResult.mjs');
const { isLiveMatch, isEndedMatch } = require('../shared/matchStatus');

const minute = 60000;
const windows = [['T1',60],['T2',30],['T4',5],['T5',1]];
const tennisWindows = [...windows, ['T3',15]];
const tossWindows = Object.entries(tossMinutes);

function tossDecided(value) {
  return isEndedMatch(value) || isLiveMatch(value) || value?.actualWinner
    || [value?.status, value?.marketStatus].some(status => /^(closed|settled|void|suspended)$/i.test(status))
    || /won (?:the )?toss|toss winner:\s*\S|(?:opted|chose|elected) to (?:bat|bowl|field)/i.test(
      value?.tossText || value?.crex?.tossText || value?.crex?.scorecard?.tossText || '')
    || value?.runners?.some?.(runner => runner?.status === 'WINNER');
}

// Same one-minute windows for the poll scheduler and the DB writer.
function tossObservation(match, now = Date.now()) {
  const start = providerStartTime(match);
  if (!start || tossDecided(match)) return {};
  for (const [stage, minutes] of tossWindows) {
    const at = start - minutes * minute;
    if (now < at) return { nextAt: at };
    if (now < at + minute) return { stage, nextAt: at + minute };
  }
  return {};
}

// Wake the idle worker for short pre-match windows without polling every match all hour.
function tennisObservation(match, now = Date.now()) {
  const start = providerStartTime(match);
  if (!start || isScorecardFinal(match)) return {};
  if (isLiveMatch(match)) return { stage: 'T6' };
  let nextAt = start > now ? start : undefined;
  for (const [stage, minutes] of tennisWindows) {
    const at = start - minutes * minute;
    if (now >= at && now < at + minute) return { stage, nextAt: at + minute };
    if (at > now && at < nextAt) nextAt = at;
  }
  return { nextAt };
}

// Background polling must not depend on a browser room or the first-pick lock.
function researchCadence(match, now = Date.now()) {
  const start = providerStartTime(match);
  if (!start || isScorecardFinal(match)) return 0;
  const left = start-now;
  if (left > 62*minute || left < -65*minute) return 0;
  if (isLiveMatch(match) || left <= 2*minute) return 10000;
  if (windows.some(([,m])=>Math.abs(left-m*minute)<=minute)) return 15000;
  return 30000;
}

function stageKeys(info, snapshot, detail, at, sport = 'cricket') {
  const start = providerStartTime(info);
  if (!start || [info,info.crex,snapshot,detail].some(isScorecardFinal)) return [];
  if (sport === 'toss') {
    const { stage } = tossObservation(info, at);
    return stage && !tossDecided(snapshot) && !tossDecided(detail) ? [stage] : [];
  }
  const left = start-at;
  if (sport === 'tennis') {
    const stage = isLiveMatch(snapshot) ? 'T6' : tennisObservation(info, at).stage;
    return stage ? [stage] : [];
  }
  const card = detail?.scorecard;
  const overs = [card?.team1,card?.team2].map(t=>{
    const value = String(t?.overs ?? '').trim().match(/^\(?(\d+)(?:\.([0-6]))?\)?$/);
    return value ? +value[1]*6 + Number(value[2] || 0) : null;
  });
  const live = isLiveMatch(info) || isLiveMatch(snapshot) || overs.some(n=>n>0);
  if (live) {
    const stages = ['T6'];
    // Never assign the second innings or later balls to an earlier milestone.
    if (!Number(card?.target) && overs.filter(n=>n>0).length===1) {
      const balls = Math.max(...overs);
      if (balls===6) stages.push('T7');
      if (balls===18) stages.push('T8');
    }
    return stages;
  }
  const stages = windows.filter(([,m])=>left<=m*minute && left>(m-1)*minute).map(([k])=>k);
  const toss = detail?.tossText || card?.tossText || info.tossText || snapshot.tossText || '';
  if (left<=60*minute && /(?:toss winner:\s*\S|won the toss|opt(?:ed)? to (?:bat|bowl|field))/i.test(toss)
    && !/pending|not yet|to be decided|no toss/i.test(toss)) stages.push('T3');
  return stages;
}

// Separate table so large trade ladders are never included in settings or socket broadcasts.
function createResearchStore(db, sport = 'cricket') {
  // Cricket, toss and tennis may share the same provider ID.
  const storageId = id => sport === 'cricket' ? String(id) : sport + ':' + id;
  let ready;
  const saved = new Map();
  function init() {
    if (!ready) ready = db.$executeRaw`CREATE TABLE IF NOT EXISTS CricketResearch (
      matchId VARCHAR(96) NOT NULL, startMs BIGINT NOT NULL, stage CHAR(2) NOT NULL,
      observedMs BIGINT NOT NULL, payload LONGTEXT NOT NULL,
      PRIMARY KEY (matchId,startMs,stage)
    ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin`.catch(error=>{ready=null; throw error;});
    return ready;
  }
  async function observe(id, info, snapshot, detail, receivedAt=Date.now(), market=snapshot) {
    if (!info || snapshot?.error || snapshot?._seeded || !Array.isArray(snapshot?.teamNames) ||
        snapshot.teamNames.length<2 || !snapshot.teams) return;
    const at=providerTimestamp(snapshot.serverTime) ?? (sport === 'toss' ? providerTimestamp(snapshot.observedAt) : null) ?? receivedAt;
    const start=providerStartTime(info);
    if (detail?.observedAt > at || at-detail?.observedAt>90000) detail=null;
    if (detail && Object.hasOwn(detail,'fixtureTossText')) {
      detail={...detail,tossText:detail.fixtureTossText,scorecard:{...detail.scorecard,tossText:detail.fixtureTossText}};
    }
    const keys=stageKeys(info,snapshot,detail,at,sport);
    if (sport === 'toss') {
      const received = providerTimestamp(receivedAt);
      const sourceStart = providerStartTime(snapshot);
      if (!keys.length || !received || tossObservation(info, received).stage !== keys[0]
        || (sourceStart && sourceStart !== start) || (snapshot.matchId != null && String(snapshot.matchId) !== String(id))
        || snapshot.teamNames.length !== 2 || new Set(snapshot.teamNames).size !== 2) return;
    } else if (keys.includes('T5')) {
      // Only cricket and tennis have a final pre-start minute at T5.
      keys.push('P0');
    }
    for (const stage of keys) {
      const key=[id,start,stage].join(':');
      const closing = stage==='P0';
      if (closing ? saved.get(key)>=at : saved.get(key)<=at) continue;
      const row=sport === 'toss' ? tossReading(snapshot,at,info) : marketReading(snapshot,at,info,detail);
      if (!row.teams.some(t=>t.pnl!=null || t.volume!=null || t.bets!=null)
        && !(sport === 'toss' && (row.teams.some(t=>t.trades?.length) || row.netSupport || row.trueMarketLoad))) return;
      if (sport === 'cricket' && at < start && (closing || /^T[1-5]$/.test(stage))) {
        // Keep the windows from the same ingest tick in the shared checkpoint.
        // Delayed messages must not overwrite a valid pre-start close.
        const received = providerTimestamp(receivedAt);
        if (!received || received >= start) continue;
        row.matchId = String(id);
        row.receivedAt = received;
        // Unchanged polls can retain an older tracker timestamp. In that
        // case capture only this tick's verified stakes, never V2 liabilities.
        row.preMatchFlow = market.preMatchFlow?.at === at ? market.preMatchFlow :
          observeMatchFlow({ ...market, matchId:id, startTime:start, crex:detail || info.crex,
            observedAt:at }, received);
      }
      await init();
      if (closing) {
        // Cricket team comparisons need the actual provider fields and ladder.
        // Previously saved movement-only baselines remain useful for deltas.
        const baseline = sport === 'cricket' ? row : {
          teams:row.teams.map(t=>({name:t.name,volume:t.volume,load:t.load,pnl:t.pnl,ratio:t.ratio})),
        };
        const payload=JSON.stringify({...baseline,at,stage,start});
        await db.$executeRaw`INSERT INTO CricketResearch (matchId,startMs,stage,observedMs,payload)
          VALUES (${storageId(id)},${start},${stage},${at},${payload})
          ON DUPLICATE KEY UPDATE payload=IF(observedMs < VALUES(observedMs),VALUES(payload),payload),
          observedMs=GREATEST(observedMs,VALUES(observedMs))`;
        saved.set(key,Math.max(at,saved.get(key) ?? 0));
      } else {
        const payload=JSON.stringify({...row,stage,start,quality:quality(row)});
        // Retain the earliest sample even when workers finish out of order.
        await db.$executeRaw`INSERT INTO CricketResearch (matchId,startMs,stage,observedMs,payload)
          VALUES (${storageId(id)},${start},${stage},${at},${payload})
          ON DUPLICATE KEY UPDATE payload=IF(observedMs > VALUES(observedMs),VALUES(payload),payload),
          observedMs=LEAST(observedMs,VALUES(observedMs))`;
        saved.set(key,Math.min(at,saved.get(key) ?? Infinity));
      }
      if (saved.size>8000) saved.delete(saved.keys().next().value);
    }
  }
  async function history(id, start) {
    await init();
    const key = storageId(id);
    const startMs = providerTimestamp(start);
    const records = startMs
      ? await db.$queryRaw`SELECT payload FROM CricketResearch WHERE matchId=${key}
          AND startMs=${startMs} ORDER BY observedMs,stage`
      : await db.$queryRaw`SELECT payload FROM CricketResearch WHERE matchId=${key}
          AND startMs=(SELECT MAX(startMs) FROM CricketResearch WHERE matchId=${key}) ORDER BY observedMs,stage`;
    const all=records.map(r=>JSON.parse(r.payload));
    const rows=all.filter(r=>r.stage!=='P0');
    const close=all.find(r=>r.stage==='P0');
    return {rows,movements:movements(rows,close,sport),
      ...(sport==='cricket' && close?.signals && close.at<close.start ? {preMatch:close} : {})};
  }
  return {observe,history};
}
module.exports={createResearchStore,stageKeys,researchCadence,tennisObservation,tossObservation};

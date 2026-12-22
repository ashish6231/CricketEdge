const {providerStartTime}=require('./providerTotals.mjs');
const {isEndedStatus,isTerminalOrLiveStatus,isLiveStatus}=require('../shared/matchStatus');
const { getLeaguePnlRule } = require('../shared/leaguePnlRules.mjs');
const { isScorecardFinal } = require('../shared/cricketResult.mjs');

// In the opening minutes, poll at the normal live cadence even without a viewer.
// The normalizer continues to accept the first valid signal after this window.
function needsOpeningPoll(match, cached, now = Date.now()) {
  if (cached?.firstCricketPrediction || !getLeaguePnlRule(match)?.direction ||
      [match, match?.crex, cached, cached?.crex].some(isScorecardFinal)) return false;
  const start = providerStartTime(match);
  if (start != null && start - now <= 120000 && now - start <= 300000) return true;
  return Boolean((match.inPlay || isLiveStatus(match.status)) && !cached?.inPlay && !isLiveStatus(cached?.status));
}

const ENDED_REFRESH_MS=24*60*60*1000;
function shouldCapturePreMatch(match,{now=Date.now(),lookAheadMs=6*3600000,includeStarted=false}={}) {
  const start=providerStartTime(match);
  if(includeStarted && start!=null && start<=now)
    return !isEndedStatus(match?.status);
  return start!=null && start>now && start-now<=lookAheadMs && !match?.inPlay
    && !isTerminalOrLiveStatus(match?.status);
}
function snapshotPollingPolicy(match,{subscribed=false,hasSnapshot=false,liveIdleMs=60000,upcomingMs=180000,endedMs=ENDED_REFRESH_MS,now=Date.now(),capturePending=false}={}){
  if(isEndedStatus(match?.status)){
    return {refreshMs:subscribed&&!hasSnapshot?0:endedMs,fetchToss:false};
  }
  const live=Boolean(match?.inPlay||isLiveStatus(match?.status));
  const nearStart=shouldCapturePreMatch(match,{now,lookAheadMs:10*60000});
  return {refreshMs:subscribed?0:capturePending?30000:live?liveIdleMs:nearStart?Math.min(upcomingMs,30000):upcomingMs,fetchToss:subscribed};
}
module.exports={snapshotPollingPolicy,shouldCapturePreMatch,needsOpeningPoll};

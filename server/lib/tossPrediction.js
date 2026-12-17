const CATEGORY = 'toss_prediction';
const PREFIX = CATEGORY + ':';

function tossTeams(snapshot, info) {
  const candidates = [
    snapshot?.teamNames,
    Object.keys(snapshot?.teams || {}),
    [info?.team1, info?.team2],
    String(info?.matchName || snapshot?.matchName || '').split(/\s+v(?:s)?\.?\s+/i),
  ];
  for (const names of candidates) {
    if (!Array.isArray(names) || names.length !== 2 || !names.every(n => typeof n === 'string')) continue;
    const pair = names.map(n => n.trim());
    if (pair.every(n => n && !/^team [12]$/i.test(n)) && pair[0] !== pair[1]) return pair;
  }
  return [];
}

// Save names, never selection indexes. Providers may reverse the teams on refresh.
function selectedTeam(record, teams) {
  const pick = record?.value;
  if (!teams.includes(pick?.winnerName) || !Array.isArray(pick.teams) || !teams.every(name => pick.teams.includes(name))) return null;
  return pick.winnerName;
}

async function readPrediction(db, matchId, teams) {
  const record = await db.siteSettings.findUnique({ where: { key: PREFIX + matchId }, select: { value: true } });
  return { matchId, teams, winnerName: selectedTeam(record, teams) };
}

async function savePrediction(db, matchId, teams, winnerName, actor, ip) {
  const key = PREFIX + matchId;
  return db.$transaction(async tx => {
    const before = await tx.siteSettings.findUnique({ where: { key } });
    const previous = selectedTeam(before, teams);
    if (winnerName === previous && (!before || previous !== null)) return { matchId, teams, winnerName };
    let record;
    if (winnerName === null) {
      record = await tx.siteSettings.delete({ where: { key } });
    } else {
      const data = { value: { teams, winnerName }, updatedBy: actor.userId, category: CATEGORY, isPublic: false };
      record = await tx.siteSettings.upsert({ where: { key }, create: { key, ...data }, update: data });
    }
    await tx.adminAuditLog.create({ data: {
      adminId: actor.userId, adminEmail: actor.email, action: 'toss_prediction',
      targetType: 'toss', targetId: record.id, targetIdentifier: matchId,
      changesBefore: { winnerName: previous }, changesAfter: { winnerName },
      reason: winnerName === null ? 'Restored automatic toss prediction' : 'Selected ' + winnerName,
      ipAddress: ip || '',
    } });
    return { matchId, teams, winnerName };
  }, { isolationLevel: 'Serializable' });
}

module.exports = { CATEGORY, PREFIX, tossTeams, readPrediction, savePrediction };

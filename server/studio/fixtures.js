const { randomUUID } = require('node:crypto');
const { labelKey } = require('./scoring');
const { formats, genders } = require('./analytics');
const { venueLocation } = require('./venues');

const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,95}$/;

function historyCompetition(name) {
  const competition = name?.replace(/\s+20\d{2}(?:\/\d{2})?$/, '');
  return labelKey(competition) === 'twenty20 big bash' ? 'Big Bash League' : competition;
}

function bad(message) {
  return Object.assign(new Error(message), { status: 400 });
}

function optionalText(value, max, field) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.length > max) throw bad('Invalid ' + field + '.');
  return value.trim() || null;
}

function sourceLink(value) {
  const text = optionalText(value, 500, 'source URL');
  if (!text) return null;
  let url;
  try { url = new URL(text); } catch { throw bad('Enter a valid source URL.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw bad('Use an HTTP or HTTPS source URL.');
  return url.href;
}

function coordinate(value, min, max) {
  if (value == null || value === '') return null;
  const coordinate = Number(value);
  if (!Number.isFinite(coordinate) || coordinate < min || coordinate > max) throw bad('Invalid venue coordinates.');
  return coordinate;
}

function manualLineups(value) {
  if (value == null) return { status: 'unconfirmed', teamA: [], teamB: [] };
  if (typeof value !== 'object' || !['unconfirmed', 'probable', 'confirmed'].includes(value.status)) throw bad('Invalid lineup status.');
  const parseSide = side => {
    if (!Array.isArray(side) || side.length > 26 || (value.status === 'confirmed' && side.length !== 11)) {
      throw bad('A squad can have up to 26 players. A confirmed XI must have exactly 11.');
    }
    const roster = side.map(p => {
      const name = optionalText(p?.name, 160, 'player name');
      const key = optionalText(p?.key, 96, 'Cricsheet player ID');
      if (!name || (key && !idPattern.test(key))) throw bad('Invalid player entry.');
      return { name, key };
    });
    if (new Set(roster.map(p => p.key || labelKey(p.name))).size !== roster.length) throw bad('Remove duplicate squad entries.');
    return roster;
  };
  const teamA = parseSide(value.teamA);
  const teamB = parseSide(value.teamB);
  const ids = [...teamA, ...teamB].map(p => p.key).filter(Boolean);
  if (new Set(ids).size !== ids.length) throw bad('A player ID cannot appear on both sides.');
  const source = sourceLink(value.source);
  if (value.status === 'confirmed' && !source) throw bad('Provide a source for the confirmed XI.');
  return { status: value.status, teamA, teamB, source };
}

function fixtureInput(body) {
  if (!body || typeof body !== 'object') throw bad('Enter fixture details.');
  const teamA = optionalText(body.teamA, 160, 'first team');
  const teamB = optionalText(body.teamB, 160, 'second team');
  if (!teamA || !teamB || labelKey(teamA) === labelKey(teamB)) throw bad('Enter two different teams.');
  const format = body.format || null;
  const gender = body.gender || null;
  const status = body.status || 'scheduled';
  if (format && !formats.has(format) || gender && !genders.has(gender)) throw bad('Invalid format or gender.');
  if (!['scheduled', 'live', 'completed', 'postponed', 'cancelled'].includes(status)) throw bad('Invalid fixture status.');
  if (typeof body.startAt !== 'string' || !/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(body.startAt)) throw bad('Enter a start time with a timezone.');
  const startAt = new Date(body.startAt);
  if (!Number.isFinite(+startAt)) throw bad('Invalid start time.');
  const latitude = coordinate(body.latitude, -90, 90);
  const longitude = coordinate(body.longitude, -180, 180);
  if ((latitude == null) !== (longitude == null)) throw bad('Enter both latitude and longitude.');
  return {
    teamA, teamB, format, gender, status, startAt, latitude, longitude,
    competition: optionalText(body.competition, 180, 'competition'),
    venue: optionalText(body.venue, 180, 'venue'),
    venueKey: optionalText(body.venueKey, 191, 'venue ID'),
    sourceUrl: sourceLink(body.sourceUrl),
    lineups: manualLineups(body.lineups),
  };
}

async function saveFixture(prisma, body, id) {
  const data = fixtureInput(body);
  const keys = [...data.lineups.teamA, ...data.lineups.teamB].map(player => player.key).filter(Boolean);
  if (keys.length) {
    const [registry, imported] = await Promise.all([
      prisma.studioIdentity.findMany({ where: { kind: 'player', provider: 'cricsheet', verified: true, entityKey: { in: keys } }, select: { entityKey: true } }),
      prisma.studioAppearance.findMany({ where: { playerKey: { in: keys } }, distinct: ['playerKey'], select: { playerKey: true } }),
    ]);
    const known = new Set([...registry.map(p => p.entityKey), ...imported.map(p => p.playerKey)]);
    if (keys.some(key => !known.has(key))) throw bad('One or more Cricsheet player IDs are unknown.');
  }
  if (!id) return prisma.studioFixture.create({ data: { id: 'manual-' + randomUUID(), provider: 'manual', publicationPaused: true, ...data } });
  return prisma.studioFixture.update({
    where: { id }, data: { ...data, provider: 'manual', publicationPaused: true, inputRevision: { increment: 1 } },
  });
}

function cachedFixtureInfo(crex, startAt) {
  if (!crex?.matched) return null;
  const rawStart = crex.startTime;
  const number = Number(rawStart);
  const epoch = rawStart && Number.isFinite(number)
    ? number < 10_000_000_000 ? number * 1000 : number
    : typeof rawStart === 'string' ? Date.parse(rawStart) : NaN;
  if (!Number.isFinite(epoch) || Math.abs(epoch - +startAt) > 4 * 3_600_000) return null;
  return crex;
}

async function fromCricEdge(prisma, raw, hintCache = new Map()) {
  const id = String(raw.matchId || raw.id || '');
  const names = String(raw.matchName || '').split(/\s+v(?:s\.?)?\s+/i);
  const teamName = (direct, loaded, fallback) => [direct, loaded, fallback].find(value => typeof value === 'string' && value.trim())?.trim();
  const teamA = teamName(raw.team1, raw.matchLoad?.team1?.name, names[0]);
  const teamB = teamName(raw.team2, raw.matchLoad?.team2?.name, names[1]);
  const startAt = new Date(Number(raw.startTime));
  if (!idPattern.test(id) || !teamA || !teamB || teamA === 'Team 1' || teamB === 'Team 2'
    || !Number.isFinite(+startAt) || +startAt < Date.UTC(2000, 0, 1)) return null;
  const status = ['ended', 'completed'].includes(raw.status) ? 'completed' : raw.inPlay || raw.status === 'live' ? 'live' : 'scheduled';
  const source = raw.studioSource || {};
  const cached = cachedFixtureInfo(raw.crex, startAt);
  const competition = raw.competitionName === 'Other' ? null : raw.competitionName || null;
  const fixtureLabel = cached?.slug || '';
  const internationalTwenty20 = /\binternational twenty20 matches\b/i.test(competition || '');
  const publishedFormat = source.format || (internationalTwenty20 || /\bt20i\b/i.test(fixtureLabel) ? 'T20I' : /\bt20\b/i.test(fixtureLabel) ? 'T20' : null);
  const publishedGender = source.gender || (/\b(?:women|womens|women's)\b/i.test(competition || '') || [teamA, teamB].every(team => /(?:\sW|\sWomen)$/i.test(team))
    ? 'female' : /\bmens\b/i.test(fixtureLabel) ? 'male' : null);
  const venueLabel = [source.venue, cached?.venue].find(value => typeof value === 'string' && value.trim() && value.trim() !== '-')?.trim().slice(0, 180);
  // The 2026 qualifier schedule identifies this feed alias as Upper Mulpani.
  const venue = labelKey(venueLabel) === 'mulpani cricket ground, kathmandu' && /world-cup-qualifier-playoff-2026/i.test(fixtureLabel)
    ? 'Upper Mulpani Cricket Ground' : venueLabel;
  const location = venueLocation(venue);
  const competitionName = historyCompetition(competition);
  const lookupKey = JSON.stringify([competitionName, teamA, teamB]);
  if (!hintCache.has(lookupKey)) {
    const teamKeys = [labelKey(teamA), labelKey(teamB)];
    hintCache.set(lookupKey, prisma.studioHistoryMatch.findMany({
      where: {
        ...(competitionName ? { competition: competitionName } : {}),
        AND: [{ teamAKey: { in: teamKeys } }, { teamBKey: { in: teamKeys } }],
      },
      distinct: ['format', 'gender'], select: { format: true, gender: true }, take: 5,
    }));
  }
  const matching = (await hintCache.get(lookupKey)).filter(item => (!publishedFormat || item.format === publishedFormat) && (!publishedGender || item.gender === publishedGender));
  return {
    id, provider: 'cricedge', teamA: teamA.slice(0, 160), teamB: teamB.slice(0, 160),
    competition: competition?.slice(0, 180) || null, startAt, status,
    format: formats.has(publishedFormat) ? publishedFormat : matching.length === 1 ? matching[0].format : null,
    gender: genders.has(publishedGender) ? publishedGender : matching.length === 1 ? matching[0].gender : null,
    ...(venue ? { venue, latitude: location?.latitude ?? null, longitude: location?.longitude ?? null } : {}),
  };
}

async function syncOneFixture(prisma, match, hints) {
  const data = await fromCricEdge(prisma, match, hints);
  if (!data) return null;
  const { id, ...fields } = data;
  const current = await prisma.studioFixture.findUnique({ where: { id } });
  if (current) {
    if (current.provider !== 'cricedge') return current;
    if (current.lineups?.scope && current.lineups.source?.startsWith('https://www.cricbuzz.com/') &&
      (+fields.startAt !== +current.startAt || fields.teamA !== current.teamA || fields.teamB !== current.teamB)) {
      Object.assign(fields, { lineups: manualLineups(null), sourceUrl: null });
    }
    if (+fields.startAt === +current.startAt) {
      if (fields.format == null) delete fields.format;
      if (fields.gender == null) delete fields.gender;
    } else if (!fields.venue) {
      Object.assign(fields, { venue: null, latitude: null, longitude: null });
    }
    if (Object.entries(fields).every(([key, value]) => value instanceof Date ? +value === +current[key] : value === current[key])) return current;
    const updated = await prisma.studioFixture.updateMany({
      where: { id, provider: 'cricedge', inputRevision: current.inputRevision },
      data: { ...fields, inputRevision: { increment: 1 } },
    });
    if (!updated.count) return prisma.studioFixture.findUnique({ where: { id } });
    return prisma.studioFixture.findUnique({ where: { id } });
  }
  return prisma.studioFixture.upsert({
    where: { id }, create: { id, ...fields, lineups: manualLineups(null) }, update: {},
  });
}

module.exports = { idPattern, bad, sourceLink, optionalText, saveFixture, syncOneFixture, cachedFixtureInfo, historyCompetition };

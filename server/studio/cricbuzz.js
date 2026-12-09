const { labelKey } = require('./scoring');
const { venueLocation } = require('./venues');

const host = 'cricbuzz-cricket.p.rapidapi.com';
const hour = 3_600_000;
const responses = new Map();
let retryAfter = 0;
const isId = id => /^\d+$/.test(String(id));
const teamAliases = new Map([
  ['sharjah warriorz', 'sharjah warriors'], ['auckland aces', 'auckland'],
  ['canterbury kings', 'canterbury'], ['central stags', 'central districts'],
  ['otago volts', 'otago'], ['wellington firebirds', 'wellington'],
]);

function get(path, key, ttl) {
  const now = Date.now();
  const cached = responses.get(path);
  if (cached?.expiresAt > now) return cached.promise;
  if (retryAfter > now) return Promise.resolve(null);

  const entry = { expiresAt: now + ttl };
  entry.promise = fetch('https://' + host + path, {
    headers: { 'x-rapidapi-key': key, 'x-rapidapi-host': host },
    redirect: 'error',
    signal: AbortSignal.timeout(2500),
  }).then(async response => {
    if (response.ok && response.status !== 204) return await response.json();
    if ([401, 403, 429].includes(response.status)) {
      const seconds = Number(response.headers.get('retry-after'));
      retryAfter = Date.now() + Math.max(hour, Number.isFinite(seconds) ? seconds * 1000 : 0);
    }
    return null;
  }).catch(() => {
    entry.expiresAt = Date.now() + 5 * 60_000;
    return null;
  });

  responses.delete(path);
  responses.set(path, entry);
  if (responses.size > 160) responses.delete(responses.keys().next().value);
  return entry.promise;
}

function teamKey(name) {
  const key = labelKey(name).replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+(?:w|womens)$/, ' women');
  return teamAliases.get(key) || key;
}

function matchFromSchedule(payload, fixture) {
  const wanted = [fixture.teamA, fixture.teamB].map(teamKey).sort().join('|');
  const matches = new Map();
  for (const group of payload?.typeMatches || []) {
    for (const listing of group.seriesMatches || []) {
      const series = listing.seriesAdWrapper;
      for (const item of series?.matches || []) {
        const match = item.matchInfo;
        if (!match || !isId(match.matchId)) continue;
        if (['T20', 'T20I'].includes(fixture.format) && match.matchFormat && !['T20', 'T20I'].includes(match.matchFormat)) continue;
        if (!Number.isFinite(Number(match.startDate)) || Math.abs(Number(match.startDate) - +fixture.startAt) > 3 * hour) continue;
        const teams = [match.team1?.teamName, match.team2?.teamName];
        if (teams.map(teamKey).sort().join('|') !== wanted) continue;
        const women = /\bwomen(?:s|'s)?\b/i.test(group.matchType + ' ' + series.seriesName + ' ' + teams.join(' '));
        if (fixture.gender === 'male' && women) continue;
        if (fixture.gender === 'female' && !women) continue;
        matches.set(String(match.matchId), { ...match, seriesId: match.seriesId || series.seriesId, category: labelKey(group.matchType), women });
      }
    }
  }
  return matches.size === 1 ? matches.values().next().value : null;
}

function names(players) {
  const valid = new Map();
  for (const entry of Array.isArray(players) ? players : []) {
    const name = typeof entry?.name === 'string' ? entry.name.trim() : '';
    if (!entry?.isHeader && !entry?.isheader && name && name.length <= 160) valid.set(labelKey(name), { name });
  }
  return [...valid.values()];
}

function roster(groups) {
  const participants = new Map();
  const playing = new Map();
  for (const group of Array.isArray(groups) ? groups : []) {
    if (!/^(?:playing (?:xi|11)|bench|squad|probable (?:xi|11))$/i.test(group.category?.trim())) continue;
    const isPlaying = /^playing/i.test(group.category.trim());
    for (const player of names(group.player)) {
      const identity = labelKey(player.name);
      participants.set(identity, player);
      if (isPlaying) playing.set(identity, player);
    }
  }
  return { participants: [...participants.values()].slice(0, 26), playing: [...playing.values()] };
}

function squadsFromMatch(payload, match, fixture) {
  const first = roster(payload?.team1?.players);
  const second = roster(payload?.team2?.players);
  if (!first.participants.length && !second.participants.length) return null;
  const confirmed = first.playing.length === 11 && second.playing.length === 11;
  const reversed = teamKey(match.team1.teamName) !== teamKey(fixture.teamA);
  const sides = reversed ? [second, first] : [first, second];
  const players = side => confirmed ? side.playing : side.participants;
  return {
    status: confirmed ? 'confirmed' : 'probable',
    scope: 'match',
    teamA: players(sides[0]),
    teamB: players(sides[1]),
    source: 'https://www.cricbuzz.com/live-cricket-scores/' + match.matchId,
  };
}

async function seriesSquads(match, fixture, key) {
  if (!isId(match.seriesId)) return null;
  const path = '/series/v1/' + match.seriesId + '/squads';
  const data = await get(path, key, 12 * hour);
  if (!Array.isArray(data?.squads)) return null;
  const squads = [];
  let format = '';
  for (const row of data.squads) {
    if (row.isHeader) format = labelKey(row.squadType);
    else if (isId(row.squadId)) squads.push({ ...row, format });
  }
  const squadFor = async (team) => {
    if (!isId(team?.teamId)) return [];
    const matching = squads.filter(row => String(row.teamId) === String(team.teamId));
    const sameFormat = matching.filter(row => row.format === labelKey(match.matchFormat) || match.matchFormat === 'T20' && row.format === 't20i');
    const choices = sameFormat.length ? sameFormat : matching.filter(row => row.format === '');
    if (choices.length !== 1) return [];
    const result = await get(path + '/' + choices[0].squadId, key, 12 * hour);
    return names(result?.player).slice(0, 26);
  };
  const teams = [match.team1, match.team2];
  if (teamKey(match.team1.teamName) !== teamKey(fixture.teamA)) teams.reverse();
  const [teamA, teamB] = await Promise.all(teams.map(squadFor));
  if (!teamA.length && !teamB.length) return null;
  return { status: 'probable', scope: 'series', teamA, teamB, source: 'https://www.cricbuzz.com/cricket-series/' + match.seriesId };
}

async function refreshCricbuzzFixture(prisma, fixture) {
  const key = process.env.CRICBUZZ_RAPIDAPI_KEY?.trim();
  if (!key || fixture.provider !== 'cricedge' || fixture.publicationPaused ||
    !['scheduled', 'live', 'completed'].includes(fixture.status)) return fixture;
  if (+fixture.startAt < Date.now() - 2 * 24 * hour) return fixture;
  if (fixture.lineups?.status === 'confirmed' && fixture.venue && fixture.format && fixture.gender) return fixture;

  const list = { scheduled: 'upcoming', live: 'live', completed: 'recent' }[fixture.status];
  const match = matchFromSchedule(await get('/matches/v1/' + list, key, hour / 2), fixture);
  if (!match) return fixture;

  const fields = {};
  const { ground, city } = match.venueInfo || {};
  if (!fixture.venue && typeof ground === 'string' && ground.trim()) {
    fields.venue = [ground, city].filter(value => typeof value === 'string' && value.trim()).join(', ').slice(0, 180);
    const location = venueLocation(fields.venue);
    if (location && fixture.latitude == null && fixture.longitude == null) {
      fields.latitude = location.latitude;
      fields.longitude = location.longitude;
    }
  }
  if (!fixture.gender && match.women) fields.gender = 'female';
  if (!fixture.format && (match.matchFormat === 'T20I' || match.matchFormat === 'T20' && match.category === 'international')) fields.format = 'T20I';
  if (!fixture.format && match.matchFormat === 'T20' && ['domestic', 'league'].includes(match.category)) fields.format = 'T20';

  if (fixture.lineups?.status !== 'confirmed') {
    const ttl = fixture.status === 'scheduled' && +fixture.startAt - Date.now() > 2 * hour ? 3 * hour : hour / 4;
    const lineups = squadsFromMatch(await get('/mcenter/v1/' + match.matchId + '/teams', key, ttl), match, fixture)
      || (fixture.status === 'scheduled' ? await seriesSquads(match, fixture, key) : null);
    if (lineups && JSON.stringify(lineups) !== JSON.stringify(fixture.lineups)) fields.lineups = lineups;
  }
  if (!Object.keys(fields).length) return fixture;
  if (!fixture.sourceUrl) fields.sourceUrl = 'https://www.cricbuzz.com/live-cricket-scores/' + match.matchId;

  await prisma.studioFixture.updateMany({
    where: { id: fixture.id, inputRevision: fixture.inputRevision, provider: 'cricedge', publicationPaused: false },
    data: { ...fields, inputRevision: { increment: 1 } },
  });
  return await prisma.studioFixture.findUnique({ where: { id: fixture.id } }) || fixture;
}

module.exports = { refreshCricbuzzFixture, matchFromSchedule, squadsFromMatch };

const { createHash } = require('node:crypto');
const {
  getFilters, filterHistory, historyOrder, venueStats, teamStats, playerStats, squadMatchups, sample, resultRow, ratio,
} = require('./analytics');
const { labelKey } = require('./scoring');
const { weatherForFixture } = require('./weather');
const { venueLocation } = require('./venues');
const { createExpertAnalysis } = require('./expertAnalysis');
const { predictWinner } = require('./winnerPrediction');
const { historyCompetition } = require('./fixtures');
const { resolveLineups, historicalTeamNames } = require('./recordedLineups');

const reportSchemaVersion = 5;

const cricsheet = { name: 'Cricsheet ball-by-ball and Register', url: 'https://cricsheet.org/', license: 'https://cricsheet.org/licensing/' };

async function venueIdentity(prisma, fixture, where) {
  if (fixture.venueKey) return fixture.venueKey;
  if (!fixture.venue || !where) return null;
  const mappings = await prisma.studioIdentity.findMany({
    where: { kind: 'venue', label: fixture.venue, verified: true }, distinct: ['entityKey'],
    select: { entityKey: true }, take: 2,
  });
  if (mappings.length === 1) return mappings[0].entityKey;
  if (mappings.length > 1) return null;
  const candidates = await prisma.studioHistoryMatch.findMany({
    where: { ...where, OR: [fixture.venue, ...(venueLocation(fixture.venue)?.names || [])].map(name => ({ venue: name })), venueKey: { not: null } },
    distinct: ['venueKey'], select: { venueKey: true }, take: 2,
  });
  return candidates.length === 1 ? candidates[0].venueKey : null;
}

async function teamIdentity(prisma, team, where) {
  const key = labelKey(team);
  const mapped = await prisma.studioIdentity.findUnique({
    where: { kind_provider_externalId: { kind: 'team', provider: 'cricedge', externalId: key } },
  });
  if (mapped?.verified) return mapped.entityKey;
  const shortKey = key.replace(/ (?:w|women)$/, '');
  if (where?.gender !== 'female' || shortKey === key) return key;
  const match = await prisma.studioHistoryMatch.findFirst({
    where: { ...where, OR: [{ teamAKey: key }, { teamBKey: key }] }, select: { id: true },
  });
  return match ? key : shortKey;
}

async function historyForTeam(prisma, where, key, take) {
  return prisma.studioHistoryMatch.findMany({
    where: { ...where, OR: [{ teamAKey: key }, { teamBKey: key }] }, orderBy: historyOrder, take,
  });
}

function mappingKey(fixture, side, name) {
  return createHash('sha256').update(JSON.stringify([fixture.id, side, labelKey(name)])).digest('hex');
}

async function identifyPlayer(prisma, fixture, where, player, side, writeMappings) {
  if (player.key || !where) return player.key;
  const id = mappingKey(fixture, side, player.name);
  const query = { kind: 'player', provider: 'studio-squad', externalId: id };
  const mapping = await prisma.studioIdentity.findUnique({ where: { kind_provider_externalId: query } });
  if (mapping?.verified) return mapping.entityKey;
  const team = fixture[side];
  const names = [...new Set([...historicalTeamNames(team), ...(where.gender === 'female' ? [team.replace(/ (?:w|women)$/i, '')] : [])])];
  const candidates = await prisma.studioAppearance.findMany({
    where: { name: player.name, team: { in: names }, match: where, NOT: { playerKey: { startsWith: 'local:' } } },
    distinct: ['playerKey'], select: { playerKey: true }, take: 3,
  });
  if (candidates.length === 1) return candidates[0].playerKey;
  if (writeMappings) {
    await prisma.studioIdentity.upsert({
      where: { kind_provider_externalId: query },
      create: { ...query, label: player.name, metadata: { fixtureId: fixture.id, team: fixture[side], candidates: candidates.map(p => p.playerKey) } },
      update: {},
    });
  }
  return null;
}

async function stylesFor(prisma, rows) {
  const keys = new Set();
  for (const row of rows) {
    for (const i of row.summary.innings) {
      for (const key of [...Object.keys(i.batting), ...Object.keys(i.bowling)]) if (!key.startsWith('local:')) keys.add(key);
    }
  }
  if (!keys.size) return new Map();
  const entries = await prisma.studioIdentity.findMany({
    where: { provider: 'studio-metadata', kind: 'player', verified: true, entityKey: { in: [...keys] } },
    select: { entityKey: true, metadata: true },
  });
  return new Map(entries.map(entry => [entry.entityKey, entry.metadata]));
}

async function historicalPlayer(prisma, where, key, take, extra = {}) {
  if (!where || !key) return [];
  return prisma.studioHistoryMatch.findMany({
    where: { ...where, ...extra, appearances: { some: { playerKey: key } } }, orderBy: historyOrder, take,
  });
}

function narrative(venue, h2h, baseline, language) {
  const messages = [];
  if (venue.averageFirst == null) {
    messages.push(language === 'hi' ? 'तुलनीय मैदान के मैच उपलब्ध नहीं हैं।'
      : language === 'hinglish' ? 'Is venue ke comparable matches available nahi hain.'
        : 'Comparable venue scores are unavailable.');
  } else if (language === 'hi') {
    messages.push(`${venue.eligible} तुलनीय मैचों में पहली पारी का औसत ${venue.averageFirst} रन था।`);
  } else if (language === 'hinglish') {
    messages.push(`${venue.eligible} comparable matches mein first innings average ${venue.averageFirst} runs tha.`);
  } else {
    messages.push(`First innings averaged ${venue.averageFirst} runs across ${venue.eligible} comparable venue matches.`);
  }
  if (venue.sample.count >= 10 && baseline.eligible >= 10 && baseline.averageFirst != null && venue.averageFirst != null) {
    const delta = Number((venue.averageFirst - baseline.averageFirst).toFixed(2));
    messages.push(language === 'hi' ? `प्रतियोगिता का औसत ${baseline.averageFirst} रन था।`
      : language === 'hinglish' ? `Competition baseline ${baseline.averageFirst} runs tha.`
        : `The competition baseline was ${baseline.averageFirst} runs. The venue difference was ${delta > 0 ? '+' : ''}${delta} runs.`);
  }
  if (h2h.sample.count >= 5) {
    messages.push(language === 'hi' ? `इस प्रतिद्वंद्विता में ${h2h.sample.count} मैच उपलब्ध हैं।`
      : language === 'hinglish' ? `${h2h.sample.count} head-to-head matches covered hain.`
        : `The head-to-head sample contains ${h2h.sample.count} matches.`);
  }
  return messages;
}

async function buildReport(prisma, fixture, filters = getFilters(), { writeMappings = false, weather = true } = {}) {
  const where = filterHistory(fixture, filters);
  const [venueId, aKey, bKey] = await Promise.all([
    venueIdentity(prisma, fixture, where), teamIdentity(prisma, fixture.teamA, where), teamIdentity(prisma, fixture.teamB, where),
  ]);
  const keys = [aKey, bKey];
  const lineups = await resolveLineups(prisma, fixture, aKey, bKey);
  const query = (fields, take = filters.limit) => where ? prisma.studioHistoryMatch.findMany({
    where: { ...where, ...fields }, orderBy: historyOrder, take,
  }) : [];
  const competition = filters.competition || historyCompetition(fixture.competition);
  const [venueRows, aRows, bRows, headRows, baselineRows, forecast, latest] = await Promise.all([
    venueId ? query({ venueKey: venueId }) : [],
    where ? historyForTeam(prisma, where, aKey, filters.limit) : [],
    where ? historyForTeam(prisma, where, bKey, filters.limit) : [],
    query({ AND: [{ teamAKey: { in: keys } }, { teamBKey: { in: keys } }] }),
    competition ? query({ competition }, 50) : [],
    weather ? weatherForFixture(prisma, fixture) : null,
    where ? prisma.studioHistoryMatch.aggregate({ where, _count: { _all: true }, _min: { playedOn: true }, _max: { playedOn: true } }) : null,
  ]);

  const players = [];
  const playerRows = new Map();
  const mappedPlayers = new Set();
  const duplicateKeys = new Set();
  const scopes = new Map();
  for (const side of ['teamA', 'teamB']) {
    for (const player of lineups[side] || []) {
      const key = await identifyPlayer(prisma, fixture, where, player, side, writeMappings);
      if (key && mappedPlayers.has(key)) duplicateKeys.add(key);
      if (key) mappedPlayers.add(key);
      players.push({ ...player, key, side, team: fixture[side] });
    }
  }
  await Promise.all(players.map(async player => {
    if (!player.key || duplicateKeys.has(player.key)) {
      player.key = null;
      return;
    }
    const [recent, atVenue, versus] = await Promise.all([
      historicalPlayer(prisma, where, player.key, filters.limit),
      venueId ? historicalPlayer(prisma, where, player.key, filters.limit, { venueKey: venueId }) : [],
      where ? historicalPlayer(prisma, where, player.key, filters.limit, {
        OR: [{ teamAKey: player.side === 'teamA' ? bKey : aKey }, { teamBKey: player.side === 'teamA' ? bKey : aKey }],
      }) : [],
    ]);
    scopes.set(player.key, { recent, atVenue, versus });
    for (const row of [...recent, ...atVenue, ...versus]) playerRows.set(row.id, row);
  }));
  const styles = await stylesFor(prisma, [...venueRows, ...playerRows.values()]);
  const venue = venueStats(venueRows, styles);
  const baseline = venueStats(baselineRows);
  const home = teamStats(aRows, aKey, venueId);
  const away = teamStats(bRows, bKey, venueId);
  const head = teamStats(headRows, aKey, venueId);
  const h2h = { sample: head.sample, winA: head.totals.win, winB: head.totals.loss, ties: head.totals.tie, noResults: head.totals['no result'], recent: headRows.map(row => resultRow(row, aKey)) };
  const playerAnalysis = players.map(player => {
    const scope = scopes.get(player.key);
    const stats = playerStats(scope?.recent || [], player, { ...fixture, venueKey: venueId }, styles);
    if (scope) {
      stats.byVenue = venueId ? playerStats(scope.atVenue, player, {}, styles) : null;
      stats.byOpposition = playerStats(scope.versus, player, {}, styles);
    }
    return stats;
  });
  const matchups = squadMatchups([...playerRows.values()], players);
  const warnings = [];
  if (!where) warnings.push('Historical analysis requires a T20 or T20I fixture with a confirmed match category.');
  if (venue.sample.count < 10) warnings.push('Venue sample is below 10 matches.');
  if (h2h.sample.count < 5) warnings.push('Head-to-head sample is below 5 matches.');
  if (players.some(p => !p.key)) warnings.push('Some squad names need a verified player ID.');
  if (forecast?.status === 'stale') warnings.push('The weather forecast is cached and may be outdated.');
  const { pitch, editorial, sourceUrl } = fixture;
  const report = {
    schemaVersion: reportSchemaVersion, matchId: fixture.id,
    status: !where || venue.sample.count === 0 || !aRows.length || !bRows.length || lineups?.status !== 'confirmed' ? 'partial' : 'ready',
    dataThrough: latest?._max.playedOn?.toISOString().slice(0, 10) || null,
    match: {
      id: fixture.id, teamA: fixture.teamA, teamB: fixture.teamB, competition: fixture.competition, format: fixture.format,
      gender: fixture.gender, venue: fixture.venue, venueKey: venueId, startAt: fixture.startAt.toISOString(), status: fixture.status,
    },
    coverage: {
      count: latest?._count._all || 0, from: latest?._min.playedOn?.toISOString().slice(0, 10) || null,
      format: where?.format || null, gender: where?.gender || null, window: filters.limit,
      season: filters.season || null, competition: filters.competition || null,
    },
    overview: { h2h, narratives: Object.fromEntries(['en', 'hi', 'hinglish'].map(lang => [lang, narrative(venue, h2h, baseline, lang)])) },
    venueAnalysis: { ...venue, baseline: { competition, sample: baseline.sample, averageFirst: baseline.averageFirst } },
    teamAnalysis: [{ ...home, team: fixture.teamA }, { ...away, team: fixture.teamB }],
    playerAnalysis, matchups, weather: forecast,
    pitchObservation: pitch || { status: 'unavailable' },
    lineups: { status: lineups.status || 'unconfirmed', source: lineups.source || null, scope: lineups.scope || null,
      records: lineups.records || null, teamA: lineups.teamA || [], teamB: lineups.teamB || [] },
    editorialAnalysis: editorial || null, warnings,
    sources: [cricsheet, ...(forecast?.source && forecast.status !== 'unavailable' ? [forecast.source] : []),
      ...(sourceUrl ? [{ name: 'Fixture source', url: sourceUrl }] : []),
      ...(lineups.source && lineups.source !== sourceUrl && lineups.source !== cricsheet.url ? [{ name: 'Lineup source', url: lineups.source }] : []),
      ...(pitch?.source ? [{ name: 'Pitch observation', url: pitch.source }] : [])],
  };
  return { ...report, expertAnalysis: createExpertAnalysis(report) };
}

async function generateReport(prisma, fixture, { publish = true } = {}) {
  const snapshot = await buildReport(prisma, fixture, getFilters(), { writeMappings: true });
  const generatedAt = new Date();
  const version = fixture.reportSequence + 1;
  return prisma.$transaction(async tx => {
    const updated = await tx.studioFixture.updateMany({
      where: { id: fixture.id, inputRevision: fixture.inputRevision, reportSequence: fixture.reportSequence,
        ...(publish ? { publicationPaused: false } : {}) },
      data: { reportSequence: version, ...(publish ? { publishedVersion: version } : {}) },
    });
    if (!updated.count) return null;
    const report = { ...snapshot, generatedAt: generatedAt.toISOString(), reportVersion: version };
    await tx.studioReport.create({ data: {
      fixtureId: fixture.id, version, generatedAt, status: snapshot.status, inputRevision: fixture.inputRevision, snapshot: report,
    } });
    return report;
  });
}

async function latestPublished(prisma, fixture) {
  if (!fixture.publishedVersion) return null;
  const row = await prisma.studioReport.findUnique({
    where: { fixtureId_version: { fixtureId: fixture.id, version: fixture.publishedVersion } },
    select: { snapshot: true, inputRevision: true },
  });
  if (!row?.snapshot) return null;
  const snapshot = row.snapshot;
  const expertAnalysis = snapshot.expertAnalysis || createExpertAnalysis(snapshot);
  return { ...snapshot, expertAnalysis: { ...expertAnalysis, prediction: expertAnalysis.prediction || predictWinner(snapshot) }, stale: row.inputRevision < fixture.inputRevision };
}

async function pairDetails(prisma, where, batterId, bowlerId, take) {
  const rows = await prisma.studioHistoryMatch.findMany({
    where: { ...where, AND: [batterId, bowlerId].map(playerKey => ({ appearances: { some: { playerKey } } })) },
    orderBy: historyOrder, take,
  });
  const totals = { runs: 0, balls: 0, outs: 0, dots: 0, boundaries: 0 };
  const matching = [];
  for (const row of rows) {
    let exists = false;
    for (const innings of row.summary.innings.filter(i => !i.superOver)) {
      const pair = innings.pairs.find(p => p.batter === batterId && p.bowler === bowlerId);
      if (!pair) continue;
      exists = true;
      for (const key of Object.keys(totals)) totals[key] += pair[key];
    }
    if (exists) matching.push(row);
  }
  return matching.length ? { ...totals, sample: sample(matching), average: ratio(totals.runs, totals.outs), strikeRate: ratio(totals.runs, totals.balls, 100) } : null;
}

module.exports = { buildReport, generateReport, latestPublished, historicalPlayer, stylesFor, pairDetails, cricsheet, reportSchemaVersion };

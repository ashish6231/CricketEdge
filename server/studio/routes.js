const express = require('express');
const jwt = require('jsonwebtoken');
const { createHash } = require('node:crypto');
const rateLimit = require('express-rate-limit');
const prisma = require('../db/prisma');
const { verifyToken } = require('../middleware/auth');
const { getCricketMatches, getCricketSnapshot, getCrexDetail } = require('../services/dataCache');
const { computeMatchLoad, getCricketMatchesPayload } = require('../services/matchPayloadService');
const { getFilters, filterHistory, historyOrder, venueStats, playerStats, resultRow } = require('./analytics');
const { buildReport, generateReport, latestPublished, stylesFor, historicalPlayer, pairDetails, reportSchemaVersion } = require('./reports');
const { idPattern, bad, sourceLink, optionalText, saveFixture, syncOneFixture, cachedFixtureInfo } = require('./fixtures');
const { coverage } = require('./importer');
const { synchronizeHistory } = require('./jobs');
const { studioAvailable } = require('./config');
const { createExpertAnalysis } = require('./expertAnalysis');
const { refreshCricbuzzFixture } = require('./cricbuzz');

const router = express.Router();
const audience = 'cricedge-studio';
const tokenHash = req => createHash('sha256').update(req.get('Authorization') || '').digest('base64url');
const studioSecret = process.env.JWT_SECRET + ':cricedge-studio';
const buildingReports = new Map();

function publicError(status, message) {
  return Object.assign(new Error(message), { status });
}

async function currentReport(fixture) {
  const current = await latestPublished(prisma, fixture);
  if (fixture.publicationPaused || current && !current.stale && current.schemaVersion >= reportSchemaVersion) return current;
  if (!buildingReports.has(fixture.id)) {
    const build = generateReport(prisma, fixture).finally(() => buildingReports.delete(fixture.id));
    buildingReports.set(fixture.id, build);
  }
  try {
    const generated = await buildingReports.get(fixture.id);
    return generated || await latestPublished(prisma, await byId(fixture.id)) || current;
  } catch (error) {
    console.warn('[Studio] Could not refresh report:', fixture.id, error.code || error.name);
    return current;
  }
}

async function upcomingMarket(fixture) {
  if (fixture.provider !== 'cricedge' || fixture.status !== 'scheduled' || +fixture.startAt <= Date.now()) return null;
  const match = getCricketMatches().find(item => String(item.matchId) === fixture.id);
  if (!match) return null;

  // Use the same summary fields already shown on the public Cricket fixture cards.
  const snapshot = await getCricketSnapshot(fixture.id).catch(() => null);
  const load = computeMatchLoad(snapshot?.error ? null : snapshot, match);
  const selections = [load.team1, load.team2];
  if (!load.totalMatched && selections.every(team => team.odds == null)) return null;
  return { matched: load.totalMatched || null, selections: selections.map(({ name, odds }) => ({ name, odds })) };
}

function wrap(handler) {
  return async (req, res) => {
    try {
      const value = await handler(req, res);
      return res.json(value);
    } catch (error) {
      if (error.status) return res.status(error.status).json({ message: error.message, code: error.code });
      if (error.code === 'P2025') return res.status(404).json({ message: 'The Studio record was not found.' });
      if (error.code === 'P2021') return res.status(503).json({ message: 'Studio database setup is pending.' });
      console.error('[Studio]', req.method, req.route?.path, error.code || error.name);
      return res.status(500).json({ message: 'CricEdge Studio could not complete this request.' });
    }
  };
}

router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  res.set('X-Robots-Tag', 'noindex, nofollow');
  if (!studioAvailable()) return res.status(503).json({ message: 'CricEdge Studio is available on the local test database.' });
  next();
});
router.use(verifyToken);

router.post('/launch', rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false }), wrap(async req => {
  const id = req.body?.matchId;
  if (id != null && (typeof id !== 'string' || !idPattern.test(id))) throw bad('Invalid match ID.');
  if (id) {
    let fixture = await prisma.studioFixture.findUnique({ where: { id } });
    const cricket = await getCricketMatches();
    const isTarget = item => String(item.matchId || item.id) === id;
    let match = (cricket || []).find(isTarget);
    if (!match && !fixture) {
      const payload = await getCricketMatchesPayload();
      match = payload.matches?.find(isTarget);
    }
    if (match && (!fixture || fixture.provider === 'cricedge')) fixture = await syncOneFixture(prisma, match) || fixture;
    if (!fixture) throw publicError(404, 'Analysis is unavailable for this fixture.');
    await currentReport(await refreshCricbuzzFixture(prisma, fixture));
  }
  return {
    studioAccess: jwt.sign({ session: tokenHash(req) }, studioSecret, {
      algorithm: 'HS256', audience, subject: String(req.user.userId), expiresIn: '8h',
    }),
    path: id ? '/studio/matches/' + encodeURIComponent(id) : '/studio',
  };
}));

router.use((req, res, next) => {
  try {
    const token = req.get('X-CricEdge-Studio');
    const grant = jwt.verify(token, studioSecret, { algorithms: ['HS256'], audience, subject: String(req.user.userId) });
    if (grant.session !== tokenHash(req)) throw new Error('Session changed');
    return next();
  } catch {
    return res.status(403).json({ code: 'STUDIO_LAUNCH_REQUIRED', message: 'Open CricEdge Studio from inside CricEdge.' });
  }
});

async function byId(id) {
  if (!idPattern.test(id)) throw bad('Invalid Studio ID.');
  const fixture = await prisma.studioFixture.findUnique({ where: { id } });
  if (!fixture) throw publicError(404, 'Fixture not found.');
  return fixture;
}

const fixtureSelect = {
  id: true, teamA: true, teamB: true, competition: true, venue: true, startAt: true,
  status: true, format: true, gender: true, publishedVersion: true,
};

function fixtureScores(fixture, feedFixture) {
  if (!['live', 'completed'].includes(fixture.status)) return fixture;
  const cached = getCrexDetail(fixture.id);
  const feed = cachedFixtureInfo(feedFixture?.crex, fixture.startAt);
  if (!cached && !feed) return fixture;
  const scorecard = cached?.scorecard;
  const status = [cached?.status, scorecard?.status, feed?.status].includes('completed') ? 'completed' : fixture.status;
  return {
    ...fixture,
    status,
    crex: {
      team1Name: scorecard?.team1?.name || feed?.team1Name,
      team2Name: scorecard?.team2?.name || feed?.team2Name,
      team1Short: scorecard?.team1?.shortName || feed?.team1Short,
      team2Short: scorecard?.team2?.shortName || feed?.team2Short,
      score1: scorecard?.team1?.score || feed?.score1,
      score2: scorecard?.team2?.score || feed?.score2,
    },
    resultText: status === 'completed' ? scorecard?.matchResult || cached?.statusText || feed?.statusText || null : null,
  };
}

router.get('/coverage', wrap(() => coverage(prisma)));
router.get('/matches', wrap(async req => {
  const archive = req.query.view === 'archive';
  const upcoming = !archive && req.query.view !== 'recent';
  const q = archive ? optionalText(req.query.q, 100, 'search') : null;
  const now = new Date();
  const where = upcoming
    ? { status: { in: ['scheduled', 'live', 'postponed'] }, startAt: { gte: new Date(+now - 86_400_000) } }
    : { startAt: { lt: now }, OR: [{ status: 'completed' }, { status: 'live', startAt: { gte: new Date(+now - 86_400_000) } }] };
  let fixtures = archive ? [] : await prisma.studioFixture.findMany({
    where: { ...where, ...(upcoming ? { OR: [{ publishedVersion: { not: null } }, { publicationPaused: false }] } : { publishedVersion: { not: null } }) },
    select: fixtureSelect, orderBy: { startAt: upcoming ? 'asc' : 'desc' }, take: 100,
  });
  if (fixtures.length) {
    const feed = new Map(getCricketMatches().map(item => [String(item.matchId || item.id), item]));
    fixtures = fixtures.map(fixture => fixtureScores(fixture, feed.get(fixture.id)))
      .filter(fixture => upcoming ? fixture.status !== 'completed' : fixture.status === 'completed');
  }
  if (archive || !upcoming && !fixtures.length) {
    fixtures = await prisma.studioHistoryMatch.findMany({
      ...(q ? { where: { OR: [
        { teamAKey: { contains: q.toLowerCase() } }, { teamBKey: { contains: q.toLowerCase() } },
        { competition: { contains: q } }, { venue: { contains: q } },
      ] } } : {}),
      select: { id: true, playedOn: true, competition: true, venue: true, format: true, gender: true, summary: true },
      orderBy: historyOrder, take: 40,
    }).then(rows => rows.map(row => {
      const { scores, result, winner, method } = resultRow(row);
      return {
        id: 'history-' + row.id, teamA: row.summary.teams[0], teamB: row.summary.teams[1], competition: row.competition,
        venue: row.venue, startAt: row.playedOn, status: 'completed', format: row.format, gender: row.gender,
        scores, result, winner, method,
      };
    }));
  }
  return { fixtures };
}));

async function reportFixture(id) {
  if (id.startsWith('history-') && /^history-\d{1,30}$/.test(id)) {
    const row = await prisma.studioHistoryMatch.findUnique({ where: { id: id.slice(8) } });
    if (!row) throw publicError(404, 'Historical match not found.');
    const [teamA, teamB] = row.summary.teams;
    const { scores, result, winner, method } = resultRow(row);
    const appearances = await prisma.studioAppearance.findMany({ where: { matchId: row.id } });
    const side = team => appearances.filter(p => p.team === team).map(p => ({ key: p.playerKey, name: p.name }));
    return {
      id, teamA, teamB, startAt: row.playedOn, competition: row.competition, venue: row.venue, venueKey: row.venueKey,
      format: row.format, gender: row.gender, status: 'completed', history: true, scores, result, winner, method,
      lineups: { status: 'recorded', teamA: side(teamA), teamB: side(teamB), source: 'https://cricsheet.org/' },
    };
  }
  return byId(id);
}

async function readReport(req, { includeMarket = false } = {}) {
  let fixture = await reportFixture(req.params.id);
  const filters = getFilters(req.query);
  const filtered = Object.values(req.query).some(value => value !== '');
  if (fixture.history) {
    const result = await buildReport(prisma, fixture, filters, { weather: false });
    const { scores, result: outcome, winner, method } = fixture;
    return {
      ...result, match: { ...result.match, scores, result: outcome, winner, method },
      generatedAt: new Date().toISOString(), reportVersion: null,
    };
  }
  if (fixture.provider === 'cricedge' && fixture.status === 'scheduled' && (!fixture.format || !fixture.gender || !fixture.venue)) {
    const feedFixture = getCricketMatches().find(item => String(item.matchId) === fixture.id);
    if (feedFixture) fixture = await syncOneFixture(prisma, feedFixture) || fixture;
  }
  fixture = await refreshCricbuzzFixture(prisma, fixture);
  const canRefresh = ['scheduled', 'live'].includes(fixture.status) || Boolean(fixture.publishedVersion);
  const [published, market] = await Promise.all([
    canRefresh ? currentReport(fixture) : latestPublished(prisma, fixture),
    includeMarket ? upcomingMarket(fixture) : null,
  ]);
  const displayFixture = ['live', 'completed'].includes(fixture.status)
    ? fixtureScores(fixture, getCricketMatches().find(item => String(item.matchId) === fixture.id))
    : fixture;
  const { status, crex, resultText } = displayFixture;
  const display = { status, crex, resultText };
  if (!published) return { status: 'pending', matchId: fixture.id, match: {
    id: fixture.id, teamA: fixture.teamA, teamB: fixture.teamB, competition: fixture.competition,
    venue: fixture.venue, format: fixture.format, gender: fixture.gender, startAt: fixture.startAt.toISOString(), ...display,
  }, market };
  const match = { ...published.match, ...display };
  if (!filtered) return { ...published, match, market };
  const result = await buildReport(prisma, {
    ...published.match, startAt: new Date(published.match.startAt), lineups: published.lineups,
    pitch: published.pitchObservation, editorial: published.editorialAnalysis,
  }, filters, { weather: false });
  const filteredReport = { ...result, match: { ...result.match, ...display }, weather: published.weather, market,
    generatedAt: published.generatedAt, reportVersion: published.reportVersion, filtered: true };
  return { ...filteredReport, expertAnalysis: { ...createExpertAnalysis(filteredReport), prediction: published.expertAnalysis.prediction } };
}

router.get('/matches/:id/report', wrap(req => readReport(req, { includeMarket: true })));
for (const [path, key] of Object.entries({
  overview: 'overview', venue: 'venueAnalysis', teams: 'teamAnalysis',
  players: 'playerAnalysis', matchups: 'matchups', weather: 'weather', expert: 'expertAnalysis',
})) {
  router.get('/matches/:id/' + path, wrap(async req => {
    const report = await readReport(req);
    return { matchId: report.matchId, status: report.status, reportVersion: report.reportVersion,
      generatedAt: report.generatedAt, coverage: report.coverage, [key]: report[key] ?? null };
  }));
}

function researchFilter(req) {
  const filters = getFilters(req.query);
  if (!filters.format || !filters.gender) throw bad('Select a format and gender.');
  const asOf = req.query.asOf;
  const valid = asOf == null ? new Date() : getFilters({ from: asOf }).from;
  if (!valid || valid > new Date()) throw bad('Use a historical cutoff date.');
  return { filters, where: filterHistory({ startAt: valid }, filters) };
}

router.get('/players/:id/:discipline(batting|bowling)', wrap(async req => {
  const { where, filters } = researchFilter(req);
  const id = req.params.id;
  if (!idPattern.test(id)) throw bad('Invalid player ID.');
  const rows = await historicalPlayer(prisma, where, id, 1500);
  const styles = await stylesFor(prisma, rows.slice(0, filters.limit));
  const stats = playerStats(rows, { key: id }, {}, styles, rows.slice(0, filters.limit));
  const career = playerStats(rows, { key: id });
  const kind = req.params.discipline;
  return { id, format: where.format, gender: where.gender, sample: stats.sample, careerSample: career.sample,
    career: career[kind], recent: stats[kind], innings: kind === 'batting' ? stats.recentBatting : stats.recentBowling };
}));
router.get('/venues/:id/stats', wrap(async req => {
  const { where, filters } = researchFilter(req);
  if (!idPattern.test(req.params.id)) throw bad('Invalid venue ID.');
  const rows = await prisma.studioHistoryMatch.findMany({
    where: { ...where, venueKey: req.params.id }, orderBy: historyOrder, take: filters.limit,
  });
  return { id: req.params.id, format: where.format, gender: where.gender, stats: venueStats(rows, await stylesFor(prisma, rows)) };
}));
router.get('/matchups/:batterId/:bowlerId', wrap(async req => {
  const { where, filters } = researchFilter(req);
  const { batterId, bowlerId } = req.params;
  if (![batterId, bowlerId].every(id => idPattern.test(id)) || batterId === bowlerId) throw bad('Invalid matchup.');
  return { batterId, bowlerId, format: where.format, gender: where.gender,
    stats: await pairDetails(prisma, where, batterId, bowlerId, filters.limit) };
}));

router.use('/admin', (req, res, next) => {
  if (!['admin', 'superadmin'].includes(req.user.role)) return res.status(403).json({ message: 'Studio administrator access required.' });
  next();
}, rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false }));

router.get('/admin', wrap(async () => {
  const [fixtures, mappings, sync] = await Promise.all([
    prisma.studioFixture.findMany({ orderBy: { updatedAt: 'desc' }, take: 100 }),
    prisma.studioIdentity.findMany({ where: { verified: false }, orderBy: { updatedAt: 'desc' }, take: 100 }),
    prisma.studioSync.findUnique({ where: { id: 'history' }, select: {
      status: true, startedAt: true, completedAt: true, successAt: true, summary: true,
    } }),
  ]);
  return { fixtures, mappings, sync };
}));
router.get('/admin/reports/:id', wrap(async req => {
  const fixture = await byId(req.params.id);
  const reports = await prisma.studioReport.findMany({
    where: { fixtureId: fixture.id }, orderBy: { version: 'desc' }, take: 30,
    select: { version: true, status: true, generatedAt: true, inputRevision: true },
  });
  return { fixture, reports };
}));
router.post('/admin/fixtures', wrap(req => saveFixture(prisma, req.body)));
router.patch('/admin/fixtures/:id', wrap(async req => saveFixture(prisma, req.body, (await byId(req.params.id)).id)));

router.post('/admin/reports/:id/generate', wrap(async req => {
  const fixture = await byId(req.params.id);
  const report = await generateReport(prisma, fixture, { publish: false });
  if (!report) throw publicError(409, 'Fixture changed during generation. Retry with the latest inputs.');
  return report;
}));
router.patch('/admin/reports/:id/pitch', wrap(async req => {
  const { id } = await byId(req.params.id);
  const notes = optionalText(req.body?.notes, 2500, 'pitch notes');
  const source = sourceLink(req.body?.source);
  const observedAt = new Date(req.body?.observedAt || '');
  if (notes && (!source || !Number.isFinite(+observedAt) || +observedAt > Date.now())) {
    throw bad('A pitch observation needs a source and a valid observation time.');
  }
  const pitch = notes ? { status: 'verified', notes, source, observedAt: observedAt.toISOString(), surface: optionalText(req.body.surface, 120, 'surface') } : { status: 'unavailable' };
  await prisma.studioFixture.update({ where: { id }, data: { pitch, publicationPaused: true, inputRevision: { increment: 1 } } });
  return pitch;
}));
router.patch('/admin/reports/:id/editorial', wrap(async req => {
  const { id } = await byId(req.params.id);
  const notes = optionalText(req.body?.notes, 6000, 'editorial');
  const editorial = { text: notes, updatedAt: new Date().toISOString() };
  await prisma.studioFixture.update({ where: { id }, data: { editorial, publicationPaused: true, inputRevision: { increment: 1 } } });
  return editorial;
}));
router.patch('/admin/reports/:id/publication', wrap(async req => {
  const fixture = await byId(req.params.id);
  const version = req.body?.version;
  if (version !== null && (!Number.isSafeInteger(version) || version < 1)) throw bad('Select a report version.');
  if (version !== null && !await prisma.studioReport.findUnique({
    where: { fixtureId_version: { fixtureId: fixture.id, version } }, select: { version: true },
  })) throw publicError(404, 'Report version not found.');
  return prisma.studioFixture.update({
    where: { id: fixture.id },
    data: { publishedVersion: version, publicationPaused: version === null || version !== fixture.reportSequence },
    select: { id: true, publishedVersion: true, publicationPaused: true },
  });
}));

router.post('/admin/mappings/resolve', wrap(async req => {
  const { kind, provider } = req.body || {};
  if (!['player', 'team', 'venue'].includes(kind) || !['studio-squad', 'cricedge', 'studio-metadata'].includes(provider)) {
    throw bad('Invalid mapping provider or kind.');
  }
  const externalId = optionalText(req.body.externalId, 160, 'external ID');
  const entityKey = optionalText(req.body.entityKey, 191, 'entity ID');
  const label = optionalText(req.body.label, 180, 'label');
  if (!externalId || !entityKey || !label) throw bad('Mapping requires an external ID, a verified entity ID and a label.');
  const entity = kind === 'player' ? await prisma.studioAppearance.findFirst({ where: { playerKey: entityKey }, select: { playerKey: true } })
    : await prisma.studioHistoryMatch.findFirst({
      where: kind === 'venue' ? { venueKey: entityKey } : { OR: [{ teamAKey: entityKey }, { teamBKey: entityKey }] },
      select: { id: true },
    });
  if (!entity && !await prisma.studioIdentity.findFirst({ where: { kind, entityKey, provider: 'cricsheet', verified: true } })) {
    throw bad('The target identity is unknown.');
  }
  const key = { kind, provider, externalId };
  const existing = await prisma.studioIdentity.findUnique({ where: { kind_provider_externalId: key } });
  const metadata = {
    ...(existing?.metadata || {}),
    ...(provider === 'studio-metadata' && kind === 'player' ? {
      battingHand: ['left', 'right'].includes(req.body.battingHand) ? req.body.battingHand : null,
      bowlingType: ['pace', 'spin'].includes(req.body.bowlingType) ? req.body.bowlingType : null,
      bowlingArm: ['left', 'right'].includes(req.body.bowlingArm) ? req.body.bowlingArm : null,
    } : {}),
  };
  const data = { entityKey, label, verified: true, metadata };
  const saved = await prisma.studioIdentity.upsert({
    where: { kind_provider_externalId: key }, create: { ...key, ...data }, update: data,
  });
  const fixtureId = existing?.metadata?.fixtureId;
  if (fixtureId) await prisma.studioFixture.updateMany({ where: { id: fixtureId }, data: { inputRevision: { increment: 1 } } });
  return saved;
}));

let importTask;
router.post('/admin/import', wrap(async req => {
  const preset = req.body?.preset || 'daily';
  if (!['full', 'ipl', 't20', 'daily', 'weekly'].includes(preset)) throw bad('Invalid Cricsheet archive.');
  if (importTask) return { status: 'busy' };
  importTask = synchronizeHistory(prisma, { preset }).catch(error => {
    console.warn('[Studio] History import failed:', error.code || error.name);
  }).finally(() => { importTask = null; });
  return { status: 'started' };
}));

module.exports = router;

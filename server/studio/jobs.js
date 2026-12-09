const { importArchive, fixtureAffected } = require('./importer');
const { syncOneFixture } = require('./fixtures');
const { generateReport, reportSchemaVersion } = require('./reports');
const { validCoordinates, venueLocation } = require('./venues');
const { refreshCricbuzzFixture } = require('./cricbuzz');

const schedule = [48, 24, 3].map(hours => hours * 60 * 60 * 1000);
const day = 86_400_000;
const kolkata = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
});

async function refreshAffected(prisma, affected) {
  if (!affected.length) return;
  const upcoming = await prisma.studioFixture.findMany({
    where: { status: 'scheduled', startAt: { gt: new Date() } },
  });
  const changed = upcoming.filter(fixture => fixtureAffected(fixture, affected)).map(fixture => fixture.id);
  if (changed.length) {
    await prisma.studioFixture.updateMany({
      where: { id: { in: changed } }, data: { inputRevision: { increment: 1 } },
    });
  }
}

async function synchronizeHistory(prisma, options) {
  const result = await importArchive(prisma, options);
  await refreshAffected(prisma, result.affected || []);
  const { affected, ...summary } = result;
  return summary;
}

function refreshDue(fixture, previous, now) {
  if (!previous || previous.inputRevision < fixture.inputRevision) return true;
  if (previous.snapshot && previous.snapshot.schemaVersion < reportSchemaVersion) return true;
  const canForecast = validCoordinates(fixture.latitude, fixture.longitude) || venueLocation(fixture.venue);
  if (canForecast && (fixture.status === 'live' || fixture.status === 'scheduled' && +fixture.startAt > now && +fixture.startAt - now < 12 * 3_600_000)) {
    if (now - +previous.generatedAt >= 45 * 60_000) return true;
  }
  if (+fixture.startAt <= now || fixture.status !== 'scheduled') return false;
  return schedule.some(offset => {
    const scheduledAt = +fixture.startAt - offset;
    return now >= scheduledAt && +previous.generatedAt < scheduledAt;
  });
}

function startJobs(prisma, getFixtures) {
  let busy = false;
  let stopped = false;
  const neededReports = async now => {
    const raw = await getFixtures();
    const hints = new Map();
    const candidates = (raw || []).filter(m => {
      const start = Number(m.startTime);
      return Number.isFinite(start) && start > now - day && start < now + 30 * day;
    }).slice(0, 100);
    for (const fixture of candidates) {
      try {
        await syncOneFixture(prisma, fixture, hints);
      } catch (error) {
        console.warn('[Studio] Could not sync fixture:', fixture.matchId, error.code || error.name);
      }
    }
    const fixtures = await prisma.studioFixture.findMany({
      where: {
        publicationPaused: false, startAt: { gt: new Date(now - day), lt: new Date(now + 30 * day) },
        status: { in: ['scheduled', 'live', 'postponed', 'cancelled'] },
      },
      orderBy: { startAt: 'asc' }, take: 100,
    });
    for (const entry of fixtures) {
      if (stopped) break;
      try {
        const fixture = +entry.startAt < now + 2 * day ? await refreshCricbuzzFixture(prisma, entry) : entry;
        const previous = fixture.publishedVersion ? await prisma.studioReport.findUnique({
          where: { fixtureId_version: { fixtureId: fixture.id, version: fixture.publishedVersion } },
          select: { generatedAt: true, inputRevision: true, snapshot: true },
        }) : null;
        if (refreshDue(fixture, previous, now)) await generateReport(prisma, fixture);
      } catch (error) {
        console.warn('[Studio] Could not generate report:', entry.id, error.code || error.name);
      }
    }
  };
  const tick = async () => {
    if (busy || stopped) return;
    busy = true;
    try {
      await neededReports(Date.now());
    } catch (error) {
      console.warn('[Studio] Fixture/report refresh failed:', error.code || error.name);
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(tick, 60_000);
  timer.unref();
  void tick();
  return () => { stopped = true; clearInterval(timer); };
}

function historyPreset(now, state, hasHistory) {
  if (!hasHistory) return 'full';
  const current = Object.fromEntries(kolkata.formatToParts(now).map(({ type, value }) => [type, value]));
  const today = [current.year, current.month, current.day].join('-');
  if (state?.successAt) {
    const parts = Object.fromEntries(kolkata.formatToParts(state.successAt).map(({ type, value }) => [type, value]));
    const previous = [parts.year, parts.month, parts.day].join('-');
    if (Number(current.hour) < 5 || previous === today) return null;
    if (+now - +state.successAt > 31 * day) return 'full';
  }
  if (current.day === '01') return 'full';
  return new Date(today + 'T00:00:00Z').getUTCDay() === 1 ? 'weekly' : 'daily';
}

async function historicalTick(prisma) {
  const [state, hasHistory] = await Promise.all([
    prisma.studioSync.findUnique({ where: { id: 'history' } }),
    prisma.studioHistoryMatch.findFirst({ select: { id: true } }),
  ]);
  if (state?.status === 'processing' && +state.lockUntil > Date.now()) return { status: 'busy' };
  if (['partial', 'failed'].includes(state?.status) && Date.now() - +state.completedAt < 60 * 60 * 1000) {
    return { status: 'retry-later' };
  }
  const preset = historyPreset(new Date(), state, Boolean(hasHistory));
  return preset ? synchronizeHistory(prisma, { preset }) : { status: 'up-to-date' };
}

module.exports = { startJobs, synchronizeHistory, historicalTick, historyPreset, refreshDue };

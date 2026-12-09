const { createReadStream, createWriteStream } = require('node:fs');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const unzipper = require('unzipper');
const { parseMatch, labelKey } = require('./scoring');

const archives = {
  full: 'all_json.zip',
  t20: 't20s_json.zip',
  ipl: 'ipl_json.zip',
  daily: 'recently_added_7_json.zip',
  weekly: 'recently_added_30_json.zip',
};
const leaseMs = 15 * 60 * 1000;

async function readEntry(entry) {
  const chunks = [];
  let size = 0;
  for await (const chunk of entry.stream()) {
    size += chunk.length;
    if (size > 2_000_000) throw new Error('Oversized match file');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function saveMatch(prisma, next) {
  return prisma.$transaction(async tx => {
    const { match, appearances, parsed } = next;
    const current = await tx.studioHistoryMatch.findUnique({
      where: { id: match.id }, select: { revision: true, fileHash: true },
    });
    if (current?.fileHash === match.fileHash || (current && current.revision > match.revision)) return 'skipped';
    await tx.studioHistoryMatch.upsert({
      where: { id: match.id }, create: match, update: { ...match, importedAt: new Date() },
    });
    if (current) {
      await tx.studioHistoryInnings.deleteMany({ where: { matchId: match.id } });
      await tx.studioAppearance.deleteMany({ where: { matchId: match.id } });
    }
    if (appearances.length) {
      await tx.studioAppearance.createMany({ data: appearances.map(p => ({ ...p, matchId: match.id })) });
    }
    for (const innings of parsed) {
      const { deliveries, ...record } = innings;
      const { id } = await tx.studioHistoryInnings.create({ data: { ...record, matchId: match.id }, select: { id: true } });
      if (deliveries.length) {
        await tx.studioDelivery.createMany({ data: deliveries.map(d => ({ ...d, inningsId: id })) });
      }
    }
    return current ? 'corrected' : 'added';
  }, { timeout: 25000 });
}

async function importArchive(prisma, { archive, preset, limit, progress = () => {} } = {}) {
  const startedAt = new Date();
  await prisma.studioSync.upsert({ where: { id: 'history' }, create: { id: 'history', status: 'idle' }, update: {} });
  const lockToken = randomUUID();
  const lock = await prisma.studioSync.updateMany({
    where: { id: 'history', OR: [{ lockUntil: null }, { lockUntil: { lt: startedAt } }] },
    data: { status: 'processing', startedAt, completedAt: null, lockToken, lockUntil: new Date(+startedAt + leaseMs) },
  });
  if (!lock.count) return { status: 'busy' };

  let staging;
  let heartbeat = Date.now();
  const summary = { added: 0, corrected: 0, skipped: 0, ignored: 0, failed: 0, errors: [], affected: [] };
  const affected = new Map();
  try {
    if (!archive) {
      const filename = archives[preset || 'daily'];
      if (!filename) throw new Error('Unknown archive preset');
      staging = await mkdtemp(join(tmpdir(), 'cricedge-cricsheet-'));
      archive = join(staging, filename);
      const response = await fetch('https://cricsheet.org/downloads/' + filename, { signal: AbortSignal.timeout(180_000) });
      if (!response.ok || !response.body) throw new Error('Cricsheet download returned HTTP ' + response.status);
      await pipeline(Readable.fromWeb(response.body), createWriteStream(archive));
    }
    const zip = await unzipper.Open.file(archive);
    const existing = new Map((await prisma.studioHistoryMatch.findMany({ select: { id: true, fileHash: true } }))
      .map(row => [row.id, row.fileHash]));
    let inspected = 0;
    for (const entry of zip.files) {
      const matchId = /^(?:.*\/)?(\d{1,30})\.json$/.exec(entry.path)?.[1];
      if (!matchId || entry.type !== 'File') continue;
      if (limit && inspected >= limit) break;
      inspected++;
      if (Date.now() - heartbeat > 30_000) {
        const renewed = await prisma.studioSync.updateMany({
          where: { id: 'history', lockToken }, data: { lockUntil: new Date(Date.now() + leaseMs) },
        });
        if (!renewed.count) throw new Error('History import lease was lost');
        heartbeat = Date.now();
      }
      try {
        const bytes = await readEntry(entry);
        if (existing.get(matchId) === createHash('sha256').update(bytes).digest('hex')) {
          summary.skipped++;
          continue;
        }
        const next = parseMatch(matchId, bytes);
        if (!next) {
          summary.ignored++;
          continue;
        }
        const status = await saveMatch(prisma, next);
        summary[status]++;
        if (status !== 'skipped') {
          const { format, gender, teamAKey, teamBKey, venueKey } = next.match;
          const key = [format, gender, teamAKey, teamBKey, venueKey].join('/');
          affected.set(key, { format, gender, teams: [teamAKey, teamBKey], venueKey });
        }
      } catch (error) {
        summary.failed++;
        if (summary.errors.length < 25) summary.errors.push({ matchId, error: error.code || error.message.split('\n')[0].slice(0, 150) });
      }
      if (inspected % 100 === 0) progress({ inspected, added: summary.added, corrected: summary.corrected, failed: summary.failed });
    }
    if (!inspected) throw new Error('Archive contains no Cricsheet match files');
    summary.affected = [...affected.values()];
    const status = summary.failed ? 'partial' : 'ready';
    await prisma.studioSync.updateMany({
      where: { id: 'history', lockToken },
      data: {
        status, completedAt: new Date(), ...(status === 'ready' ? { successAt: new Date() } : {}),
        lockToken: null, lockUntil: null,
        summary: { ...summary, affected: summary.affected.length },
      },
    });
    return { status, ...summary };
  } catch (error) {
    await prisma.studioSync.updateMany({
      where: { id: 'history', lockToken },
      data: { status: 'failed', completedAt: new Date(), lockToken: null, lockUntil: null, summary: { error: error.code || error.message } },
    });
    throw error;
  } finally {
    if (staging) await rm(staging, { recursive: true, force: true });
  }
}

async function coverage(prisma) {
  const [groups, sync] = await Promise.all([
    prisma.studioHistoryMatch.groupBy({
      by: ['format', 'gender'], _count: { _all: true }, _min: { playedOn: true }, _max: { playedOn: true },
    }),
    prisma.studioSync.findUnique({
      where: { id: 'history' }, select: { status: true, successAt: true, completedAt: true },
    }),
  ]);
  return {
    groups: groups.map(g => ({
      format: g.format, gender: g.gender, count: g._count._all,
      from: g._min.playedOn?.toISOString().slice(0, 10) || null,
      through: g._max.playedOn?.toISOString().slice(0, 10) || null,
    })),
    sync,
  };
}

function confirmedAliases(rows, kind) {
  const ids = new Set();
  const data = [];
  for (const row of rows) {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(row.identifier || '') || !row.name) continue;
    if (!ids.has(row.identifier)) {
      ids.add(row.identifier);
      data.push({ kind, provider: 'cricsheet', externalId: row.identifier, entityKey: row.identifier, label: row.name.slice(0, 180), verified: true });
    }
    for (const [field, value] of Object.entries(row)) {
      if (!field.startsWith('key_') || !value) continue;
      for (const externalId of value.split(';').map(s => s.trim()).filter(Boolean)) {
        data.push({ kind, provider: field.slice(4), externalId, entityKey: row.identifier, label: row.name.slice(0, 180), verified: true });
      }
    }
  }
  return data;
}

async function importRegister(prisma, entries) {
  const { parse } = require('csv-parse');
  for (const [kind, paths] of Object.entries(entries)) {
    if (!['player', 'venue'].includes(kind)) throw new Error('Invalid register kind');
    const [path, aliasesPath] = Array.isArray(paths) ? paths : [paths];
    const rows = [];
    for await (const row of createReadStream(path).pipe(parse({ columns: true, bom: true, skip_empty_lines: true }))) rows.push(row);
    const identities = confirmedAliases(rows, kind);
    if (aliasesPath) {
      for await (const alias of createReadStream(aliasesPath).pipe(parse({ columns: true, bom: true, skip_empty_lines: true }))) {
        if (!alias.identifier || !alias.name) continue;
        identities.push({ kind, provider: 'cricsheet-alias',
          externalId: createHash('sha256').update(JSON.stringify([alias.identifier, alias.name])).digest('hex'),
          entityKey: alias.identifier, label: alias.name.slice(0, 180), verified: true });
      }
    }
    for (let i = 0; i < identities.length; i += 250) {
      await prisma.studioIdentity.createMany({ data: identities.slice(i, i + 250), skipDuplicates: true });
    }
  }
}

function fixtureAffected(fixture, changes) {
  const teams = new Set([labelKey(fixture.teamA), labelKey(fixture.teamB)]);
  return changes.some(change => change.format === fixture.format && change.gender === fixture.gender &&
    (change.teams.some(team => teams.has(team)) || (change.venueKey && change.venueKey === fixture.venueKey)));
}

module.exports = { importArchive, importRegister, coverage, fixtureAffected, saveMatch };

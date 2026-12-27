const test = require('node:test');
const assert = require('node:assert/strict');
const { needsGeneration } = require('../lib/ensurePrismaClient');
const { getPublicSettings, getSiteModeSync, invalidateSiteSettingsCache } = require('../lib/siteSettings');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

test('restart reuses a generated Prisma client and regenerates after edits or version changes', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-prisma-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const generated = path.join(root, 'node_modules/.prisma/client');
  fs.mkdirSync(generated, { recursive: true });
  fs.mkdirSync(path.join(root, 'prisma'));
  const schema = path.join(root, 'prisma/schema.prisma');
  fs.writeFileSync(schema, '');
  assert.equal(needsGeneration(root), true);
  const manifest = path.join(generated, 'package.json');
  fs.writeFileSync(manifest, JSON.stringify({ version: require('@prisma/client/package.json').version }));
  for (const file of ['index.js', 'default.js', 'schema.prisma']) fs.writeFileSync(path.join(generated, file), '');
  assert.equal(needsGeneration(root), false);
  fs.utimesSync(schema, 1, Date.now() / 1000 + 60);
  assert.equal(needsGeneration(root), true);
  fs.utimesSync(schema, 1, 1);
  fs.writeFileSync(manifest, '{"version":"0.0.1"}');
  assert.equal(needsGeneration(root), true);
});

test('concurrent signup status and warmup share one read and respect invalidation', async t => {
  t.after(invalidateSiteSettingsCache);
  let calls = 0;
  const prisma = { siteSettings: { async findMany({ where }) {
    calls++;
    assert.deepEqual(where.key.in.sort(), ['allowSignups', 'signupMode', 'siteMode', 'siteName']);
    return [{ key: 'siteMode', value: 'free' }, { key: 'allowSignups', value: true }];
  } } };
  const request = () => getPublicSettings(prisma);
  const [result] = await Promise.all([request(), request()]);
  assert.deepEqual(result, { siteMode: 'free', siteName: 'CricEdge', signupMode: 'both' });
  assert.equal(getSiteModeSync(), 'free');
  await request();
  assert.equal(calls, 1);
  invalidateSiteSettingsCache();
  const late = request();
  invalidateSiteSettingsCache();
  await late;
  assert.equal(getSiteModeSync(), 'paid');
  await request();
  assert.equal(calls, 3);
});

test('an initialized DB skips default writes and repairs changed metadata without resetting custom values', async () => {
  const writes = [];
  let plans, settings;
  const db = {
    siteSettings: {
      findMany: async () => settings,
      upsert: async args => writes.push(args),
    },
    subscriptionPlan: {
      findMany: async () => plans,
      upsert: async args => writes.push(args),
    },
    user: { findUnique: async () => ({ id: 1 }) },
  };
  const id = require.resolve('../db/prisma');
  require.cache[id] = { id, filename: id, loaded: true, exports: db };
  const { DEFAULT_PLANS, DEFAULT_SETTINGS, seedDatabase } = require('../seedAdmin');
  plans = DEFAULT_PLANS.map(plan => ({ ...plan, price: 4567, yearlyPrice: 8000 }));
  settings = [...DEFAULT_SETTINGS.map(row => ({ ...row, value: 'custom' })), { key: 'membershipTiersVersion' }];
  await seedDatabase();
  assert.deepEqual(writes, []);
  plans[1].name = 'Old name';
  settings[0].description = 'Old description';
  await seedDatabase();
  assert.equal(writes.length, 2);
  assert.equal(writes[0].update.name, DEFAULT_PLANS[1].name);
  assert.equal('price' in writes[0].update || 'yearlyPrice' in writes[0].update, false);
  assert.equal(writes[1].update.description, DEFAULT_SETTINGS[0].description);
  assert.equal('value' in writes[1].update, false);
});

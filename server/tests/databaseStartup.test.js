const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadEnvironment } = require('../config/environment');
const { prepareDatabase } = require('../scripts/start');
const { migrateSubscriptionPayments } = require('../scripts/migrate_subscription_payments');

function files(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cricedge-test-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  fs.writeFileSync(path.join(root,'.env'), 'DATABASE_URL=mysql://remote/stage\nDIRECT_URL=mysql://remote/stage\nPORT=5001');
  fs.writeFileSync(path.join(root,'.env.local'), 'DATABASE_URL=mysql://localhost/local\nSEED_DATABASE=false\nINGESTION_ENABLED=false');
  return root;
}

test('normal start keeps its configured database, local start uses only the local DB and preserves base settings', t => {
  const root = files(t);
  const normal = {};
  assert.equal(loadEnvironment(normal,root).local,false);
  assert.equal(normal.DATABASE_URL,'mysql://remote/stage');
  assert.equal(normal.INGESTION_ENABLED,undefined);
  const local = {CRICEDGE_USE_LOCAL_DB:'true'};
  assert.equal(loadEnvironment(local,root).local,true);
  assert.equal(local.DATABASE_URL,'mysql://localhost/local');
  assert.equal(local.DIRECT_URL,local.DATABASE_URL);
  assert.equal(local.PORT,'5001');
  assert.equal(local.SEED_DATABASE,'false');
  assert.equal(local.INGESTION_ENABLED,'false');
});

test('local startup cannot silently use remote credentials, even if the local file is missing', t => {
  const root = files(t);
  const run = (env={}) => loadEnvironment({CRICEDGE_USE_LOCAL_DB:'true',...env},root);
  assert.throws(()=>run({NODE_ENV:'production'}), /disabled in production/);
  assert.throws(()=>run({DATABASE_URL:'mysql://remote/stage'}), /conflicting/);
  assert.throws(()=>run({DIRECT_URL:'mysql://remote/stage'}), /conflicting/);
  fs.writeFileSync(path.join(root,'.env.local'),'DATABASE_URL=mysql://remote/stage');
  assert.throws(()=>run(), /local MySQL/);
  fs.unlinkSync(path.join(root,'.env.local'));
  assert.throws(()=>run(), /local MySQL/);
});

test('startup waits for the hourly quota on the same client and runs the required migration before continuing', async t => {
  const warnings = t.mock.method(console, 'warn', () => {});
  const waits = [];
  let requests = 0;
  const prisma = {
    async $connect() {},
    async $executeRawUnsafe(sql) {
      assert.match(sql, /^CREATE TABLE IF NOT EXISTS/);
      if (++requests <= 5) {
        throw Object.assign(new Error('Connection limit reached'), {code:'DB_CONNECTION_QUOTA'});
      }
    },
  };
  await prepareDatabase(prisma, migrateSubscriptionPayments, async ms=>waits.push(ms));
  assert.deepEqual(waits,[60_000,120_000,240_000,300_000,300_000]);
  assert.equal(requests,6);
  assert.doesNotMatch(JSON.stringify(warnings.mock.calls.map(c=>c.arguments)),/interrupted/);
});

test('non-quota failures do not bypass a failed payment migration or enter the quota wait', async () => {
  const ddlError = Object.assign(new Error('Permission denied'), {code:'P2010'});
  const prisma = {
    async $connect() {},
    async $executeRawUnsafe() { throw ddlError; },
  };
  await assert.rejects(prepareDatabase(prisma, migrateSubscriptionPayments, ()=>assert.fail('unexpected quota retry')),ddlError);
});

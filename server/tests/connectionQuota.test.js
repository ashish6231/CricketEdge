const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { connectionQuotaGuard, isPoolUnavailable } = require('../db/connectionQuota');

function setup() {
  const pool = new EventEmitter();
  pool.totalConnections = () => 0;
  const guard = connectionQuotaGuard(pool);
  const run = () => guard.query.$allOperations({ args: 1, query: value => value });
  return { pool, run };
}

const quotaError = {
  cause: { errno: 1226, message: "User 'private_user' has exceeded the 'max_connections_per_hour' resource (current value: 500)" },
};

test('hourly connection quota pauses an empty pool and retries on demand after one minute', t => {
  const { pool, run } = setup();
  let now = 100_000;
  t.mock.method(Date, 'now', () => now);
  const log = t.mock.method(console, 'error', () => {});
  pool.emit('error', quotaError);
  assert.throws(run, isPoolUnavailable);
  now += 59_999;
  pool.emit('error', quotaError);
  assert.throws(run, { code: 'DB_CONNECTION_QUOTA' });
  assert.equal(log.mock.callCount(), 1);
  assert.doesNotMatch(JSON.stringify(log.mock.calls[0].arguments), /private_user/);
  now++;
  assert.equal(run(), 1);
});

test('existing sessions stay available and a fresh connection clears the cooldown', t => {
  const { pool, run } = setup();
  t.mock.method(console, 'error', () => {});
  pool.totalConnections = () => 1;
  pool.emit('error', quotaError);
  assert.equal(run(), 1);
  pool.totalConnections = () => 0;
  assert.throws(run, isPoolUnavailable);
  pool.emit('connection');
  assert.equal(run(), 1);
});

test('network errors and other resource limits do not trigger the hourly connection guard', () => {
  const { pool, run } = setup();
  pool.emit('error', new Error('ECONNRESET'));
  pool.emit('error', { cause: { errno: 1226, message: 'max_queries_per_hour' } });
  assert.equal(run(), 1);
  assert.equal(isPoolUnavailable({ code: 'P2039', meta: { driverAdapterError: { cause: { originalCode: '1267' } } } }), false);
});

test('only a confirmed hourly limit maps the first in-flight pool failure to DB_CONNECTION_QUOTA', async t => {
  const pool = new EventEmitter();
  pool.totalConnections = () => 0;
  t.mock.method(console, 'error', () => {});
  const guard = connectionQuotaGuard(pool);
  const timeout = Object.assign(new Error('Pool timeout'), {code:'P2010', meta:{code:'45028'}});
  const run = query => guard.query.$allOperations({query});
  await assert.rejects(run(async () => { throw timeout; }), timeout);
  await assert.rejects(run(async () => {
    pool.emit('error', quotaError);
    throw timeout;
  }), {code:'DB_CONNECTION_QUOTA'});
});

test('repeated resource exhaustion increases the wait and reconnect resets it', t => {
  const { pool, run } = setup();
  let now = 1000;
  t.mock.method(Date,'now',()=>now);
  t.mock.method(console,'error',()=>{});
  for (const delay of [60000,120000,240000,300000,300000]) {
    pool.emit('error',quotaError);
    now += delay - 1;
    assert.throws(run,{code:'DB_CONNECTION_QUOTA'});
    now++;
    assert.equal(run(),1);
  }
  pool.emit('connection');
  pool.emit('error',quotaError);
  now += 60000;
  assert.equal(run(),1);
});

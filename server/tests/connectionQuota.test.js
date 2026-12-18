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

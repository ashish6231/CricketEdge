const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

// Capture the options passed to the driver without opening a real connection.
const pool = new EventEmitter();
pool.getConnection = () => assert.fail('unexpected database access');
let options;
const id = require.resolve('mariadb');
require.cache[id] = {
  id, filename: id, loaded: true,
  exports: { createPool(config) { options = config; return pool; } },
};
process.env.DATABASE_URL = 'mysql://test:secret@db.example.test/app';
process.env.NODE_ENV = 'development';
process.env.DB_POOL_SIZE = '';
require('../db/prisma');

test('a cold development pool allows the full remote handshake and opens connections on demand', () => {
  assert.equal(options.minimumIdle, 0);
  assert.equal(options.connectionLimit, 3);
  assert.ok(options.connectTimeout >= 15000);
  assert.ok(options.acquireTimeout - 100 >= options.connectTimeout);
  assert.ok(options.pingTimeout >= 1000);
});

test('pool warnings report the driver cause once per outage without exposing credentials', t => {
  const warn = t.mock.method(console, 'warn', () => {});
  const error = Object.assign(new Error('pool initialization failed'), {
    code: 'ER_POOL_NOT_INITIALIZED',
    cause: { code: 'ER_ACCESS_DENIED_ERROR', message: process.env.DATABASE_URL },
  });
  pool.emit('error', error);
  pool.emit('error', error);
  assert.equal(warn.mock.callCount(), 1);
  const warning = JSON.stringify(warn.mock.calls[0].arguments);
  assert.match(warning, /ER_ACCESS_DENIED_ERROR/);
  assert.doesNotMatch(warning, /secret|db\.example\.test/);

  pool.emit('connection');
  pool.emit('error', error);
  assert.equal(warn.mock.callCount(), 2);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const { poolSize } = require('../db/poolSize');

test('production pools default to three and never exceed three connections', () => {
  for (const target of [{ NODE_ENV: 'production' }, { RENDER: 'true' }]) {
    for (const size of [undefined, '', 'bad', '0', '3', '4', '10', '50', '9999']) {
      assert.equal(poolSize({ ...target, DB_POOL_SIZE: size }), 3);
    }
    for (const size of ['1', '2']) {
      assert.equal(poolSize({ ...target, DB_POOL_SIZE: size }), Number(size));
    }
    assert.equal(poolSize({ ...target, DB_POOL_SIZE: '-1' }), 1);
  }
});

test('local pool settings retain their existing defaults and bounds', () => {
  assert.equal(poolSize({}), 4);
  assert.equal(poolSize({ NODE_ENV: 'development', DB_POOL_SIZE: '8' }), 8);
  assert.equal(poolSize({ NODE_ENV: 'test', DB_POOL_SIZE: '100' }), 50);
});

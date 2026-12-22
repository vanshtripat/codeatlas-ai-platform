const assert = require('node:assert/strict');
const db = require('../src/config/db');
const mongoose = require('mongoose');
async function check() {
  for (const [secret, uri, reason] of [['', '', 'JWT_SECRET'], ['short', '', 'JWT_SECRET'],
    [require('crypto').randomUUID(), '', 'MONGODB_URI'], [require('crypto').randomUUID(), 'invalid:private', 'MongoDB connection failed']]) {
    const result = require('node:child_process').spawnSync(process.execPath, [require.resolve('../src/server')], {
      encoding: 'utf8', timeout: 15000, env: { ...process.env, FRONTEND_URL:'https://frontend.example', JWT_SECRET: secret, MONGODB_URI: uri,
        NODE_ENV: 'production', USE_MEMORY_DB: 'true' }
    });
    assert.equal(result.status, 1);
    assert.ok(result.stderr.includes(reason) && !result.stderr.includes('invalid:private'));
  }
  const prod = { NODE_ENV: 'production', USE_MEMORY_DB: 'true' };
  await assert.rejects(db(prod), /MONGODB_URI is required/);
  await assert.rejects(db({ ...prod, MONGODB_URI: 'invalid:private' }),
    err => err.message.includes('connection failed') && !err.message.includes('private'));
  assert.equal(mongoose.connection.readyState, 0);
  await assert.rejects(db({ NODE_ENV: 'development' }), /required/);
  await assert.rejects(db({ NODE_ENV: 'test', MONGODB_URI: 'invalid' }), /USE_MEMORY_DB/);
  try {
    await db({ NODE_ENV: 'test', USE_MEMORY_DB: 'true', MONGODB_URI: 'invalid' });
    assert.equal(mongoose.connection.readyState, 1);
  } finally {
    await db.close();
  }
  assert.equal(mongoose.connection.readyState, 0);
}
check().catch(e => { console.error(e); process.exitCode = 1; });

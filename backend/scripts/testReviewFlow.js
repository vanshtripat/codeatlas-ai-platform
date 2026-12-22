const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
process.env.JWT_SECRET = require('crypto').randomUUID();
const app = require('../src/app');
require('../src/services/aiService').analyzeCode = async () => ({
  overallScore: 88, summary: 'Clear implementation.', strengths: ['Readable'],
  issues: [], learningPoints: ['Add tests']
});

async function run() {
  const db = await MongoMemoryServer.create();
  let server;
  try {
    await mongoose.connect(db.getUri());
    server = app.listen(0, '127.0.0.1');
    await require('events').once(server, 'listening');
    let token;
    async function call(path, status, body) {
      const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/' + path, {
        method: body ? 'POST' : 'GET', body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }
      });
      assert.equal(res.status, status, path + ' returned ' + res.status);
      return res.json();
    }
    await call('reviews', 401);
    const account = { name: 'Tester', email: 'test@example.com', password: 'Example123!' };
    await call('auth/register', 201, account);
    token = (await call('auth/login', 200, account)).token;
    const sourceCode = 'const x = 1;';
    const { review } = await call('reviews', 201, { language: 'javascript', sourceCode });
    const path = 'reviews/' + review.id;
    const draft = (await call(path, 200)).review;
    assert.equal(draft.sourceCode, sourceCode);
    assert.ok(draft.aiResult === null);
    assert.equal((await call('reviews', 200)).reviews.length, 1);
    await call(path + '/analyze', 200, {});
    assert.equal((await call(path, 200)).review.aiResult.overallScore, 88);
    console.log('Review flow passed');
  } finally {
    server?.close();
    await mongoose.disconnect();
    await db.stop();
  }
}
run().catch(err => { console.error(err); process.exitCode = 1; });

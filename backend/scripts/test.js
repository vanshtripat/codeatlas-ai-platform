const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const suites = ['Database', 'Session', 'UserModel', 'ReviewModel', 'E2E', 'ReviewFlow', 'Day21_25', 'AiService', 'Gateway', 'ChatPrompt', 'Explore', 'Retrieval', 'Preserve', 'Quality', 'Repositories'];
// Includes a fully stubbed run of the live verification CLI.
suites.push('Groq','ExplanationEvidence','Basic','Guide','Archive');
let failed = 0;
for (const name of suites) {
  const result = spawnSync(process.execPath, [require.resolve('./test' + name)], {
    stdio: 'inherit',
    env: { ...process.env, NODE_ENV: 'test', JWT_SECRET: randomUUID(), USE_MEMORY_DB: 'true',
      MONGODB_URI: 'mongodb://127.0.0.1:1/test', GEMINI_API_KEY: 'mock', GROQ_ENABLED:'false', GROQ_API_KEY:'', GITHUB_TOKEN: '' }
  });
  if (result.status !== 0) failed++;
  console.log(result.status === 0 ? 'PASS' : 'FAIL', name);
}
console.log(suites.length - failed, 'passed,', failed, 'failed');
process.exitCode = failed ? 1 : 0;

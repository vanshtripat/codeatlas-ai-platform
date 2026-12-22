const { parseUrl, snapshot } = require('../src/services/githubService');
delete process.env.GITHUB_TOKEN;
snapshot(parseUrl('https://github.com/octocat/Hello-World'), async () => {}).then(({fields, files}) => {
  require('node:assert/strict').ok(files.some(f => f.content?.length));
  console.log(fields.activeCommitSha, fields.indexedFileCount, fields.coverage);
}).catch(error => { console.error(error.message); process.exitCode = 1; });

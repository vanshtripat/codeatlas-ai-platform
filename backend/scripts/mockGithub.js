const { createHash } = require('node:crypto');
const assert = require('node:assert/strict');
const commit = 'a'.repeat(40);
const tree = 'b'.repeat(40);
const code = '<script>window.unsafe = true</script>\nexport const title = "A long line of source should scroll inside this viewer without widening the page.";';
function mockGithub({ fixture, routes = false, revision = commit, truncated = false, empty = false } = {}) {
  const blobs = new Map();
  function entry(path, text, mode = '100644') {
    const size = Buffer.byteLength(text);
    const sha = createHash('sha1').update('blob ' + size + '\0' + text).digest('hex');
    blobs.set(sha, Buffer.from(text).toString('base64'));
    return { path, mode, type: 'blob', size, sha };
  }
  const entries = fixture ? Object.entries(fixture).map(([path,body])=>entry(path,body)) : [
    ...(routes?[entry('routes/api.ts', "import express from 'express';\nimport {read} from '../services/read';\nconst router=express.Router();\nrouter.get('/items',(req,res)=>{if(req.query.id) return res.json(read()); else return res.sendStatus(400);});"),entry('services/read.ts','export function read(){ return []; }')]:[]),
    entry('src/lib/main.js', code), entry('README.md', 'Hello'), entry('.env', 'excluded'),
    entry('build/output.js', 'generated'), entry('package.min.js', 'minified'),
    entry('bad.js', 'bad\0file'), entry('image.jpg', 'image'), entry('token.js', 'token="syntheticvalue"'),
    entry('link.js', 'outside', '120000'), { ...entry('large.js', 'large'), size: 200000 },
    { path: 'external', mode: '160000', type: 'commit', sha: commit }
  ];
  return async (url, options) => {
    assert.equal(options.redirect, 'manual');
    const base = 'https://api.github.com/repos/example/demo';
    if (url === base) return Response.json({ legacyTreeFixture:true, private: false, visibility: 'public', size: empty ? 0 : 1, default_branch: 'stable' });
    if (url === base + '/commits/stable') return empty ? new Response(null, { status: 409 }) :
      Response.json({ sha: revision, commit: { tree: { sha: tree } } });
    if (url === base + '/git/trees/' + tree + '?recursive=1') return Response.json({ tree: entries, truncated });
    const sha = url.split('/').pop();
    if (url === base + '/git/blobs/' + sha && blobs.has(sha))
      return Response.json({ content: blobs.get(sha), encoding: 'base64' });
    return new Response(null, { status: 404 });
  };
}
module.exports = { mockGithub, code, commit };

const assert=require('node:assert/strict');
const explore=require('../src/services/explore');
const {architecture}=require('../src/services/architecture');
const graph=architecture(Array.from({length:8},(_,i)=>({path:i+'.js',content:i?
  "import './"+(i-1)+"'; import './"+(i-1)+"';":
  "import './1'; import 'express'; import './missing'; router.get('/test',fn)"})));
assert.equal(explore(graph,'absent'),null);
const result=explore(graph,'0.js');
assert.deepEqual(result.incoming,['1.js']);
assert.deepEqual(result.outgoing.map(e=>e.kind),['internal','external','unresolved']);
assert.deepEqual(result.affected.map(x=>x.path),['1.js','2.js','3.js','4.js','5.js']);
assert.equal(result.affected.at(-1).depth,5);
assert(result.truncated);
assert.deepEqual(result.flows,['GET /test']);
assert.equal(graph.workflows[0].steps[0].start,1);
assert.equal(result.outgoing[0].start,1);
assert.deepEqual(architecture([{path:'package.json',content:'{"dependencies":{"x":"1"}}'}]).manifests,[{path:'package.json',name:'x'}]);
console.log('Graph assertions passed');

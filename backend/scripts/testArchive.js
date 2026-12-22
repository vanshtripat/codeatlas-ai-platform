const assert=require('node:assert/strict');
const {crc32}=require('node:zlib');
const {unpack}=require('../src/services/archive');
const {limits,snapshot,parseUrl}=require('../src/services/githubService');
const {analyze,dataPaths}=require('../src/services/wiki');

// Minimal single-entry STORE fixture, including Unix attributes.
function fixture(name='sample/index.js',kind=0x81a4){
  const bytes=Buffer.from("const User=new mongoose.Schema({email:String});\napp.get('/items',(req,res)=>{const item=req.query.item;return res.json(item)})");
  const header=Buffer.alloc(30),entry=Buffer.alloc(46),end=Buffer.alloc(22);
  header.writeUInt32LE(0x04034b50);
  header.writeUInt16LE(20,4);
  header.writeUInt32LE(crc32(bytes),14);
  header.writeUInt32LE(bytes.length,18);
  header.writeUInt32LE(bytes.length,22);
  header.writeUInt16LE(name.length,26);
  entry.writeUInt32LE(0x02014b50);
  entry.writeUInt16LE(0x314,4);
  header.copy(entry,6,4,30);
  entry.writeUInt16LE(kind,40);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(1,8);
  end.writeUInt16LE(1,10);
  end.writeUInt32LE(46+name.length,12);
  end.writeUInt32LE(30+name.length+bytes.length,16);
  return Buffer.concat([header,Buffer.from(name),bytes,entry,Buffer.from(name),end]);
}
module.exports=fixture;
async function run(){
  const revision='c'.repeat(40);
  const load=(b,overrides)=>unpack(b,async()=>{},revision,{...limits,...overrides});
  for(const b of [Buffer.from('bad'),fixture('../index.js'),fixture('/file.js'),fixture('a.js',0xa1ff),fixture('.env.js'),fixture('vendor/index.js')])
    await assert.rejects(load(b));
  for(const field of ['archive','expanded','fileBytes','bytes','tree'])await assert.rejects(load(fixture(),{[field]:0}));
  const calls=[];
  const request=async(url,options)=>{
    calls.push(url);
    if(calls.length===1)return Response.json({private:false,visibility:'public',default_branch:'main'});
    if(calls.length===2)return Response.json({sha:revision});
    assert.equal(options.headers?.Authorization,undefined);
    assert.equal(url,'https://codeload.github.com/example/demo/zip/'+revision);
    return new Response(fixture());
  };
  const {files}=await snapshot(parseUrl('https://github.com/example/demo'),async()=>{},request);
  assert.equal(calls.length,3);
  const missing={...files[0],blobSha:undefined,content:undefined};
  await require('../src/services/githubService').source(async path=>{
    assert.equal(path,'/contents/index.js?ref='+revision);
    return {type:'file',path:missing.path,size:missing.size,sha:files[0].blobSha,encoding:'base64',content:Buffer.from(files[0].content).toString('base64')};
  },missing);
  assert.equal(missing.content,files[0].content);
  const {graph,schemas}=analyze(files);
  assert.deepEqual(schemas[0].fields,['email']);
  const path=dataPaths(graph.workflows)[0];
  assert.equal(path.steps[0].stage,'HTTP request');
  assert.equal(path.steps.at(-1).start,2);
  assert.equal(path.steps.at(-1).label,'Send JSON response');
  const ai=require('../src/services/aiService');
  process.env.GEMINI_API_KEY='mock';
  let attempts=0;
  ai.analyzeCode=async()=>{attempts++;throw Object.assign(new Error('Forbidden'),{status:403})};
  await assert.rejects(ai.executeResilientAnalysis({repositoryRequest:true,sourceCode:'sample',explanation:{}}));
  assert.equal(attempts,1);
  console.log('Archive, safety, HTTP data path and schema checks passed');
}
if(require.main===module)run().catch(e=>{console.error(e);process.exitCode=1});

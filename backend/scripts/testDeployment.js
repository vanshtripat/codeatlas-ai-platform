const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const net=require('node:net');
const {MongoMemoryReplSet}=require('mongodb-memory-server');
async function run(){
  const socket=net.createServer().listen(0,'127.0.0.1');
  await once(socket,'listening');
  const port=socket.address().port;
  await new Promise(resolve=>socket.close(resolve));
  const origin='https://frontend.example';
  // Ignore real dotenv files. Exercise production startup against an isolated replica set.
  const env={...process.env,JWT_SECRET:require('node:crypto').randomUUID(),FRONTEND_URL:origin,
    PORT:String(port),HOST:'127.0.0.1',NODE_ENV:'production',USE_MEMORY_DB:'true',
    MONGODB_URI:'',GEMINI_API_KEY:'',GROQ_ENABLED:'false',GROQ_API_KEY:'',GITHUB_TOKEN:''};
  const start=()=>spawn(process.execPath,['-e',"require('dotenv').config=()=>({});process.on('message',()=>process.emit('SIGTERM'));process.channel.unref();require('./src/server')"],
    {cwd:require('node:path').resolve(__dirname,'..'),env,stdio:['ignore','pipe','pipe','ipc']});
  const fail=start();
  fail.channel.unref();
  assert.equal((await once(fail,'exit'))[0],1);
  const replica=await MongoMemoryReplSet.create({replSet:{count:1}});
  env.MONGODB_URI=replica.getUri();
  const child=start();
  child.channel.unref();
  try {
    const url='http://127.0.0.1:'+port+'/api/health';
    let response;
    for(let i=0;i<100&&!response;i++){
      await new Promise(r=>setTimeout(r,100));
      response=await fetch(url,{headers:{Origin:origin}}).catch(()=>null);
    }
    assert.equal(response?.status,200);
    if(require('node:fs').existsSync(require('node:path').resolve(__dirname,'../../frontend/dist/index.html'))){
      const html=await fetch(new URL('/repositories/abc',url));
      assert.match(await html.text(),/id="root"/);
    }
    assert.equal((await fetch(url.replace('health','ready'))).status,200);
    assert.equal(response.headers.get('access-control-allow-origin'),origin);
    assert.equal((await fetch(url,{headers:{Origin:'https://other.example'}})).headers.get('access-control-allow-origin'),null);
    const exited=once(child,'exit');
    child.send('shutdown');
    const timer=setTimeout(()=>child.kill(),12000);
    const [code]=await exited;
    clearTimeout(timer);
    assert.equal(code,0);
    console.log('Production configuration, health, CORS and graceful shutdown passed');
  } finally {
    if(child.exitCode===null)child.kill();
    await replica.stop();
  }
}
run().catch(e=>{console.error(e.message);process.exitCode=1});

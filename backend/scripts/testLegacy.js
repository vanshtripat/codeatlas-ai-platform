// Remap historical localhost checks to a temporary server and database.
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const path=require('node:path');
const db=require('../src/config/db');
const mongoose=require('mongoose');
async function run(){
  process.env.JWT_SECRET=require('node:crypto').randomUUID();
  process.env.GEMINI_API_KEY='';
  process.env.GROQ_ENABLED='false';
  const {createServer}=await import('../../frontend/node_modules/vite/dist/node/index.js');
  const vite=await createServer({root:path.resolve(__dirname,'../../frontend'),envDir:false,
    server:{host:'127.0.0.1',port:4179}});
  try{
    await vite.listen();
    await db({NODE_ENV:'test',USE_MEMORY_DB:'true'});
    const uri=mongoose.connection.getClient().s.url;
    if(!/^mongodb:\/\/127\.0\.0\.1:/.test(uri))throw Error('Fixture required');
    for(const day of [4,6,7,8,9,10,14]){
      for(const mod of ['../src/app','../src/routes/authRoutes'])delete require.cache[require.resolve(mod)];
      const server=require('../src/app').listen(0,'127.0.0.1');
      await once(server,'listening');
      try{
        const child=spawn(process.execPath,['-r',__filename,require.resolve('./testDay'+(day===14?'14_15':day))],{
          env:{...process.env,NODE_ENV:'test',MONGODB_URI:uri,LEGACY_API:String(server.address().port),
            LEGACY_WEB:String(vite.httpServer.address().port)},timeout:60000});
        let failed=false,checks=0;
        child.stdout.on('data',data=>{
          const line=data.toString();
          if(/\[FAIL\]|❌/.test(line))failed=true;
          checks+=(line.match(/\[PASS\]/g)||[]).length;
        });
        child.stderr.resume();
        const [code]=await once(child,'exit');
        const ok=!failed&&code===0&&(day!==4||checks===9);
        console.log(day,ok?'passed':'failed',code);
        if(!ok)process.exitCode=1;
      }finally{server.close()}
    }
  }finally{await vite.close();await db.close()}
}
if(require.main===module)run().catch(e=>{console.error(e.message);process.exitCode=1});
else{
  require('dotenv').config=()=>({});
  const request=global.fetch;
  global.fetch=(input,options)=>{
    const url=new URL(input);
    if(url.hostname!=='localhost'||!['5000','5173'].includes(url.port))throw Error('Local tests only');
    url.hostname='127.0.0.1';
    url.port=url.port==='5000'?process.env.LEGACY_API:process.env.LEGACY_WEB;
    return request(url,{...options,redirect:'error'});
  };
}

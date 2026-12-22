const assert=require('node:assert/strict');
const db=require('../src/config/db');
const User=require('../src/models/User');
async function test(){
  process.env.FRONTEND_URL='http://localhost:5173';
  process.env.JWT_SECRET=require('node:crypto').randomUUID();
  await db({NODE_ENV:'test',USE_MEMORY_DB:'true'});
  const server=require('../src/app').listen(0,'127.0.0.1');
  try{
    await require('events').once(server,'listening');
    const url='http://127.0.0.1:'+server.address().port+'/api/auth/';
    let cookie='';
    const call=(path,data,origin=process.env.FRONTEND_URL)=>fetch(url+path,{
      method:data?'POST':'GET',headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify(data)});
    const account={name:'Test',email:'user@example.org',password:'fixture-pass'};
    for(const password of [[],null,'a','é'.repeat(37)])
      assert.equal((await call('register',{...account,password})).status,400);
    assert.equal((await call('register',account)).status,201);
    const login=await call('login',account);
    assert.equal((await login.json()).token,undefined);
    const header=login.headers.get('set-cookie');
    assert.ok(header.includes('HttpOnly')&&header.includes('SameSite=Lax'));
    cookie=header.split(';')[0];
    const accountId=(await (await call('session')).json()).user.id;
    assert.equal((await call('logout',{},'https://other.example')).status,403);
    assert.ok((await call('logout',{})).headers.get('set-cookie').startsWith('atlas=;'));
    const valid=cookie;
    cookie='atlas=bad';
    assert.equal((await call('session')).status,401);
    process.env.JWT_EXPIRES_IN='-1s';
    cookie='atlas='+require('../src/utils/jwt').generateToken(accountId);
    assert.equal((await call('session')).status,401);
    cookie=valid;
    await User.deleteOne({_id:accountId});
    assert.equal((await call('session')).status,401);
    for(let i=0;i<20;i++)await call('login',{});
    assert.equal((await call('login',{})).status,429);
    console.log('Session checks passed');
  }finally{server.close();await db.close()}
}
test().catch(e=>{console.error(e.message);process.exitCode=1});

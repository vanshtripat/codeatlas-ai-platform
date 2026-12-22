// Edge + real app on loopback. Only --live permits remote generation.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright-core');
const db=require('../src/config/db');
const imports=require('../src/services/repositoryService');
const archives=process.argv.includes('--archives');
const workspace=process.argv.includes('--workspace');
const live=!archives&&!workspace && process.argv.includes('--live');
const backupRun=live&&process.argv.includes('--simulate-outage');
const mode=workspace?'workspace':backupRun?'backup':live?'live':process.argv.includes('--fallback')?'controlled':'offline';
const root=path.resolve(__dirname,'../../screenshots/deployment-ready');
fs.mkdirSync(root,{recursive:true});
const origin='http://127.0.0.1:4183';
if(live) require('dotenv').config({path:path.resolve(__dirname,'../.env')});
else Object.assign(process.env,{GEMINI_API_KEY:'fixture',GROQ_ENABLED:'true',GROQ_API_KEY:'fixture',GROQ_MODEL:'controlled-backup'});
Object.assign(process.env,{NODE_ENV:'test',FRONTEND_URL:origin,JWT_SECRET:require('node:crypto').randomUUID()});
delete process.env.GITHUB_TOKEN;
const ledger=path.join(root,'requests.log');
const count=()=>fs.existsSync(ledger)?fs.readFileSync(ledger,'utf8').trim().split('\n').filter(Boolean).length:0;
const network=global.fetch;
let task='setup';
global.fetch=async(input,options={})=>{
  const url=new URL(input.url||input);
  if(url.hostname==='127.0.0.1'||['api.github.com','codeload.github.com'].includes(url.hostname)) return network(input,options);
  if(!live || !['generativelanguage.googleapis.com','api.groq.com'].includes(url.hostname) || count()>=10)
    throw Error('Outside test budget');
  fs.appendFileSync(ledger,task+' '+url.hostname+'\n');
  console.log('Dispatch',count(),task,url.hostname);
  const response=await network(input,{...options,redirect:'error'});
  console.log('Provider HTTP',response.status);
  return response;
};
const ai=require('../src/services/aiService');
const groq=require('../src/services/groq');
const calls=[];
const code=`function calculateTotal(items) {
    let total = 0;

    for (let i = 0; i <= items.length; i++) {
        total += items[i].price;
    }

    return total;
}`;
if(backupRun){
  const realGemini=ai.analyzeCode;
  ai.analyzeCode=async params=>{
    if(task==='file'&&params.model===process.env.GEMINI_FALLBACK_MODEL) return realGemini(params);
    console.log('Simulated outage',params.model);
    throw Object.assign(new Error('Controlled outage'),{status:503});
  };
}
if(!live){
  const fail=()=>{throw Object.assign(new Error('Controlled outage'),{status:503})};
  ai.analyzeCode=async params=>{
    calls.push(params.model);
    if(mode==='controlled'&&task==='review'&&params.model==='gemini-3.5-flash-lite')
      return {summary:'Controlled check of the loop boundary.',overallScore:80,issues:[],strengths:[],learningPoints:[]};
    fail();
  };
  groq.execute=async params=>{
    calls.push('groq');
    if(mode==='offline') fail();
    return {provider:'groq',modelUsed:'controlled-backup',result:require('./mockExplanation')(params)};
  };
}
async function run(){
  let stop,stopAI,server,vite,browser,page;
  const errors=[];
  try{
    await db({NODE_ENV:'test',USE_MEMORY_DB:'true'});
    await imports.initialize();
    stopAI=require('../src/services/explanationService').start(200);
    server=require('../src/app').listen(0,'127.0.0.1');
    await require('node:events').once(server,'listening');
    const makeMock=require('./mockGithub').mockGithub;
    const fixtures=Object.entries(require('./workspaceFixtures')).map(([id,fixture])=>['example/'+id,makeMock({fixture})]);
    const transport=async(url,options)=>{
      const pair=fixtures.find(([id])=>url.includes('/repos/'+id));
      if(pair)return pair[1](url.replace(pair[0],'example/demo'),options);
      return global.fetch(url,options);
    };
    stop=imports.startWorker(200,archives?undefined:workspace?transport:live?undefined:makeMock({routes:true}));
    const {createServer}=await import('../../frontend/node_modules/vite/dist/node/index.js');
    process.env.VITE_API_URL='http://127.0.0.1:'+server.address().port;
    vite=await createServer({root:path.resolve(__dirname,'../../frontend'),envDir:false,
      server:{host:'127.0.0.1',port:4183,strictPort:true}});
    await vite.listen();
    browser=await chromium.launch({channel:'msedge',headless:true});
    page=await browser.newPage({viewport:{width:1440,height:940}});
    page.setDefaultTimeout(12000);
    page.on('pageerror',()=>errors.push('page error'));
    page.on('console',m=>{if(m.type()==='error') errors.push('console error')});
    page.on('response',r=>{if(r.status()>=400) console.log('App HTTP',r.status(),new URL(r.url()).pathname)});
    const click=(name,role='button')=>page.getByRole(role,{name,exact:true}).first().click();
    const seen=(text,timeout=12000)=>page.getByText(text,{exact:false}).first().waitFor({timeout});
    const shot=name=>page.screenshot({path:path.join(root,mode+'-'+name+'.png'),fullPage:true});
    const consent=async()=>{
      await page.locator('.account summary').click();
      await page.getByLabel('Allow Groq backup').check();
      await page.locator('.account summary').click();
    };
    const email='journey@example.com',password='Example123!';
    async function login(){
      await page.waitForURL('**/login');
      await page.locator('input').first().fill(email);
      await page.locator('input').last().fill(password);
      await click('Sign In');
      await page.waitForURL(url=>!url.pathname.includes('login'));
    }
    await page.goto(origin);
    await seen('Create Account');await shot('landing');
    await click('Create Account','link');
    for(const [i,value] of ['Demo Tester',email,password,password].entries()) await page.locator('input').nth(i).fill(value);
    await click('Create Account');
    await login();
    await seen('What would you like');
    assert((await page.context().cookies()).some(c=>c.name==='atlas'&&c.httpOnly));
    await shot('home');
    if(archives)return await require('./verifyArchives')({page,click,seen,shot,assert,calls,errors});
    if(workspace)return await require('./verifyWorkspace')({page,click,seen,shot,assert,calls,errors});
    if(!backupRun && !process.argv.includes('--chat-only')){
      if(mode!=='controlled') await consent();
      task='review';
      await click('Code Review','link');
      await page.getByLabel('Programming Language').selectOption('javascript');
      await page.getByLabel('Review Focus').selectOption('bugs');
      await page.locator('textarea').fill(code);
      await shot('new-review');
      await page.getByRole('button',{name:/Analyze Code/}).click();
      await seen('Assessment Summary',65000);
      const Review=require('../src/models/Review');
      assert.equal(await Review.countDocuments(),1);
      const review=await Review.findOne().lean();
      assert.equal(review.sourceCode,code);
      const result=review.aiResult;
      console.log('Saved review',result.provider,result.modelUsed,'issues',result.issues.length,'score',result.overallScore);
      if(mode!=='controlled'){
        const boundary=result.issues.find(i=>/off.by.one|bound|length|out of range|last index|<=/i.test(i.title+' '+i.explanation));
        if(boundary) {await seen(boundary.title);console.log('Visible boundary finding',boundary.lineStart,boundary.lineEnd)}
        else errors.push('Boundary missing');
      }
      if(mode==='offline') assert.equal(result.provider,'local');
      if(mode==='controlled') assert.deepEqual(calls,['gemini-3.8-flash','gemini-3.5-flash-lite']);
      await shot('review-'+result.provider);
      await page.reload();
      await seen(result.summary.slice(0,32));
      await click('Log out');
      await login();
      await click('Review History','link');
      await click('View Review','link');
      await seen(result.summary.slice(0,32));
      console.log('Review refresh and re-login passed');
    }
    task='import';
    await consent();
    await click('Repositories','link');
    await page.locator('#repo-url').fill('https://github.com/'+(live?'expressjs/cors':'example/demo'));
    await click('Import Repository');
    await seen('What is this project?',90000);
    const Repo=require('../src/models/Repository');
    const repo=await Repo.findOne().lean();
    console.log('Indexed',repo.fullName,repo.indexedFileCount,repo.coverage);
    const repoUrl=page.url();
    async function explain(kind){
      task=kind;
      calls.length=0;
      await click({repository:'Explain with AI',architecture:'Explain Architecture with AI',workflow:'Explain Workflow with AI',file:'Explain File'}[kind]);
      await seen('Explanation completed',65000);
      await page.locator('.explain .finding').first().waitFor();
      const job=await require('../src/models/Explanation').findOne({kind}).lean();
      const supported=job.result.filter(s=>s.references.length);
      console.log(kind,job.provider,job.modelUsed,'cited',supported.length,'omitted',job.result.filter(s=>s.omitted).length,'calls',calls.join(','));
      assert(supported.length>0);
      if(mode==='offline') assert.equal(job.provider,'local');
      if(mode==='controlled') assert.deepEqual(calls,['gemini-3.8-flash','gemini-3.5-flash-lite','groq']);
      await shot(kind+'-'+job.provider);
      return supported[0].text.slice(0,28);
    }
    await shot('overview-without-ai');
    if(live&&process.argv.includes('--chat-only')){
      task='chat';
      await click('Ask CodeAtlas');
      await page.getByLabel('Repository question').fill('What does the cors middleware do?');
      await click('Send');
      await page.locator('.answer').waitFor({timeout:60000});
      await page.locator('.chat article .citation').first().waitFor();
      console.log('Cited answer', (await page.locator('.answer').innerText()).slice(0,180));
      await shot('chat-verified');
      await page.reload();await page.locator('.answer').waitFor();
      return;
    }
    const saved=await explain('repository');
    if(backupRun && process.argv.includes('--repo-only'))return;
    await click('Architecture');
    await seen('System architecture');
    if(!backupRun) await explain('architecture');
    if(live && count()<10){
      task='chat';
      await click('Ask CodeAtlas');
      await page.getByLabel('Repository question').fill('What does the cors middleware do?');
      await click('Send');
      await seen('Source matches',60000);
      await page.locator('.answer,article button:has-text(\"Retry question\")').first().waitFor({timeout:55000});
      console.log('Generated chat answers',await page.locator('.answer').count());
      await shot('chat');
      await click('Architecture');
    }
    await click('Technical Dependencies');
    const focus=page.getByLabel('Focus file');
    await focus.selectOption(live?'lib/index.js':'routes/api.ts');
    await page.locator('.neighbors').first().waitFor();
    await page.getByLabel('Zoom in').click();
    await click('Fit');
    await shot('dependencies');
    await page.locator('.neighbors button[aria-label]').first().click();
    await page.locator('.source-hit').first().waitFor();
    console.log('Source navigation passed');
    await shot('source');
    if(backupRun) await explain('file');
    await click('Architecture');
    await click('Workflows');
    const selector=page.getByLabel('Execution workflow');
    await selector.waitFor();
    const options=await selector.locator('option').allTextContents();
    console.log('Workflows',options.length);
    const index=live?-1:options.findIndex(v=>/configure origin|Read items/i.test(v));
    if(index!==-1) await selector.selectOption({index});
    console.log('Workflow selection',await selector.inputValue());
    assert(await page.locator('.flow .step').count()>=2);
    await explain('workflow');
    if(!live){
      await page.locator('.flow .citation').first().click();
      await seen('Copy code');
      await explain('file');
    }
    task='persistence';
    await page.reload();
    await seen('Explanation completed');
    await click('Log out');
    await login();
    await page.goto(repoUrl);
    await seen(saved);
    console.log('Explanation refresh and re-login passed');
    assert.deepEqual(errors,[]);
    console.log('PASS',mode);
  }catch(e){
    console.error('FAILED',mode,task,e.name,live?'':e.message.slice(0,240),e.stack?.split('\n').filter(l=>l.includes('testJourneys.js')).slice(-2),errors);
    if(page) await page.screenshot({path:path.join(root,mode+'-diagnostic.png')}).catch(()=>{});
    process.exitCode=1;
  }finally{
    await stop?.();await stopAI?.();await browser?.close();await vite?.close();server?.close();await db.close();
    console.log('Real requests used across runs',count());
  }
}
run();

module.exports=async function({page,click,seen,shot,assert,calls,errors}){
  const open=async tab=>page.getByRole('navigation',{name:'Repository',exact:true}).getByRole('button',{name:tab,exact:true}).click();
  async function check(name){
    for(const width of [360,390,768,1024,1366,1440]){
      await page.setViewportSize({width,height:920});
      for(const theme of ['dark','light']){
        await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
        await page.waitForTimeout(120);
        const issues=await page.evaluate(()=>[document.documentElement.scrollWidth>innerWidth,...Array.from(document.querySelectorAll('.diagram-label')).map(b=>b.scrollHeight>b.clientHeight+1||b.scrollWidth>b.clientWidth+1)]);
        if([390,1440].includes(width)||issues.some(Boolean))await shot(name+'-'+width+'-'+theme);
        assert(!issues.some(Boolean),name+' '+width+' '+theme);
      }
    }
  }
  await click('Repositories','link');
  await seen('Upload ZIP');
  await shot('import');
  await page.getByLabel('Browse files').setInputFiles({name:'sample.zip',mimeType:'application/zip',buffer:require('./testArchive')()});
  await shot('zip');
  await click('Explore Repository');
  await seen('What is this project?');
  await open('Database Structure');await seen('email');
  await open('API Documentation');await seen('GET /items');
  await open('Data Flow');await seen('Follow the data');await check('zip-flow');
  await click('Open chat panel');await page.locator('.chat-drawer textarea').waitFor();await click('Close chat');
  await open('Ask CodeAtlas');
  await page.getByLabel('Repository question').fill('Explain index.js');
  await click('Send');await seen('Local source search');
  assert.equal(calls.length,0);
  await shot('zip-chat');
  await page.reload();await seen('Local source search');
  page.once('dialog',d=>d.accept());await click('Delete');await seen('No repositories yet');
  console.log('Private ZIP, local search, reopen and delete passed');
  for(const name of ['expressjs/cors','gothinkster/react-redux-realworld-example-app','gothinkster/node-express-realworld-example-app']){
    await page.locator('#repo-url').fill('https://github.com/'+name);
    await click('Import Repository');await page.waitForURL(/repositories\/[a-f0-9]{24}/);await seen('Indexing continues');await shot('progress');
    await seen('What is this project?',65000);
    const id=name.split('/')[1];
    console.log(id,await page.locator('.intro').innerText());
    await shot(id+'-overview');
    for(const tab of ['Getting Started','Core Components','Architecture','Data Flow','Workflows','Reading Guide']){
      if(!await page.getByRole('button',{name:tab,exact:true}).count()){console.log('Unavailable',id,tab);continue}
      await open(tab);await page.waitForTimeout(250);
      if(['Architecture','Data Flow','Workflows'].includes(tab))await check(id+'-'+tab.replace(' ',''));
      else await shot(id+'-'+tab.replace(' ',''));
    }
    await page.locator('.chapter .citation').first().click();
    await seen('Copy code');await shot(id+'-source');
    await open('Overview');await page.reload();await seen('What is this project?');
    await click('Repositories','link');
  }
  assert.deepEqual(errors,[]);
  console.log('PASS archives');
}

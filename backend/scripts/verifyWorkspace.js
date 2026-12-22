// Reuse the actual importer and the signed-in browser. Only GitHub transport is stubbed for fixtures.
module.exports=async function verify({page,click,seen,shot,assert,calls,errors}){
  async function capture(name,all=false){
    for(const width of all?[390,768,1024,1440]:[1440]){
      await page.setViewportSize({width,height:950});
      for(const theme of all?['dark','light']:['light']){
        await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
        await page.waitForTimeout(130);
        const problems=await page.evaluate(()=>[
          ...(document.documentElement.scrollWidth>innerWidth?['page overflow']:[]),
          ...Array.from(document.querySelectorAll('.diagram-label')).filter(b=>b.scrollHeight>b.clientHeight+1||b.scrollWidth>b.clientWidth+1).map(b=>b.textContent)
        ]);
        await shot(name+'-'+width+'-'+theme);
        assert.deepEqual(problems,[],name+' '+width);
      }
    }
  }
  for(const id of ['express','react','cors']){
    console.log('Testing',id);
    await click('Repositories','link');
    await page.locator('#repo-url').fill('https://github.com/'+(id==='cors'?'expressjs/cors':'example/'+id));
    await click('Import Repository');
    await seen('What is this project?',90000);
    const text=await page.locator('.guide').innerText();
    console.log('Intro',await page.locator('.intro').innerText());
    for(const label of ['Main features','Important folders','Important files','Where to start reading','How to run the project','Technologies used','How it works'])assert(text.includes(label),label);
    for(const label of {express:['Express','Mongoose','PORT','findBook'],react:['React','Vite','src/main.jsx'],cors:['Cross-Origin Resource Sharing','middlewareWrapper','lib/index.js','npm install cors']}[id])assert(text.includes(label),label);
    await capture(id+'-overview',id==='cors');
    await page.locator('.file-row .citation').first().click();
    await seen('Copy code');
    assert.equal(new URL(page.url()).searchParams.get('path'),'README.md');
    await click('Architecture');
    await page.locator('.diagram-label').first().waitFor();
    const diagram=await page.locator('.diagram-area').innerText();
    console.log('Groups',diagram.replace(/\n/g,' '));
    assert(diagram.includes({express:'Middleware',react:'UI startup',cors:'Library interface'}[id]));
    await capture(id+'-architecture',id==='cors');
    await page.locator('.diagram-label').nth(1).click();
    await page.getByLabel('Zoom in').click();
    await click('Fit');await click('Reset');
    await click('Technical Dependencies');
    await page.getByLabel('Focus file').selectOption({cors:'lib/index.js',react:'src/App.jsx',express:'routes/books.js'}[id]);
    await page.locator('.neighbors').first().waitFor();
    await capture(id+'-technical');
    await click('Workflows');
    await page.locator('.flow .step').first().waitFor();
    const flow=await page.locator('.flow').innerText();
    console.log('Trace',flow.slice(0,340));
    for(const label of {express:['404','JSON response','log','If true','If false'],react:['Show App','Create React root'],cors:['middlewareWrapper','Return a function']}[id])assert(flow.toLowerCase().includes(label.toLowerCase()),label);
    await capture(id+'-workflow',id!=='react');
    await page.locator('.flow .diagram-label').nth(2).click();
    const ref=page.locator('.flow .inspect .citation').first();
    const line=Number((await ref.innerText()).match(/ L(\d+)/)[1]);
    await capture(id+'-step');
    await ref.click();
    await page.locator('.source-hit').first().waitFor();
    assert.equal(await page.locator('.source-hit').first().evaluate(el=>[...el.parentNode.children].indexOf(el)+1),line);
    await capture(id+'-explorer');
    await click('Ask CodeAtlas');await seen('Which files should');
    await capture(id+'-ask');
    assert.equal(calls.length,0);
  }
  assert.deepEqual(errors,[]);
  console.log('PASS public and fixture journeys, zero generation calls');
};

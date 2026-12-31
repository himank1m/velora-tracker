const {chromium}=require('@playwright/test');
const assert=require('node:assert/strict');
const origin='http://127.0.0.1:4184';
(async()=>{
 const browser=await chromium.launch();
 const page=await browser.newPage({viewport:{width:1366,height:860}});
 page.setDefaultTimeout(30000);
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
 const box=page.locator('section.atlas');
 const click=name=>box.getByRole('button',{name,exact:true}).first().click();
 const fill=(name,v)=>box.locator('[name="'+name+'"]').fill(v);
 const select=(name,v)=>box.locator('[name="'+name+'"]').selectOption(v);
 const save=()=>box.locator('form button[type=submit]').click();
 const snapshot=async name=>{
   if(process.env.ATLAS_SHOTS)await page.screenshot({path:process.env.ATLAS_SHOTS+'/atlas-'+name+'.png'});
 };
 try{
  await page.goto(origin+'/app');
  await page.getByRole('button',{name:'Continue as Guest'}).click();
  await page.getByRole('button',{name:'Inventory',exact:true}).click();
  await page.getByText('Open ATLAS').click();
  for(const [id,name,parent] of [['PORT','Port A',''],['YARD','Yard A',''],['SHOW','Showroom A','YARD']]){
    await click('New location');await fill('id',id);await fill('name',name);await fill('type','Custom site');
    if(parent)await select('parent',parent);
    await fill('lat',String(20+name.length));await fill('lng',String(70+name.length));await save();
    await box.getByRole('heading',{name,exact:true}).waitFor();
  }
  for(const [id,name] of [['CAR','Demo sedan'],['PC','Laptop']]){
    await click('Register asset');await fill('id',id);await fill('name',name);await fill('category',id==='CAR'?'Vehicle':'Equipment');
    if(id==='CAR'){await fill('vin','VIN-EXAMPLE-07');await fill('supplier','Supplier A')}
    await select('location','PORT');await save();
    await page.waitForFunction(()=>document.querySelector('.atlas-code canvas')?.width>0 && document.querySelector('.atlas-code canvas')?.width!==300);
  }
  await click('New movement');await select('origin','PORT');await select('destination','YARD');await fill('reason','Unload');
  await fill('eta','2020-01-01T12:00');await click('Select all');await save();
  const transition=async status=>{await click(status);await save();if(status==='Completed')await page.getByRole('button',{name:'Confirm location'}).click()};
  await transition('Approved');await transition('Dispatched');
  await box.getByText(/Exceptions · 2/).click();await click('Review');await select('status','Resolved');await fill('reason','Carrier contacted');await save();
  await box.getByText("Exceptions · 1",{exact:true}).waitFor();
  await click('Movements');await box.locator('.atlas-row').first().click();
  await transition('Received');await transition('Completed');
  await click('New movement');await select('origin','YARD');await select('destination','SHOW');await fill('reason','Display');await box.getByLabel(/CAR · Demo/).check();await save();
  for(const s of ['Approved','Dispatched','In transit','Arrived','Received','Completed'])await transition(s);
  await click('Demo sedan');await box.getByText('Asset journey').waitFor();
  assert.equal(await box.locator('.atlas-timeline li').count(),14);
  await snapshot('journey');
  const href=await box.getByText('Open full history').getAttribute('href');
  assert.equal(new URL(href).searchParams.get('atlas'),'CAR');
  if(process.env.ATLAS_DECODE){
    await page.waitForFunction(()=>document.querySelector('.atlas-code canvas')?.width!==300 && document.querySelector('.atlas-code canvas')?.width>0);
    const qr=await box.locator('.atlas-code canvas').first().evaluate(c=>({
      pixels:Array.from(c.getContext('2d').getImageData(0,0,c.width,c.height).data),width:c.width,height:c.height
    }));
    assert.equal(require('jsqr')(new Uint8ClampedArray(qr.pixels),qr.width,qr.height)?.data,href);
    console.log('QR pixels decoded successfully');
  }
  await box.getByText('Document Vault · 0 attachments').click();
  await box.getByLabel('Supporting file').setInputFiles({name:'bill.csv',mimeType:'text/csv',buffer:Buffer.from('ID,record\nCAR,delivery')});
  await click('Attach file');
  await box.getByText('Document Vault · 1 attachments').waitFor();
  await page.keyboard.press('Control+k');
  await page.getByLabel('Search Velora Spotlight').fill('CAR');
  await page.getByText(/Search ATLAS for/).click();
  await box.getByText('Demo sedan').waitFor();
  await click('Locations');await box.locator('.atlas-map button').filter({hasText:'pins'}).click();
  await box.getByText('Port A · PORT',{exact:true}).waitFor();
  await box.locator('.atlas-tree button').filter({hasText:'Yard A'}).click();await snapshot('locations');
  await click('Start audit');await save();await click('Verify assets');await click('Select all');await save();
  await box.getByText('Expected 1 · Verified 1 · Unexpected 1').waitFor();
  await click('Close audit');await save();
  await click('Assets');await box.getByPlaceholder('Scan ID + Enter').fill(href);await page.keyboard.press('Enter');
  await box.getByText('Yard A / Showroom A',{exact:true}).waitFor();
  await click('Transfer custody');await fill('name','Display team');await fill('reason','Handover');await save();
  await box.getByText('Display team').first().waitFor();
  await click('Reports');const download=page.waitForEvent('download');await click('Export CSV');assert.match((await download).suggestedFilename(),/csv$/);
  await page.reload();await page.getByRole('button',{name:'ATLAS',exact:true}).click();
  await box.getByText('Registered assets').waitFor();await snapshot('overview');
  await page.setViewportSize({width:390,height:844});
  for(const name of ['Overview','Locations','Assets','Movements','Audits','Reports']){
    await click(name);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name+' overflow');
  }
  await page.evaluate(()=>localStorage.removeItem('velora-guest-session'));
  await page.goto(href);
  await page.getByRole('button',{name:'Continue as Guest'}).click();
  await box.getByText('Asset journey').waitFor();
  assert.equal(await box.locator('.atlas-timeline li').count(),16);
  assert.equal(await box.locator('.atlas-timeline details[open]').count(),16);
  const identity=box.locator('article').filter({has:page.getByRole('heading',{name:'Asset details'})});
  await identity.getByText('VIN-EXAMPLE-07').waitFor();
  await identity.getByText('Supplier A').waitFor();
  await identity.getByText('Display team').waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'QR overflow');
  await snapshot('reader');
  await click('History · 16');
  await click('Asset details');
  await page.reload();
  await box.getByText('Asset journey').waitFor();
  await box.getByText('Demo sedan · CAR',{exact:true}).waitFor();
  await click('Open in ATLAS');
  await box.getByRole('button',{name:'Transfer custody'}).waitFor();
  const change=async label=>{
    await click(label);
    await page.getByRole('button',{name:label,exact:true}).last().click();
  };
  await change('Delete asset');
  await box.getByPlaceholder('Scan ID + Enter').waitFor();
  assert.equal(await box.getByText('Demo sedan').count(),0);
  await page.goto(href);
  await box.getByText(/Historical record/).waitFor();
  await box.getByText('Asset deleted',{exact:false}).first().waitFor();
  await click('Open in ATLAS');
  assert.equal(await box.getByText('Transfer custody').count(),0);
  await click('Locations');
  await box.locator('.atlas-tree button').filter({hasText:'Showroom A'}).click();
  await change('Delete location');
  await click('Deleted');
  await box.getByText('Showroom A',{exact:true}).first().waitFor();
  await click('Restore asset');
  await box.getByText('Restore the recorded location first').waitFor();
  await change('Restore location');
  await click('Deleted');
  await change('Restore asset');
  await box.getByRole('button',{name:'Transfer custody'}).waitFor();
  console.log('ATLAS deletion, historical QR, location dependency and restore passed');
  await click('Assets');
  const panel=box.locator('.import-disclosure');
  await panel.locator('summary').click();
  const templateDownload=page.waitForEvent('download');
  await click('Download template');
  const template=await templateDownload;
  assert.equal(template.suggestedFilename(),'atlas-assets-template.csv');
  assert.match(require('node:fs').readFileSync(await template.path(),'utf8'),/^id,name,category,location,/);
  const csv=rows=>panel.getByLabel('Upload asset CSV').setInputFiles({
    name:'assets.csv',mimeType:'text/csv',buffer:Buffer.from('id,name,category,location,serial\r\n'+rows)
  });
  const readAssets=()=>page.evaluate(()=>JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k=>k.startsWith('velora.atlas.guest.')))));
  const before=(await readAssets()).length;
  const rows='TOOLS,Tool box,Equipment,Port A,00001\r\n';
  await csv(rows+'CAR,Second car,Vehicle,SHOW,00002');
  await panel.getByText(/Row 3.*already exists/).waitFor();
  assert.equal((await readAssets()).length,before);
  await csv(rows+',Wrench,Equipment,SHOW,00002');
  await panel.getByRole('table').waitFor();
  assert.equal((await readAssets()).length,before);
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await click('Import 2 assets');
  await panel.getByText(/Imported 2 assets/).waitFor();
  const delta=(await readAssets()).slice(before);
  assert.equal(delta.length,2);
  assert.equal(delta[0].data.location,'PORT');
  assert.equal(delta[0].data.serial,'00001');
  assert.match(delta[1].data.id,/^A-/);
  await click('Tool box');
  await box.getByText('Asset journey',{exact:true}).waitFor();
  assert.equal(await box.locator('.atlas-timeline li').count(),1);
  assert.equal(new URL(await box.getByText('Open full history').getAttribute('href')).searchParams.get('atlas'),'TOOLS');
  console.log('ATLAS CSV template, validation, preview, guest import and asset journey passed');
  const wrong=new URL(href);
  wrong.searchParams.set('company','other');
  await page.goto(wrong.href);
  await page.getByText(/Asset history unavailable/).waitFor();
  assert.equal(await box.locator('.atlas-timeline li').count(),0);
  console.log('QR sign-in, updated history, reload and company mismatch passed');
  assert.deepEqual(errors,[]);
  if(process.env.ATLAS_REPLAY){
    const events=await page.evaluate(()=>localStorage.getItem(Object.keys(localStorage).find(k=>k.startsWith('velora.atlas.guest.'))));
    require('node:fs').writeFileSync(process.env.ATLAS_REPLAY,events);
  }
  console.log('ATLAS passed: nested sites, labels, bulk dispatch, delay resolution, two journeys, audit mismatch, custody, CSV, reload and mobile.');
 }catch(e){console.log(errors,(await box.innerText({timeout:1500}).catch(()=>'' )).slice(0,450));throw e}
 finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

// Offline UI fixture. All Supabase calls are intercepted. See atlas-db.cjs for real SQL checks.
const {chromium}=require('@playwright/test');
const assert=require('node:assert/strict');
const {loadEnv}=require('vite');
const origin='http://127.0.0.1:4184';
const api=new URL(loadEnv('production',process.cwd()).VITE_SUPABASE_URL);
const company='00000000-0000-4000-8000-000000000001';
const user={id:'00000000-0000-4000-8000-000000000002',email:'employee@example.test',app_metadata:{},user_metadata:{}};
const events=[
  {kind:'place',id:'SITE',name:'Warehouse',status:'Active'},
  {kind:'asset',id:'CAR',name:'Demo car',vin:'EXAMPLE-VIN',location:'SITE',category:'Vehicle'},
  {kind:'custody',id:'CAR',name:'Team',reason:'Delivery'}
].map((data,i)=>({data,seq:i+1,actor:user.id,at:new Date().toISOString()}));
(async()=>{
 const browser=await chromium.launch();
 try{
  const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
  page.setDefaultTimeout(12000);
  const calls=[];
  let allowed=true,role='Finance Manager',conflict=true;
  await page.addInitScript(({key,user})=>localStorage.setItem(key,JSON.stringify({
    access_token:'test',refresh_token:'test',expires_at:Math.floor(Date.now()/1000)+600,user
  })),{key:'sb-'+api.hostname.split('.')[0]+'-auth-token',user});
  await page.route('**/*',route=>{
    const request=route.request();
    const url=new URL(request.url());
    if(url.origin===origin)return route.continue();
    if(url.origin!==api.origin)return route.abort();
    const table=url.pathname.split('/').pop();
    if(table.startsWith('atlas_'))calls.push([table,request.postDataJSON()]);
    if(table==='atlas_employee_journey')return allowed?route.fulfill({json:events}):route.fulfill({status:403,json:{message:'Employee access denied'}});
    if(table==='profiles')return route.fulfill({json:[{...user,role,full_name:'Test employee',onboarding_pending:false}]});
    if(table==='atlas_sync')return route.fulfill({json:events.slice(request.postDataJSON().since)});
    if(table==='atlas_import_assets'){
      const body=request.postDataJSON();
      if(conflict){
        conflict=false;
        events.push({seq:4,actor:user.id,at:new Date().toISOString(),data:{kind:'category',id:'IT',name:'IT',fields:''}});
        return route.fulfill({status:400,json:{message:'Workspace changed. Refresh ATLAS before retrying.'}});
      }
      const delta=body.p_assets.map((data,i)=>({seq:body.p_since+i+1,data,actor:user.id,at:new Date().toISOString()}));
      events.push(...delta);
      return route.fulfill({json:delta});
    }
    if(table==='companies')return route.fulfill({json:[{id:company,name:'Test company',is_primary:true}]});
    return route.fulfill({json:[]});
  });
  await page.goto(origin+'/app?company='+company+'&atlas=CAR');
  await page.locator('.atlas-reader').getByText('Asset journey').waitFor();
  assert.equal(await page.locator('.atlas-timeline details[open]').count(),2);
  assert.ok(await page.getByText('EXAMPLE-VIN').first().isVisible());
  assert.deepEqual(calls,[['atlas_employee_journey',{company,asset_id:'CAR'}]]);
  assert.equal(await page.locator('.atlas-reader').getByText(/Open in ATLAS|Edit asset|Transfer custody/).count(),0);
  allowed=false;
  await page.reload();
  await page.getByText(/Asset history unavailable/).waitFor();
  assert.equal(await page.locator('.atlas-reader').count(),0);
  console.log('Employee QR simulated session passed for read-only and denied responses');
  await page.setViewportSize({width:1366,height:880});
  const click=name=>page.getByRole('button',{name,exact:true}).first().click();
  role='Inventory Manager';
  await page.goto(origin+'/app');
  await click('ATLAS');
  await click('Assets');
  const box=page.locator('section.atlas');
  await box.locator('.import-disclosure summary').click();
  const chooseFile=()=>box.getByLabel('Upload asset CSV').setInputFiles({name:'stock.csv',mimeType:'text/csv',
    buffer:Buffer.from('id,name,category,location\nLT-1,Office laptop,IT,Warehouse')});
  await chooseFile();
  await click('Import 1 asset');
  await box.getByText(/Workspace changed/).waitFor();
  await click('Refresh ATLAS');
  await box.getByText(/ATLAS changed/).waitFor();
  assert.ok(await box.getByRole('button',{name:'Import 1 asset'}).isDisabled());
  await chooseFile();
  await click('Import 1 asset');
  await box.getByText(/Imported 1 asset/).waitFor();
  const batches=calls.filter(([rpc])=>rpc==='atlas_import_assets').map(([,body])=>body);
  assert.deepEqual(batches.map(b=>b.p_since),[3,4]);
  assert.deepEqual(batches[1],{p_company:company,p_since:4,p_assets:[{kind:'asset',id:'LT-1',name:'Office laptop',category:'IT',location:'SITE',status:'Available'}]});
  await click('Office laptop');
  await box.getByText('Asset journey',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>Object.keys(localStorage).some(k=>k.startsWith('velora.atlas.guest.'))),false);
  console.log('Signed ATLAS CSV routing, stale revision recovery and company scope passed');
  await click('All assets');
  const panel=box.locator('.import-disclosure');
  await panel.locator('summary').click();
  const bulk=Array.from({length:5000},(_,i)=>'AS-'+i+',Item '+i+',IT,SITE,SN-'+i).join('\n');
  await panel.getByLabel('Upload asset CSV').setInputFiles({name:'large.csv',mimeType:'text/csv',
    buffer:Buffer.from('id,name,category,location,serial\n'+bulk)});
  await panel.getByText(/5000 ready/).waitFor();
  assert.equal(await panel.locator('tbody tr').count(),100);
  await panel.getByLabel('Import preview page',{exact:true}).selectOption('50');
  await panel.getByText('AS-4999',{exact:true}).waitFor();
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await click('Import 5000 assets');
  await panel.getByText(/Imported 5000 assets/).waitFor({timeout:30000});
  const last=calls.filter(([rpc])=>rpc==='atlas_import_assets').at(-1)[1];
  assert.equal(last.p_since,5);
  assert.equal(last.p_assets.length,5000);
  assert.equal(await box.locator('tbody tr').count(),100);
  await box.getByLabel('Asset register page',{exact:true}).selectOption('51');
  await box.getByRole('button',{name:'Item 4999',exact:true}).waitFor();
  await box.getByLabel('Search ATLAS').fill('SN-4999');
  assert.equal(await box.locator('tbody tr').count(),1);
  await click('Item 4999');
  await box.getByText('Asset journey',{exact:true}).waitFor();
  assert.equal(await box.locator('.atlas-timeline li').count(),1);
  console.log('ATLAS 5000-row preview, submit, pagination, search and last asset history passed');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

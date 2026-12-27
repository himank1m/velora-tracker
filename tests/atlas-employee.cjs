// Offline UI fixture. All Supabase calls are intercepted. See atlas-db.cjs for real SQL checks.
const {chromium}=require('@playwright/test');
const assert=require('node:assert/strict');
const {loadEnv}=require('vite');
const origin='http://127.0.0.1:4184';
const api=new URL(loadEnv('production',process.cwd()).VITE_SUPABASE_URL);
const company='00000000-0000-4000-8000-000000000001';
const user={id:'00000000-0000-4000-8000-000000000002',email:'employee@example.test',app_metadata:{},user_metadata:{}};
const events=[
  {kind:'place',id:'SITE',name:'Warehouse'},
  {kind:'asset',id:'CAR',name:'Demo car',vin:'EXAMPLE-VIN',location:'SITE',category:'Vehicle'},
  {kind:'custody',id:'CAR',name:'Team',reason:'Delivery'}
].map((data,i)=>({data,seq:i+1,actor:user.id,at:new Date().toISOString()}));
(async()=>{
 const browser=await chromium.launch();
 try{
  const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
  page.setDefaultTimeout(12000);
  const calls=[];
  let allowed=true;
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
    if(table==='profiles')return route.fulfill({json:[{...user,role:'Finance Manager',full_name:'Test employee'}]});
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
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

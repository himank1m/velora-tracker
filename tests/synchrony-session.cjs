// Offline UI fixture. All Supabase calls are intercepted. See synchrony-inbox.cjs for real SQL checks.
const {chromium}=require('@playwright/test');
const assert=require('node:assert/strict');
const {loadEnv}=require('vite');
const origin='http://127.0.0.1:4184';
const api=new URL(loadEnv('production',process.cwd()).VITE_SUPABASE_URL);
const company='00000000-0000-4000-8000-000000000001';
const user={id:'00000000-0000-4000-8000-000000000002',email:'employee@example.test',app_metadata:{},user_metadata:{}};
(async()=>{
 const browser=await chromium.launch();
 try{
  const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
  page.setDefaultTimeout(12000);
  let dirty=true,delivered=0;

  await page.addInitScript(({key,user})=>localStorage.setItem(key,JSON.stringify({
    access_token:'test',refresh_token:'test',expires_at:Math.floor(Date.now()/1000)+600,user
  })),{key:'sb-'+api.hostname.split('.')[0]+'-auth-token',user});
  await page.route('**/*',route=>{
    const request=route.request();
    const url=new URL(request.url());
    if(url.origin===origin)return route.continue();
    if(url.origin!==api.origin)return route.abort();
    const table=url.pathname.split('/').pop();
    if(table==='synchrony-deliver'){
      assert.deepEqual(request.postDataJSON(),{company});dirty=false;delivered++;
      return route.fulfill({json:{revision:1}});
    }
    if(table==='synchrony_inbox'){
      const data=request.postDataJSON();
      assert.equal(data.company,company);
      const row={id:'row',edition:'v1',action_key:'["shipments:S1","Shipment","shipments:S1"]',severity:'High',
        linked_module:'Shipments',linked_record_id:'S1',title:'Verify dispatch and receipt',message:'Waiting for customs clearance',
        changed_at:new Date().toISOString(),action_info:{journey:'shipments:S1',department:'Shipment',strength:'Required',state:'Blocked'}};
      if(data.command){
        assert.equal(data.command.mode,'read');
        row.read_at=row.changed_at;
      }
      return route.fulfill({json:{dirty,items:dirty?[]:[row],recommendations:true}});
    }
    if(table==='profiles')return route.fulfill({json:[{...user,role:'Logistics Manager',full_name:'Test employee'}]});
    if(table==='companies')return route.fulfill({json:[{id:company,name:'Test company',is_primary:true}]});
    return route.fulfill({json:[]});
  });
  await page.goto(origin+'/app');
  const bell=page.locator('.notice-bell');
  await bell.click();
  const dialog=page.getByRole('dialog',{name:'Notifications'});
  const card=dialog.locator('.notice').filter({hasText:'Waiting for customs clearance'});
  await card.waitFor();
  assert.equal(delivered,1);
  assert.equal(await card.getByText('Dismiss').count(),0);
  await card.getByText('Mark read').click();
  await card.getByText('Mark unread').waitFor();
  assert.ok(await dialog.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
  console.log('Simulated logistics session passed · dirty sync, authenticated delivery request, required alert, receipt and mobile drawer');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

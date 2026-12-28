// No external reads or writes. Route the real UI's books RPC to PostgreSQL.
const {chromium}=require('@playwright/test');
const {setup,company,owner}=require('./finance-db.cjs');
const assert=require('node:assert/strict');
const {loadEnv}=require('vite');
const origin='http://127.0.0.1:4184';
const api=new URL(loadEnv('production',process.cwd()).VITE_SUPABASE_URL);
const user={id:owner,email:'owner@example.test',app_metadata:{},user_metadata:{}};
(async()=>{
 const {db,rpc}=await setup();
 const browser=await chromium.launch();
 const page=await browser.newPage({viewport:{width:1366,height:880},serviceWorkers:'block'});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 try{
  page.setDefaultTimeout(9000);
  await page.addInitScript(({key,user})=>localStorage.setItem(key,JSON.stringify({
    access_token:'test',refresh_token:'test',expires_at:Math.floor(Date.now()/1000)+600,user
  })),{key:'sb-'+api.hostname.split('.')[0]+'-auth-token',user});
  await page.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin===origin)return route.continue();
    if(url.origin!==api.origin)return route.abort();
    const table=url.pathname.split('/').pop();
    if(table==='profiles')return route.fulfill({json:[{...user,role:'CEO',full_name:'Test owner',onboarding_pending:false}]});
    if(table==='companies')return route.fulfill({json:[{id:company,name:'Test company',is_primary:true}]});
    if(table==='synchrony_inbox')return route.fulfill({json:{items:[],recommendations:true}});
    if(table==='finance_books'){
      const body=request.postDataJSON();
      try{return await route.fulfill({json:await rpc(body.command,body.company)})}
      catch(e){return route.fulfill({status:400,json:{message:e.message,code:e.code}})}
    }
    return route.fulfill({json:[]});
  });
  await page.goto(origin+'/app');
  const click=name=>page.getByRole('button',{name,exact:true}).first().click();
  await click('Finance');await click('Accounting');
  const box=page.locator('.bk');
  const fill=(name,value)=>box.getByLabel(name,{exact:true}).fill(value);
  const save=async name=>{await click(name);await click('Confirm')};
  await fill('First day','2026-04-01');
  await save('Create financial year');
  await fill('Account code','B1');await fill('Account name','Main bank');
  await box.getByLabel('Parent group').selectOption('1120');
  await click('Create account');
  await box.getByText('Main bank',{exact:true}).waitFor();
  await click('Journals');await click('New journal');
  await fill('Transaction date','2026-05-02');
  await fill('Reference','REF-01');await fill('Narration','Capital deposited');
  await box.locator('.bk-entry select').first().selectOption('B1');
  await box.locator('.bk-entry select').last().selectOption('3100');
  await fill('Debit 1','150.95');await fill('Credit 2','150.94');
  assert.ok(await box.getByText('Save draft').isDisabled());
  await fill('Credit 2','150.95');await click('Save draft');
  await save('Post journal');
  await box.getByText(/Posted/).first().waitFor();
  await click('Back to journals');
  await click('Trial balance');
  await box.getByText('₹150.95 Dr',{exact:true}).waitFor();
  await click('Show group subtotals');await box.getByText('1120 · Bank accounts',{exact:true}).waitFor();
  const download=page.waitForEvent('download');await box.getByText('Export CSV').click();
  assert.match((await download).suggestedFilename(),/trial/);
  await box.getByRole('button',{name:'B1 · Main bank'}).click();
  await box.getByText('Closing ₹150.95 Dr').waitFor();
  await click('JV/2026/00001');
  await box.getByText('Reverse journal').click();
  await fill('Reversal date','2026-05-03');await fill('Reversal reference','R01');await fill('Reversal reason','Correction');
  await save('Create reversal draft');await save('Post journal');
  await box.getByText(/Posted/).first().waitFor();
  await click('Back to journals');
  await click('General ledger');await box.getByText('Closing ₹0.00').waitFor();
  await page.setViewportSize({width:390,height:844});
  for(const tab of ['Trial balance','General ledger','Chart of accounts','Financial years','Journals','Audit log']){
    await click(tab);
    await box.getByText('Loading entries…').waitFor({state:'hidden'});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),tab+' overflows');
  }
  assert.deepEqual(errors,[]);
  console.log('Finance browser with PostgreSQL passed · setup, account, balanced journal, posting, CSV, drill-down, reversal, mobile views');
 }catch(e){console.log(errors,(await page.locator('main').innerText().catch(()=>'' )).slice(-750));throw e}
 finally{await browser.close();await db.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

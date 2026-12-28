// No external reads or writes. Route the real UI's books RPC to PostgreSQL.
const {chromium}=require('@playwright/test');
const {setup,company,owner}=require('./finance-db.cjs');
const assert=require('node:assert/strict');
const {loadEnv}=require('vite');
const origin='http://127.0.0.1:4184';
const api=new URL(loadEnv('production',process.cwd()).VITE_SUPABASE_URL);
const user={id:owner,email:'owner@example.test',app_metadata:{},user_metadata:{}};
(async()=>{
 const {db,rpc,apply}=await require('./transactions-db.cjs').fixture();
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
    if(table==='customers')return route.fulfill({json:[{id:'C',name:'Buyer',company_id:company,account_details:{creditDays:'7'}}]});
    if(table==='finance_books'||table==='finance_transactions'){
      const body=request.postDataJSON();
      try{return await route.fulfill({json:await (table==='finance_books'?rpc:apply)(body.command,body.company)})}
      catch(e){return route.fulfill({status:400,json:{message:e.message,code:e.code}})}
    }
    return route.fulfill({json:[]});
  });
  await page.goto(origin+'/app');
  const click=name=>page.getByRole('button',{name,exact:true}).first().click();
  await click('Finance');  await click('Transactions');
  const box=page.locator('.tx');
  const control=name=>box.getByLabel(name,{exact:true});
  const fill=(name,value)=>control(name).fill(value);
  const confirm=async name=>{await click(name);await click('Confirm')};
  await click('New voucher');
  await fill('Voucher date','2026-05-01');
  await control('Customer').selectOption('C');
  await fill('Reference','T1');
  await fill('Description 1','Delivery service');
  await fill('Quantity 1','2');await fill('Unit price 1','105');
  await fill('Invoice discount','10');await fill('Tax % 1','10');
  await fill('Narration','Service invoice');
  await click('Calculate preview');
  await box.getByText('Total ₹220.00').waitFor();
  await click('Save voucher draft');await confirm('Post voucher');
  await box.getByText('Balance ₹220.00').waitFor();
  await page.emulateMedia({media:'print'});
  assert.equal(await box.locator('.tx-paper').evaluate(el=>getComputedStyle(el).visibility),'visible');
  assert.equal(await box.getByText('View journal').evaluate(el=>getComputedStyle(el).visibility),'hidden');
  await page.emulateMedia({media:'screen'});
  await click('View journal');await click('Open source voucher');
  await box.getByText('Balance ₹220.00').waitFor();
  await click('All vouchers');
  await control('New voucher type').selectOption('Receipt');await click('New voucher');
  await control('Customer').selectOption('C');
  await fill('Reference','T2');await fill('Voucher date','2026-05-02');
  await fill('Amount','90');await fill('Narration','First instalment');
  await fill('Apply MAIN/INV/2026/00001','90');
  await click('Calculate preview');await click('Save voucher draft');await confirm('Post voucher');
  await box.getByText('Unallocated ₹0.00').waitFor();
  await click('All vouchers');await box.getByText('₹130.00').first().waitFor();
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Transaction width');
  await click('New voucher');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Editor width');
  assert.deepEqual(errors,[]);
  console.log('Browser with PostgreSQL passed · server preview, discount, tax, post, ledger link, receipt, allocation and mobile');
 }catch(e){console.log(errors,(await page.locator('main').innerText().catch(()=>'' )).slice(-960));throw e}
 finally{await browser.close();await db.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

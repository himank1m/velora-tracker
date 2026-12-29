// No external reads or writes. Route the real UI's books RPC to PostgreSQL.
const {chromium}=require('@playwright/test');
const {setup,company,owner}=require('./finance-db.cjs');
const assert=require('node:assert/strict');
const {loadEnv}=require('vite');
const origin=process.env.HALO_TEST_URL||'http://127.0.0.1:4184';
const api=new URL(loadEnv('production',process.cwd()).VITE_SUPABASE_URL);
const user={id:owner,email:'owner@example.test',app_metadata:{},user_metadata:{}};
(async()=>{
 const {db,rpc,apply,book,run,treasury}=await require('./treasury-db.cjs').fixture();
 await book('account',{code:'B1',parent:'1120',name:'Test bank',grouping:false});
 await run('wallet',{code:'B1',category:'Current',bank:'Test bank',last4:'1234',location:'HQ',active:true,restricted:false});
 const browser=await chromium.launch();
 const page=await browser.newPage({viewport:{width:1366,height:880},serviceWorkers:'block'});
 const errors=[];page.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,240))});page.on('pageerror',e=>errors.push(e.message));
 try{
  page.setDefaultTimeout(18000);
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
    if(table==='finance_treasury'||table==='finance_books'||table==='finance_transactions'){
      const body=request.postDataJSON();
      try{return await route.fulfill({json:await (table==='finance_books'?rpc:table==='finance_treasury'?treasury:apply)(body.command,body.company)})}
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
  await click('Working capital');
  const tr=page.locator('.treasury');
  const capture=async name=>{
   if(process.env.HALO_PROOF)await page.screenshot({path:process.env.HALO_PROOF+'/'+name+'.png'});
  };
  await tr.getByText('Net working capital').waitFor();
  await capture('capital');
  await click('Receivables');
  await tr.getByText('Buyer',{exact:true}).waitFor();
  await capture('receivables');
  assert.ok(await tr.locator('td.numeric').first().evaluate(e=>getComputedStyle(e).textAlign==='right'));
  await click('Customer profiles');await click('Statement');await tr.getByText('Change',{exact:true}).waitFor();await click('Outstanding');
  await click('Follow up');
  await tr.getByLabel('Note',{exact:true}).fill('Call next week');
  await confirm('Record follow-up');
  await tr.getByText('Call next week').waitFor();
  await click('Invoices');await click('Collect');
  assert.equal(await control('Amount').inputValue(),'220.00');
  await click('Working capital');await click('Banking');
  await tr.getByText('•••• 1234').waitFor();await click('Open');await click('Statements');
  await tr.getByText('Import bank statement').click();
  for(const [name,x] of Object.entries({starts:'2026-04-01',to:'2026-04-30',opening:'0',closing:'20'}))await tr.locator('input[name='+name+']').fill(x);
  await tr.getByLabel('Statement CSV').setInputFiles({name:'bank.csv',mimeType:'text/csv',buffer:Buffer.from('Date,Debit,Credit,Description\n2026-04-20,,20,Interest')});
  await click('Validate and preview');await confirm('Confirm import · 1 lines');
  await click('Inspect 1');
  await tr.getByText('Draft interest received').waitFor();
  await capture('statement');
  await page.setViewportSize({width:390,height:844});
  await capture('statement-mobile');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Reconcile width');
  await click('Cash');await tr.getByText('Cash in hand',{exact:true}).last().waitFor();
  await click('Payables');await tr.getByText('Payment planning').waitFor();
  assert.deepEqual(errors,[]);
  console.log('Treasury browser passed');
 }catch(e){console.log(errors,(await page.locator('main').innerText().catch(()=>'' )).slice(-960));throw e}
 finally{await browser.close();await db.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

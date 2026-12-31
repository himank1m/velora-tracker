// No external reads or writes. Route the real UI's books RPC to PostgreSQL.
const {chromium}=require('@playwright/test');
const {company,owner}=require('./finance-db.cjs');
const assert=require('node:assert/strict');
const {loadEnv}=require('vite');
const origin='http://127.0.0.1:4184';
const api=new URL(loadEnv('production',process.cwd()).VITE_SUPABASE_URL);
const user={id:owner,email:'owner@example.test',app_metadata:{},user_metadata:{}};
(async()=>{
 const {db,rpc,apply,call,approve,as}=await require('./taxonomy-db.cjs').setup();
 const sales={...user,id:'00000000-0000-4000-8000-000000000005',email:'sales@example.test'};
 let salesMode=false;
  const from='2025-01-01', common={from,market:'IN',source:'https://example.invalid',authority:'TEST ONLY'};
  for(const row of [
    {kind:'config',jurisdiction:'TEST',status:'Registered',regime:'Trial',precision:'2',rounding:'Nearest',registration:'Sample',base:'INR',currency:'INR',display:'INR',framework:'HSN'},
    {kind:'code',type:'Goods',level:1,framework:'HSN',code:'000000',description:'Example car'},
    {kind:'item',type:'Goods',sku:'CAR',description:'Example car',category:'Passenger vehicles',markets:['IN']},
    {kind:'profile',sku:'CAR',framework:'HSN',code:'000000',treatment:'Test'},
    {kind:'rule',key:'LOCAL',regime:'Trial',treatment:'Test',mode:'Taxable',jurisdiction:'TEST',side:'Sale',flow:'Domestic',sourcing:'Place of supply',
      seller:'Registered',buyer:'Unregistered',components:[{name:'CGST',rate:'5'},{name:'SGST',rate:'5'}]}
  ])await approve({...common,...row});
  const supplier='00000000-0000-4000-8000-000000000010';
  await approve({...common,kind:'rule',key:'BUY',regime:'Trial',treatment:'Test',mode:'Taxable',jurisdiction:'TEST',side:'Purchase',flow:'Domestic',
    sourcing:'Place of supply',seller:'Unregistered',buyer:'Registered',components:[{name:'CGST',rate:'5'},{name:'SGST',rate:'5'}]});
  let created,receipt;
 const browser=await chromium.launch();
 const page=await browser.newPage({viewport:{width:1366,height:880},serviceWorkers:'block'});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 try{
  page.setDefaultTimeout(35000);
  await page.addInitScript(({key,user,sales})=>localStorage.setItem(key,JSON.stringify({
    access_token:'test',refresh_token:'test',expires_at:Math.floor(Date.now()/1000)+600,user:sessionStorage.getItem('sales')?sales:user
  })),{key:'sb-'+api.hostname.split('.')[0]+'-auth-token',user,sales});
  await page.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin===origin)return route.continue();
    if(url.origin!==api.origin)return route.abort();
    const table=url.pathname.split('/').pop();
    if(table==='profiles')return route.fulfill({json:[{...(salesMode?sales:user),role:salesMode?'Sales Executive':'CEO',full_name:'Test profile',onboarding_pending:false}]});
    if(table==='companies')return route.fulfill({json:[{id:company,name:'Test company',is_primary:true}]});
    if(table==='synchrony_inbox')return route.fulfill({json:{items:[],recommendations:true}});
    if(table==='customers')return route.fulfill({json:[{id:'C',name:'Buyer',company_id:company,account_details:{creditDays:'7'}}]});
    if(table==='suppliers')return route.fulfill({json:[{id:supplier,supplier_name:'Supplier',company_id:company}]});
    if(table==='receive_procurement'){
      const b=request.postDataJSON();
      try{
        receipt=(await db.query('select public.receive_procurement($1,$2,$3) as data',[b.p_company,JSON.stringify(b.p_request),b.p_edit_id])).rows[0].data;
        return route.fulfill({json:receipt});
      }catch(e){console.error(e.message);return route.fulfill({status:400,json:{message:e.message}})}
    }
    if(table==='procurement_timeline_events'&&request.method()==='POST')return route.fulfill({json:request.postDataJSON()});
    if(table==='procurement_requests'&&receipt)return route.fulfill({json:[receipt.request]});
    if(table==='vehicles'&&receipt)return route.fulfill({json:receipt.vehicles});
    if(table==='taxonomy'){
      const body=request.postDataJSON();
      try{return await route.fulfill({json:await call(body.command,body.company)})}
      catch(e){console.error(e.message);return route.fulfill({status:400,json:{message:e.message}})}
    }
    if(table==='orders'&&request.method()==='POST'){
      const b=request.postDataJSON();
      const row=(await db.query("insert into orders(company_id,id,customer_name,order_date,status,tax_data) values($1,'O2',$2,$3,$4,$5) returning *",
        [company,b.customer_name,b.order_date,b.status,JSON.stringify(b.tax_data)])).rows[0];
      created={...b,...row};return route.fulfill({json:created});
    }
    if(table==='order_timeline_events'&&request.method()==='POST')return route.fulfill({json:request.postDataJSON()});
    if(table==='orders'&&created)return route.fulfill({json:[created]});
    if(table==='finance_books'||table==='finance_transactions'){
      const body=request.postDataJSON();
      try{return await route.fulfill({json:await (table==='finance_books'?rpc:apply)(body.command,body.company)})}
      catch(e){return route.fulfill({status:400,json:{message:e.message,code:e.code}})}
    }
    return route.fulfill({json:[]});
  });
  await page.goto(origin+'/app');
  const click=name=>page.getByRole('button',{name,exact:true}).first().click();
  await click('Taxonomy');
  const box=page.locator('[aria-label="Taxonomy workspace"]');
  const take=async name=>{if(process.env.HALO_PROOF)await page.screenshot({path:process.env.HALO_PROOF+'/'+name+'.png'})};
  await box.getByText('1 of 1 approved items',{exact:false}).waitFor();
  await click('Classification registry');
  await box.locator('summary').filter({hasText:'Example car'}).waitFor();
  await click('New code');
  await take('tax-registry');
  await box.getByLabel('Classification code',{exact:true}).fill('000002');
  await box.getByLabel('Description',{exact:true}).fill('Fixture tyres');
  await box.getByLabel('Source authority').fill('Test only');
  await box.getByLabel('Source reference').fill('https://example.invalid');
  await click('Submit for verification');
  await click('Verify evidence');
  await click('Approve');
  await box.getByText('HSN/000002',{exact:false}).first().waitFor();
  await click('Orders');
  const entry=page.locator('main .record-entry').first();
  await entry.locator('summary').click();
  await click('Add classified order lines');
  const get=n=>entry.getByLabel(n,{exact:true});
  await entry.getByRole('combobox',{name:'Registered customer',exact:true}).selectOption('C');
  await get('Order Date').fill('2026-04-04');
  await entry.getByRole('combobox',{name:'Status',exact:true}).selectOption('Delivered');
  for(const n of ['Tax jurisdiction','Place of supply','Counterparty location'])await get(n).fill('TEST');
  await entry.getByRole('combobox',{name:'Product or service 1',exact:true}).selectOption('CAR');
  await get('Unit price 1').fill('100');
  await click('Review server calculation');
  await entry.getByText('INR 110',{exact:true}).waitFor();
  await take('tax-order');
  await click('Add order');
  await page.getByText('IN · Tax details').first().waitFor();
  assert.equal(+created.selling_price,110);
  await click('Bill order');
  await page.locator('.tx').getByText('INR 110',{exact:true}).first().waitFor();
  await click('Procurement');
  await entry.locator('summary').click();
  await get('Vehicle Brand').fill('Test');
  await get('Vehicle Model').fill('Classified');
  await get('Order Date').fill('2026-04-04');
  await entry.getByRole('combobox',{name:'Status',exact:true}).selectOption('Arrived');
  await click('Add classified purchase item');
  await entry.getByRole('combobox',{name:'Registered supplier',exact:true}).selectOption(supplier);
  for(const n of ['Tax jurisdiction','Place of supply','Counterparty location'])await get(n).fill('TEST');
  await entry.getByRole('combobox',{name:'Product or service 1',exact:true}).selectOption('CAR');
  await get('Unit price 1').fill('200');
  await click('Review server calculation');
  await entry.getByText('INR 220',{exact:true}).waitFor();
  await click('Create request');
  await page.getByText('IN · Tax details').first().waitFor();
  assert.ok(receipt.request.tax_data.id);
  assert.deepEqual(receipt.vehicles[0].tax_receipt,receipt.request.tax_data);
  await click('Settings');
  await click('Regional & Tax Configuration');
  await box.getByText(/REGION · v1/).first().waitFor();
  await page.setViewportSize({width:390,height:844});
  await take('tax-mobile');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.setViewportSize({width:1366,height:880});
  await as(sales.id);
  salesMode=true;
  await page.evaluate(()=>sessionStorage.setItem('sales','yes'));
  await page.reload();
  await click('Orders');
  await page.getByText('IN · Tax details').first().click();
  await page.getByText('INR 110',{exact:true}).first().waitFor();
  const main=page.locator('main');
  assert.doesNotMatch(await main.innerText(),/Registration Sample|Total Profit|Purchase Cost/);
  await click('Taxonomy');
  await box.getByText('1 of 1 approved items',{exact:false}).waitFor();
  await click('Classification registry');
  await box.locator('summary').filter({hasText:'Example car'}).waitFor();
  assert.equal(await box.getByRole('button',{name:'New code'}).count(),0);
  assert.deepEqual(errors,[]);
  console.log('Passed classification review, order pricing, Finance inheritance, purchase receipt, Settings, phone width and restricted sales access.');
 }catch(e){console.error(errors,(await page.locator('main').allInnerTexts()).join('\n').slice(-900));throw e}
 finally{await browser.close();await db.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1});

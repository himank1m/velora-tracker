// Guest and intercepted signed-in browser sessions. Never write to a real company.
const assert=require('node:assert/strict');
const {chromium}=require('@playwright/test');
const {loadEnv}=require('vite');
const base=new URL(process.env.HALO_TEST_URL || 'http://127.0.0.1:4184');
assert.ok(['127.0.0.1','localhost'].includes(base.hostname));
const app=new URL('/app',base).href;
const button=(root,name)=>root.getByRole('button',{name,exact:true}).first();
const go=(page,name)=>button(page.getByRole('navigation',{name:'Workspace modules'}),name).click();
const row=(page,text)=>page.locator('main tbody tr').filter({hasText:text}).first();
const read=page=>page.evaluate(()=>JSON.parse(localStorage.getItem('velora-guest-records')));
const confirm=async page=>{
  await button(row(page,'PRC-0060'),'Mark arrived').click();
  await button(page.getByRole('alertdialog'),'Receive stock').click();
  await page.locator('main [role=status]').filter({hasText:'VLM-0071'}).waitFor();
  await button(page,'View stock').click();
  await row(page,'VLM-0071').getByText('G63',{exact:true}).waitFor();
  assert.equal(await page.getByLabel('Search vehicles',{exact:true}).inputValue(),'PRC-0060');
  await page.getByText(/71 units across 2 inventory records/).waitFor();
};

(async()=>{
  const browser=await chromium.launch();
  const errors=[];
  const create=async()=>{
    const page=await browser.newPage({serviceWorkers:'block',viewport:{width:1366,height:860}});
    page.setDefaultTimeout(15000);
    page.on('pageerror',err=>errors.push(err.message));
    return page;
  };
  try {
    const page=await create();
    await page.route('**/*',route=>new URL(route.request().url()).origin===base.origin?route.continue():route.abort());
    await page.goto(app);
    await button(page,'Continue as Guest').click();
    await go(page,'Procurement');
    await page.evaluate(()=>{
      const data=JSON.parse(localStorage.getItem('velora-guest-records'));
      data.vehicles=[{...data.vehicles[0],id:'OLD',quantity:70,brand:'Mercedes-Benz',model:'G63',status:'Reserved'}];
      data.procurementRequests=[{...data.procurementRequests[0],procurementId:'PRC-0060',vehicleBrand:'Mercedes-Benz',vehicleModel:'G63',quantity:1,status:'In Transit',actualDeliveryDate:'2026-12-15',unitBuyPrice:3000000}];
      localStorage.setItem('velora-guest-records',JSON.stringify(data));
    });
    await page.reload();
    await go(page,'Procurement');
    await button(row(page,'PRC-0060'),'Mark arrived').click();
    await button(page.getByRole('alertdialog'),'Cancel').click();
    assert.equal((await read(page)).vehicles.length,1);
    await confirm(page);
    const received=await read(page);
    assert.equal(received.vehicles[0].id,'VLM-0071');
    assert.equal(received.vehicles[0].quantity,1);
    assert.equal(received.vehicles[0].supplierId,received.procurementRequests[0].supplierId);
    assert.equal(received.vehicles[0].acquisitionDate,'2026-12-15');
    assert.equal(received.vehicles[1].status,'Reserved');
    assert.equal(received.vehicles[1].quantity,70);
    await page.reload();
    await go(page,'Procurement');
    await button(row(page,'PRC-0060'),'Edit').click();
    const form=page.locator('form.procurement-form');
    await form.getByRole('combobox',{name:'Status',exact:true}).selectOption('Received');
    await button(form,'Save request').click();
    await row(page,'PRC-0060').getByText('Received',{exact:true}).waitFor();
    assert.equal((await read(page)).vehicles.length,2);
    const csv=page.locator('.import-disclosure').first();
    await csv.locator('summary').click();
    await csv.locator('input[type=file]').setInputFiles({name:'arrivals.csv',mimeType:'text/csv',
      buffer:Buffer.from('vehicle_brand,vehicle_model,quantity,status,item_type\nTest,Cart,2,Arrived,Vehicle\nTest,Inspection,1,Arrived,Service\nTest,Truck,1,Arrived,Vehicle')});
    await csv.getByText('Imported 3 records from arrivals.csv.').waitFor();
    const imported=await read(page);
    assert.deepEqual(imported.vehicles.map(x=>x.id).sort(),['OLD','VLM-0071','VLM-0072','VLM-0073','VLM-0074']);
    assert.equal(imported.vehicles.reduce((sum,v)=>sum+v.quantity,0),74);
    await page.close();
    console.log('Guest receipts passed: 70 to 71, cancellation, linked stock, reload, repeat status, CSV and services.');

    const api=new URL(loadEnv('production',process.cwd()).VITE_SUPABASE_URL);
    const company='10000000-0000-4000-8000-000000000002';
    const user={id:'10000000-0000-4000-8000-000000000001',email:'staff@example.test',app_metadata:{},user_metadata:{}};
    const signed=await create();
    const writes=[];
    await signed.addInitScript(({key,user})=>localStorage.setItem(key,JSON.stringify({
      access_token:'test',refresh_token:'test',expires_at:Math.floor(Date.now()/1000)+600,user
    })),{key:'sb-'+api.hostname.split('.')[0]+'-auth-token',user});
    await signed.route('**/*',async route=>{
      const request=route.request(),url=new URL(request.url());
      if(url.origin===base.origin)return route.continue();
      if(url.origin!==api.origin)return route.abort();
      const table=url.pathname.split('/').pop();
      const reply=json=>route.fulfill({json});
      if(table==='profiles')return reply([{...user,role:'Inventory Manager',onboarding_pending:false}]);
      if(table==='companies')return reply([{id:company,name:'Test company',is_primary:true}]);
      if(table==='synchrony_inbox')return reply({items:[],recommendations:true});
      if(['vehicles','procurement_requests','receive_procurement'].includes(table)&&request.method()!=='GET')writes.push([table,request.postDataJSON()]);
      const original={id:'OLD',company_id:company,quantity:70,brand:'Mercedes-Benz',model:'G63',category:'SUV',status:'Reserved'};
      if(table==='vehicles')return reply([original]);
      if(table==='procurement_requests')return reply([{procurement_id:'PRC-0060',vehicle_brand:original.brand,vehicle_model:original.model,quantity:1,status:'In Transit',item_type:'Vehicle'}]);
      if(table==='receive_procurement'){
        const {p_request}=request.postDataJSON();
        return reply({request:{...p_request,inventory_ids:['VLM-0071']},vehicles:[{...original,id:'VLM-0071',linked_procurement_id:p_request.procurement_id,quantity:1,status:'Available'}],added:1});
      }
      if(table==='procurement_timeline'&&request.method()==='POST')return reply(request.postDataJSON());
      return reply([]);
    });
    await signed.goto(app);
    await go(signed,'Procurement');
    await confirm(signed);
    assert.deepEqual(writes.map(([table])=>table),['receive_procurement']);
    assert.equal(writes[0][1].p_company,company);
    assert.equal(writes[0][1].p_edit_id,'PRC-0060');
    assert.equal(writes[0][1].p_request.status,'Arrived');
    assert.deepEqual(errors,[]);
    console.log('Signed-in receipt passed with simulated Supabase. One company-scoped receipt and no duplicate stock write.');
  } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

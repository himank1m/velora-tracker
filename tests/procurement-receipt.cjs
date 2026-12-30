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
    const form=page.locator('form.procurement-form');
    const field=name=>form.getByLabel(name,{exact:true});
    await button(row(page,'PRC-0060'),'Edit').click();
    for (const [label,value] of Object.entries({
      'Vehicle Brand':'Mercedes-Benz','Vehicle Model':'G63',Variant:'AMG',Category:'SUV',Color:'Black',
      'Model Year':'2026','VIN / Chassis Number':'DEMO001','Engine Number':'000143',
    })) {
      assert.ok(await field(label).getAttribute('placeholder'));
      await field(label).fill(value);
    }
    await field('Order Date').fill('2026-11-01');
    await button(form,'Save request').click();
    await row(page,'PRC-0060').getByText(/AMG/).waitFor();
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
    const car=received.vehicles[0];
    assert.equal(car.acquisitionDate,'2026-11-01');
    assert.equal(car.deliveryDate,'2026-12-15');
    assert.deepEqual([car.brand,car.model,car.variant,car.category,car.color,car.modelYear,car.vin,car.engineNumber],
      ['Mercedes-Benz','G63','AMG','SUV','Black',2026,'DEMO001','000143']);
    await row(page,'VLM-0071').getByText('2026-11-01').waitFor();
    await row(page,'VLM-0071').getByText('2026-12-15').waitFor();
    await button(row(page,'VLM-0071'),'Details').click();
    for (const value of ['DEMO001','000143','Black / 2026','AMG']) {
      await page.locator('.enterprise-detail').getByText(value,{exact:true}).waitFor();
    }
    assert.equal(received.vehicles[1].status,'Reserved');
    assert.equal(received.vehicles[1].quantity,70);
    await page.reload();
    await go(page,'Procurement');
    await button(row(page,'PRC-0060'),'Edit').click();
    await field('Engine Number').fill('000144');
    await field('Order Date').fill('2026-11-02');
    await form.getByRole('combobox',{name:'Status',exact:true}).selectOption('Received');
    await button(form,'Save request').click();
    await row(page,'PRC-0060').getByText('Received',{exact:true}).waitFor();
    assert.equal((await read(page)).vehicles.length,2);
    assert.equal((await read(page)).vehicles[0].engineNumber,'000144');
    assert.equal((await read(page)).vehicles[0].acquisitionDate,'2026-11-02');
    const csv=page.locator('.import-disclosure').first();
    await csv.locator('summary').click();
    await csv.locator('input[type=file]').setInputFiles({name:'arrivals.csv',mimeType:'text/csv',
      buffer:Buffer.from('vehicle_brand,vehicle_model,quantity,status,item_type,variant,category,color,model_year,vin,engine_number,order_date,actual_delivery_date\nTest,Cart,2,Arrived,Vehicle,Long,Utility,Green,2025,TEST2|TEST3,0002|0003,2025-04-01,2025-05-15\nTest,Inspection,1,Arrived,Service\nTest,Truck,1,Arrived,Vehicle')});
    await csv.getByText('Imported 3 records from arrivals.csv.').waitFor();
    const imported=await read(page);
    assert.deepEqual(imported.vehicles.map(x=>x.id).sort(),['OLD','VLM-0071','VLM-0072','VLM-0073','VLM-0074']);
    assert.equal(imported.vehicles.reduce((sum,v)=>sum+v.quantity,0),74);
    const unit=imported.vehicles.find(x=>x.id==='VLM-0073');
    assert.deepEqual([unit.vin,unit.engineNumber,unit.variant,unit.acquisitionDate,unit.deliveryDate],
      ['TEST3','0003','Long','2025-04-01','2025-05-15']);
    const entry=page.locator('main .record-entry').first();
    if (!(await form.isVisible())) await entry.locator('summary').click();
    await field('Vehicle Brand').fill('Test');
    await field('Vehicle Model').fill('Batch');
    await field('Supplier Name').fill('Test Supplier');
    await field('Quantity').fill('5');
    await field('VIN / Chassis Number (1)').fill('VIN1');
    await button(form,'Next vehicles').click();
    await field('VIN / Chassis Number (5)').fill('VIN5');
    await field('Engine Number (5)').fill('005');
    await page.setViewportSize({width:390,height:844});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await button(form,'Previous vehicles').click();
    assert.equal(await field('VIN / Chassis Number (1)').inputValue(),'VIN1');
    await form.getByRole('combobox',{name:'Status',exact:true}).selectOption('Ordered');
    await button(form,'Create request').click();
    await row(page,'Batch').getByText('Ordered',{exact:true}).waitFor();
    const saved=(await read(page)).procurementRequests[0];
    assert.equal(saved.orderDate,await page.evaluate(()=>new Date().toLocaleDateString('sv-SE')));
    assert.equal(saved.additionalUnits[3].engineNumber,'005');
    assert.equal(saved.additionalUnits[3].vin,'VIN5');
    assert.equal(saved.actualDeliveryDate,'');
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
      if(table==='procurement_requests'&&request.method()==='PATCH')return reply(request.postDataJSON());
      if(table==='procurement_requests')return reply([{procurement_id:'PRC-0060',vehicle_brand:original.brand,vehicle_model:original.model,quantity:1,status:'In Transit',item_type:'Vehicle',
        supplier_name:'Test Supplier',variant:'AMG',category:'SUV',color:'Black',model_year:2026,vin:'TEST006',engine_number:'0006',actual_delivery_date:'2026-02-20'}]);
      if(table==='receive_procurement'){
        const {p_request}=request.postDataJSON();
        return reply({request:{...p_request,inventory_ids:['VLM-0071']},vehicles:[{...original,id:'VLM-0071',linked_procurement_id:p_request.procurement_id,quantity:1,status:'Available'}],added:1});
      }
      if(table==='procurement_timeline'&&request.method()==='POST')return reply(request.postDataJSON());
      return reply([]);
    });
    await signed.goto(app);
    await go(signed,'Procurement');
    await button(row(signed,'PRC-0060'),'Edit').click();
    const signedForm=signed.locator('form.procurement-form');
    await signedForm.getByLabel('Order Date',{exact:true}).fill('2026-01-15');
    await signedForm.getByLabel('Color',{exact:true}).fill('Graphite');
    await button(signedForm,'Save request').click();
    await row(signed,'PRC-0060').getByText(/Graphite/).waitFor();
    assert.deepEqual(writes.map(([table])=>table),['procurement_requests']);
    const savedRow=writes.shift()[1];
    assert.deepEqual([savedRow.order_date,savedRow.vin,savedRow.color],['2026-01-15','TEST006','Graphite']);
    await confirm(signed);
    assert.deepEqual(writes.map(([table])=>table),['receive_procurement']);
    assert.equal(writes[0][1].p_company,company);
    assert.equal(writes[0][1].p_edit_id,'PRC-0060');
    assert.equal(writes[0][1].p_request.status,'Arrived');
    const payload=writes[0][1].p_request;
    assert.deepEqual([payload.variant,payload.category,payload.color,payload.model_year,payload.vin,payload.engine_number,payload.order_date,payload.actual_delivery_date],
      ['AMG','SUV','Graphite',2026,'TEST006','0006','2026-01-15','2026-02-20']);
    assert.deepEqual(errors,[]);
    console.log('Signed-in receipt passed with simulated Supabase. One company-scoped receipt and no duplicate stock write.');
  } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

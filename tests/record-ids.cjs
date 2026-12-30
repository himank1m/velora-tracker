const assert=require('node:assert/strict');
const {chromium}=require('@playwright/test');
const base=new URL(process.env.HALO_TEST_URL || 'http://127.0.0.1:4184');
assert.ok(['localhost','127.0.0.1'].includes(base.hostname));

(async()=>{
  const browser=await chromium.launch();
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:1366,height:860}});
  page.setDefaultTimeout(18000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>new URL(route.request().url()).origin===base.origin ? route.continue() : route.abort());
  const button=(root,name)=>root.getByRole('button',{name,exact:true}).first();
  const go=async name=>button(page.getByRole('navigation',{name:'Workspace modules'}),name).click();
  const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('velora-guest-records')));
  try {
    await page.goto(new URL('/app',base).href);
    await button(page,'Continue as Guest').click();
    await go('Orders');
    const original=await read();
    const lists=[
      ['Orders','Order Number','VLO','orders','orderNumber','order_number,customer_name,vehicle','Sample Buyer,Stock A'],
      ['Procurement','Procurement ID','PRC','procurementRequests','procurementId','procurement_id,vehicle_brand,vehicle_model,order_number','Test,Vehicle,41'],
      ['Shipments','Shipment ID','SHP','shipments','shipmentId','shipment_id,customer_name,vehicle,destination_country,order_number','Sample Buyer,Stock A,India,41'],
      ['Quotes','Quote ID','QUO','quotes','quoteId','quote_id,customer_name,vehicle','Sample Buyer,Stock A'],
      ['Inventory','Vehicle ID','VLM','vehicles','id','vehicle_id,brand,model,category,procurement_id,shipment_id,order_number','Test,Coupe,Car,41,42,41'],
    ];
    for(const [tab,label,prefix,key,field,header,data] of lists){
      await go(tab);
      const entry=page.locator('main .record-entry').first();
      await entry.locator('summary').click();
      const input=entry.getByLabel(label,{exact:true});
      const next = tab === 'Inventory' ? original.vehicles.reduce((sum,v)=>sum+v.quantity,1) : 1;
      assert.equal(await input.inputValue(),prefix+'-'+String(next).padStart(4,'0'),tab);
      await input.fill('55');
      await input.press('Tab');
      assert.equal(await input.inputValue(),prefix+'-0055');
      await input.fill(prefix+'-0001');
      const upload=page.locator('main .import-disclosure').first();
      await upload.locator('summary').click();
      await upload.locator('input[type=file]').setInputFiles({
        name:'rows.csv',mimeType:'text/csv',buffer:Buffer.from(header+'\n41,'+data+'\n,'+data),
      });
      await upload.getByText(/Imported 2 records/).waitFor();
      const store=await read();
      assert.equal(store[key].length,original[key].length+2);
      assert.equal(store[key][1][field],prefix+'-0041');
      assert.equal(store[key][0][field],prefix+'-0042');
      assert.equal(await input.inputValue(),prefix+'-0043');
      await input.fill('42');
      assert.equal(await input.evaluate(el=>el.checkValidity()),false);
      await input.fill('43');
      assert.equal(await input.evaluate(el=>el.checkValidity()),true);
      if(['Shipments','Procurement'].includes(tab)) assert.equal(store[key][0].linkedOrderId,store.orders[1].id);
      if(original[key].length){
        const legacy=original[key][0][field];
        const row=page.locator('main tbody tr').filter({hasText:legacy}).first();
        await row.getByText('Edit',{exact:true}).click();
        assert.equal(await input.inputValue(),legacy);
      }
      console.log(tab,'prefill, typing and multirow CSV passed.');
    }
    await page.reload();
    await go('Shipments');
    const entry=page.locator('.record-entry').first();
    await entry.locator('summary').click();
    assert.equal(await entry.getByLabel('Shipment ID',{exact:true}).inputValue(),'SHP-0043');
    const final=await read();
    assert.equal(final.vehicles[0].id,'VLM-0042');
    assert.equal(final.vehicles[0].linkedProcurementId,'PRC-0041');
    assert.equal(final.vehicles[0].linkedShipmentId,'SHP-0042');
    assert.equal(final.vehicles[0].linkedOrderId,final.orders[1].id);
    assert.deepEqual(errors,[]);
  } finally {await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});

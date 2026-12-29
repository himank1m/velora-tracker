const assert = require('node:assert/strict');
const { chromium } = require('@playwright/test');
const { loadEnv } = require('vite');
const base = new URL(process.env.HALO_TEST_URL || 'http://127.0.0.1:4184');
assert.ok(['localhost', '127.0.0.1'].includes(base.hostname));

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  try {
    const page = await browser.newPage({ serviceWorkers:'block', viewport:{width:1366,height:860} });
    page.setDefaultTimeout(20000);
    page.on('pageerror', err => errors.push(err.message));
    await page.route('**/*', route => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
    const button = name => page.getByRole('button',{name,exact:true}).first();
    const inventory = () => page.getByRole('navigation',{name:'Workspace modules'}).getByRole('button',{name:'Inventory',exact:true}).click();
    const filter = page.getByLabel('Filter by location',{exact:true});
    const entry = page.locator('.record-entry').first();
    const field = name => entry.getByLabel(name,{exact:true});
    const atlas = page.locator('section.atlas');
    const form = atlas.locator('form');
    const save = () => form.locator('button[type=submit]').click();
    const row = text => page.locator('main tbody tr').filter({hasText:text}).first();
    await page.goto(new URL('/app',base).href);
    await button('Continue as Guest').click();
    await inventory();
    await page.getByText(/No active locations/).waitFor();
    assert.deepEqual(await filter.locator('option').allTextContents(), ['All locations']);
    await button('Open ATLAS').click();
    for (const [id,name] of [['DEPOT','Central depot'],['BAY','Bay 7']]) {
      await button('New location').click();
      await form.locator('[name=id]').fill(id);
      await form.locator('[name=name]').fill(name);
      await form.locator('[name=type]').fill('Yard');
      if (id==='BAY') await form.locator('[name=parent]').selectOption('DEPOT');
      await save();
      await atlas.getByRole('heading',{name,exact:true}).waitFor();
    }
    await inventory();
    const options = ['Central depot · DEPOT','Central depot / Bay 7 · BAY'];
    assert.deepEqual(await filter.locator('option').allTextContents(), ['All locations',...options]);
    await entry.locator('summary').click();
    assert.deepEqual(await field('Location').locator('option').allTextContents(), ['Unassigned',...options]);
    await field('Brand').fill('Test Motors');
    await field('Model').fill('Compass');
    await field('Category').fill('Truck');
    await field('Location').selectOption('BAY');
    await button('Add vehicle').click();
    await row('Compass').getByText('Central depot / Bay 7').waitFor();
    await filter.selectOption('DEPOT');
    assert.equal(await row('Compass').count(),0);
    await filter.selectOption('BAY');
    await row('Compass').getByText('Edit').click();
    assert.equal(await field('Location').inputValue(),'BAY');
    await field('Location').selectOption('DEPOT');
    await button('Save vehicle').click();
    await filter.selectOption('DEPOT');
    await row('Compass').getByText('Central depot',{exact:true}).waitFor();
    await button('Open ATLAS').click();
    await button('Locations').click();
    await atlas.locator('.atlas-tree button').filter({hasText:'Central depot'}).first().click();
    await button('Edit location').click();
    await form.locator('[name=name]').fill('North hub');
    await save();
    await atlas.getByRole('heading',{name:'North hub',exact:true}).waitFor();
    await page.reload();
    await inventory();
    await filter.selectOption('DEPOT');
    await row('Compass').getByText('North hub',{exact:true}).waitFor();
    await filter.selectOption('');
    const csv = page.locator('.import-disclosure').first();
    await csv.locator('summary').click();
    const upload = location => csv.locator('input[type=file]').setInputFiles({
      name:'vehicles.csv',mimeType:'text/csv',
      buffer:Buffer.from('vehicle_id,brand,model,location_name\nX1,Test,One,North hub\nX2,Test,Two,'+location)
    });
    await upload('Unknown');
    await csv.getByText(/Row 3 needs/).waitFor();
    assert.equal(await row('X1').count(),0);
    await upload('BAY');
    await csv.getByText(/Imported 2 records/).waitFor();
    await row('X1').getByText('North hub',{exact:true}).waitFor();
    await row('X2').getByText('North hub / Bay 7').waitFor();
    await page.setViewportSize({width:390,height:844});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1));
    if (process.env.HALO_PROOF) await page.screenshot({path:process.env.HALO_PROOF+'/inventory-atlas.png'});
    await page.close();
    console.log('Guest ATLAS creation, nested locations, add, edit, filter, rename, reload, CSV and phone width passed.');

    // An isolated sign-in checks the real client request without reading a live tenant.
    const api = new URL(loadEnv('production',process.cwd()).VITE_SUPABASE_URL);
    const company='10000000-0000-4000-8000-000000000002';
    const supplierId='20000000-0000-4000-8000-000000000003';
    const user={id:'10000000-0000-4000-8000-000000000001',email:'staff@example.test',app_metadata:{},user_metadata:{}};
    const signed = await browser.newPage({serviceWorkers:'block'});
    signed.setDefaultTimeout(20000);
    signed.on('pageerror', err=>errors.push(err.message));
    await signed.addInitScript(({key,user})=>localStorage.setItem(key,JSON.stringify({
      access_token:'test',refresh_token:'test',expires_at:Math.floor(Date.now()/1000)+600,user
    })),{key:'sb-'+api.hostname.split('.')[0]+'-auth-token',user});
    const calls=[];
    let saved;
    await signed.route('**/*',async route=>{
      const request=route.request(),url=new URL(request.url());
      if (url.origin===base.origin) return route.continue();
      if (url.origin!==api.origin) return route.abort();
      const table=url.pathname.split('/').pop();
      const reply=json=>route.fulfill({json});
      if (table==='profiles') return reply([{...user,role:'Inventory Manager',onboarding_pending:false}]);
      if (table==='companies') return reply([{id:company,name:'Test company',is_primary:true}]);
      if (table==='suppliers') return reply([{id:supplierId,supplier_name:'Fleet Partners',company_id:company}]);
      if (table==='synchrony_inbox') return reply({items:[],recommendations:true});
      if (table==='atlas_sync') {
        const body=request.postDataJSON();
        calls.push(body);
        if (calls.length===1) return route.fulfill({status:503,json:{message:'Test sync interruption'}});
        const updates = [
          {seq:1,data:{kind:'place',id:'A',name:'Front lot',status:'Active'}},
          {seq:2,data:{kind:'place',id:'B',name:'Rear lot',status:'Active'}},
          {seq:3,data:{kind:'place',id:'A',name:'Front lot',status:'Inactive'}},
        ];
        return reply(body.since ? updates.slice(body.since) : updates.slice(0,2));
      }
      if (table==='vehicles') {
        if (request.method()==='PATCH') {
          saved=request.postDataJSON();
          return reply(saved);
        }
        return reply([saved || {id:'V-1',brand:'Legacy',model:'Hatch',category:'Car',quantity:1,status:'Available',location_name:'Seoul HQ',arrival_date:'2026-02-10'}]);
      }
      return reply([]);
    });
    await signed.goto(new URL('/app',base).href);
    await signed.getByRole('navigation',{name:'Workspace modules'}).getByRole('button',{name:'Inventory',exact:true}).click();
    await signed.getByText(/Could not load ATLAS locations/).waitFor();
    await signed.getByRole('button',{name:'Retry',exact:true}).click();
    const menu=signed.getByLabel('Filter by location');
    await menu.locator('option[value=A]').waitFor({state:'attached'});
    assert.deepEqual(await menu.locator('option').allTextContents(),['All locations','Front lot · A','Rear lot · B']);
    await signed.locator('main tbody tr').filter({hasText:'Hatch'}).getByText('Edit').click();
    await signed.getByText('Saved location · Seoul HQ').waitFor();
    const supplierSelect = signed.getByRole('combobox',{name:'Supplier',exact:true});
    await supplierSelect.selectOption({label:'Fleet Partners'});
    await signed.getByLabel('Acquisition Date',{exact:true}).fill('2026-02-01');
    await signed.getByLabel('Location',{exact:true}).selectOption('A');
    await signed.getByRole('button',{name:'Save vehicle'}).click();
    await signed.getByText(/This location is unavailable/).waitFor();
    assert.equal(saved,undefined);
    assert.deepEqual(await menu.locator('option').allTextContents(),['All locations','Rear lot · B']);
    await signed.getByLabel('Location',{exact:true}).selectOption('B');
    await signed.getByRole('button',{name:'Save vehicle'}).click();
    await signed.locator('main tbody').getByText('Rear lot',{exact:true}).waitFor();
    assert.equal(saved.location_name,'B · Rear lot');
    assert.equal(saved.supplier_id,supplierId);
    assert.equal(saved.acquisition_date,'2026-02-01');
    assert.equal(saved.arrival_date,'2026-02-10');
    assert.ok(calls.every(call => call.company===company && call.command===null));
    assert.equal(calls.at(-1).since,3);
    await signed.reload();
    await signed.getByRole('navigation',{name:'Workspace modules'}).getByRole('button',{name:'Inventory',exact:true}).click();
    await signed.locator('main tbody tr').filter({hasText:'Hatch'}).getByText('Edit').click();
    assert.equal(await supplierSelect.inputValue(),supplierId);
    assert.equal(await signed.getByLabel('Acquisition Date',{exact:true}).inputValue(),'2026-02-01');
    assert.deepEqual(errors,[]);
    console.log('Signed-in company scope, retry, legacy location, mid-edit deactivation and vehicle save passed.');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1});

// Only target a local build. All Supabase calls are intercepted.
const assert = require('node:assert/strict');
const { chromium } = require('@playwright/test');
const { loadEnv } = require('vite');
const base = new URL(process.env.HALO_TEST_URL || 'http://127.0.0.1:4184');
assert.ok(['localhost','127.0.0.1'].includes(base.hostname));
const button = (page,name) => page.getByRole('button',{name,exact:true}).first();
const nav = (page,name) => button(page.getByRole('navigation',{name:'Workspace modules'}),name).click();

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  try {
    const page = await browser.newPage({ serviceWorkers:'block', viewport:{width:1366,height:850} });
    page.setDefaultTimeout(8000);
    page.on('pageerror',err=>errors.push(err.message));
    await page.route('**/*', route=> new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
    await page.goto(new URL('/app',base).href);
    await button(page,'Continue as Guest').click();
    await nav(page,'Procurement');
    const storage = () => page.evaluate(()=>JSON.parse(localStorage.getItem('velora-guest-records')));
    const initial = await storage();
    const modal = page.locator('dialog.delete-all-dialog[open]');
    const open = async name => {
      await button(page,'Delete all '+name).click();
      await modal.waitFor();
    };
    const close = async name => {
      await button(modal,name).click();
      await modal.waitFor({state:'detached'});
    };
    const clear = async (name,n) => {
      await open(name);
      const confirm = button(modal,'Delete '+n+(n===1?' record':' records'));
      await confirm.waitFor();
      assert.ok(await confirm.isDisabled());
      await modal.getByRole('textbox').fill('delete');
      assert.ok(await confirm.isDisabled());
      await modal.getByRole('textbox').fill('DELETE');
      await confirm.click();
      await modal.getByText(/records? deleted\./).waitFor();
      await close('Close');
    };
    await open('suppliers');
    await modal.getByRole('textbox').waitFor();
    await page.keyboard.press('Escape');
    await modal.waitFor({state:'detached'});
    assert.deepEqual((await storage()).suppliers,initial.suppliers);
    await clear('suppliers',initial.suppliers.length);
    assert.deepEqual((await storage()).suppliers,[]);
    assert.deepEqual((await storage()).procurementRequests,initial.procurementRequests);
    await open('suppliers');
    await modal.getByText(/already empty/).waitFor();
    await close('Close');
    await page.getByLabel('Search procurement',{exact:true}).fill('no matching data');
    await clear('procurement requests',initial.procurementRequests.length);
    await page.evaluate(()=>{
      const data = JSON.parse(localStorage.getItem('velora-guest-records'));
      data.vehicles = Array.from({length:57},(_,i)=>({...data.vehicles[0],id:'TEST-'+i}));
      data.quotes = [{quoteId:'Q-01',customerName:'Demo',status:'Draft',quantity:1}];
      data.documents = [{id:'D1',fileName:'Proof.pdf',uploadedAt:new Date().toISOString(),category:'Other'}];
      localStorage.setItem('velora-guest-records',JSON.stringify(data));
    });
    await page.reload();
    await nav(page,'Inventory');
    await page.getByLabel('Search vehicles',{exact:true}).fill('TEST-56');
    await open('inventory');
    await modal.getByRole('textbox').fill('DELETE');
    await page.evaluate(()=>{
      const data = JSON.parse(localStorage.getItem('velora-guest-records'));
      data.vehicles[0].brand = 'Updated';
      localStorage.setItem('velora-guest-records',JSON.stringify(data));
    });
    await button(modal,'Delete 57 records').click();
    await modal.getByText(/Records changed/).waitFor();
    await close('Close');
    assert.equal((await storage()).vehicles.length,57);
    await clear('inventory',57);
    assert.equal((await storage()).vehicles.length,0);
    await nav(page,'Quotes');
    await page.setViewportSize({width:360,height:720});
    await open('quotes');
    await modal.getByRole('textbox').waitFor();
    assert.ok(await modal.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await close('Cancel');
    await page.setViewportSize({width:1366,height:850});
    await clear('quotes',1);
    await page.reload();
    await nav(page,'Employees');
    await open('employees');
    await modal.getByText(/linked HR/).waitFor();
    await close('Close');
    assert.deepEqual((await storage()).payrollRecords,initial.payrollRecords);
    for (const [tab,register] of [['Departments','departments'],['Attendance','attendance records'],
      ['Leave','leave requests'],['Performance','performance notes'],['Payroll','payroll records']]) {
      await button(page.locator('main .tabs'),tab).click();
      await button(page,'Delete all '+register).waitFor();
    }
    await clear('payroll records',initial.payrollRecords.length);
    await button(page.locator('main .tabs'),'Employees').click();
    await clear('employees',initial.employees.length);
    for (const [tab,register] of [['Orders','orders'],['Customers','customers'],['Shipments','shipments'],
      ['Shipments','logistics partners'],['Finance','profit center records']]) {
      await nav(page,tab);
      await button(page,'Delete all '+register).waitFor();
    }
    const after = await storage();
    for (const key of ['employees','payrollRecords','quotes','suppliers','vehicles','procurementRequests']) assert.deepEqual(after[key],[]);
    for (const key of ['customers','orders','shipments','logisticsPartners','financeRecords']) assert.deepEqual(after[key],initial[key]);

    await nav(page,'Documents');
    await clear('documents',1);
    assert.deepEqual((await storage()).documents,[]);
    await page.getByText('Document Vault trash',{exact:true}).click();
    await button(page.locator('main details'),'Restore').click();
    await page.locator('.document-card').getByText('Proof.pdf').waitFor();
    assert.deepEqual((await storage()).trashedDocuments,[]);
    await nav(page,'ATLAS');
    const atlas = page.locator('section.atlas');
    const field = name => atlas.locator('[name="'+name+'"]');
    const save = () => atlas.locator('form button[type=submit]').click();
    for (const id of ['YARD','BAY']) {
      await button(atlas,'New location').click();
      await field('id').fill(id);
      await field('name').fill(id);
      await field('type').fill('Depot');
      if (id==='BAY') await field('parent').selectOption('YARD');
      await save();
      await atlas.getByRole('heading',{name:id,exact:true}).waitFor();
    }
    await button(atlas,'Register asset').click();
    await field('id').fill('CAR');
    await field('name').fill('Test vehicle');
    await field('category').fill('Vehicle');
    await field('location').selectOption('BAY');
    await save();
    await button(atlas,'Locations').click();
    await open('locations');
    await modal.getByText(/assets at this location/).waitFor();
    await close('Close');
    await button(atlas,'Assets').click();
    await clear('assets',1);
    await button(atlas,'Locations').click();
    await clear('locations',2);
    await button(atlas,'Deleted').click();
    await button(atlas,'Restore asset').waitFor();
    assert.equal(await atlas.getByRole('button',{name:'Restore location',exact:true}).count(),2);

    const api = new URL(loadEnv('production',process.cwd()).VITE_SUPABASE_URL);
    const company='10000000-0000-4000-8000-000000000002';
    const user={id:'10000000-0000-4000-8000-000000000001',email:'staff@example.test',app_metadata:{},user_metadata:{}};
    const signed = await browser.newPage({serviceWorkers:'block'});
    signed.setDefaultTimeout(9000);
    signed.on('pageerror',err=>errors.push(err.message));
    await signed.addInitScript(({key,user})=>localStorage.setItem(key,JSON.stringify({
      access_token:'test',refresh_token:'test',expires_at:Math.floor(Date.now()/1000)+600,user
    })),{key:'sb-'+api.hostname.split('.')[0]+'-auth-token',user});
    const calls = [];
    await signed.route('**/*',async route=>{
      const request=route.request(),url=new URL(request.url());
      if (url.origin===base.origin) return route.continue();
      if (url.origin!==api.origin) return route.abort();
      const table=url.pathname.split('/').pop();
      const reply=json=>route.fulfill({json});
      if (table==='profiles') return reply([{...user,role:'Inventory Manager',onboarding_pending:false}]);
      if (table==='companies') return reply([{id:company,name:'Test company',is_primary:true}]);
      if (table==='synchrony_inbox') return reply({items:[],recommendations:true});
      if (table==='vehicles' && calls.length<2) return reply([{id:'V',model:'Demo car',brand:'Test',quantity:1}]);
      if (table==='department_bulk_delete') {
        calls.push(request.postDataJSON());
        return reply(calls.length===1 ? {count:1200,snapshot:'reviewed'} : {deleted:1200});
      }
      return reply([]);
    });
    await signed.goto(new URL('/app',base).href);
    await nav(signed,'Inventory');
    await button(signed,'Delete all inventory').click();
    const dialog = signed.locator('dialog.delete-all-dialog[open]');
    await dialog.getByText('Test company',{exact:true}).waitFor();
    await dialog.getByRole('textbox').fill('DELETE');
    await button(dialog,'Delete 1,200 records').click();
    await dialog.getByText('1,200 records deleted.').waitFor();
    await button(dialog,'Close').click();
    assert.deepEqual(calls,[null,'reviewed'].map(p_snapshot=>({p_company:company,p_register:'vehicles',p_snapshot})));
    assert.equal(await signed.getByText('Demo car').count(),0);
    assert.deepEqual(errors,[]);
    console.log('Department delete UI passed: 18 lists, cancellation, stale data, filtering, mobile, guest and signed-in RPC.');
  } finally {
    await browser.close();
  }
})().catch(err=>{console.error(err);process.exitCode=1;});

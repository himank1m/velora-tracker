const assert = require('node:assert/strict');
const { chromium } = require('@playwright/test');
const base = new URL(process.env.HALO_TEST_URL || 'http://127.0.0.1:4184');
assert.ok(['localhost', '127.0.0.1'].includes(base.hostname));

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ serviceWorkers:'block', viewport:{width:1366,height:860} });
    page.setDefaultTimeout(18000);
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.route('**/*', route => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
    const go = name => page.getByRole('navigation',{name:'Workspace modules'}).getByRole('button',{name,exact:true}).click();
    const row = text => page.locator('main tbody tr').filter({hasText:text}).first();
    const supplier = page.locator('.supplier-form');
    const entry = page.locator('.record-entry').first();
    const field = name => entry.getByLabel(name,{exact:true});
    const supplierSelect = entry.getByRole('combobox',{name:'Supplier',exact:true});
    const save = () => entry.locator('button[type=submit]').click();
    const shot = async name => {
      if (process.env.HALO_PROOF) await page.screenshot({path:process.env.HALO_PROOF+'/'+name+'.png'});
    };
    await page.goto(new URL('/app',base).href);
    await page.getByRole('button',{name:'Continue as Guest'}).click();
    await go('Procurement');
    await page.locator('.record-entry').filter({has:supplier}).locator('summary').click();
    await supplier.getByLabel('Supplier Name').fill('Lakeside Motors');
    await supplier.locator('button[type=submit]').click();
    await row('Lakeside Motors').waitFor();
    await go('Inventory');
    await entry.locator('summary').click();
    await field('Brand').fill('Test');
    await field('Model').fill('Saloon');
    await field('Category').fill('Car');
    const id = await supplierSelect.selectOption({label:'Lakeside Motors'});
    await field('Acquisition Date').fill('2026-01-02');
    await field('Arrival Date').fill('2026-01-08');
    await field('Delivery Date').fill('2026-01-18');
    await entry.locator('form').scrollIntoViewIfNeeded();
    await shot('inventory-supplier');
    await save();
    await row('Saloon').getByText('Lakeside Motors').waitFor();
    await row('Saloon').getByText('2026-01-02').waitFor();
    await go('Procurement');
    await row('Lakeside Motors').getByText('Edit',{exact:true}).click();
    await supplier.getByLabel('Supplier Name').fill('Lakeside Auto');
    await supplier.locator('button[type=submit]').click();
    await row('Lakeside Auto').waitFor();
    await page.reload();
    await go('Inventory');
    await page.getByPlaceholder('Search vehicles').fill('Lakeside Auto');
    await row('Saloon').getByText('Lakeside Auto').waitFor();
    await row('Saloon').getByText('Edit',{exact:true}).click();
    assert.equal(await supplierSelect.inputValue(),id[0]);
    assert.equal(await field('Acquisition Date').inputValue(),'2026-01-02');
    assert.equal(await field('Arrival Date').inputValue(),'2026-01-08');
    assert.equal(await field('Delivery Date').inputValue(),'2026-01-18');
    await page.setViewportSize({width:390,height:844});
    await supplierSelect.scrollIntoViewIfNeeded();
    await shot('inventory-supplier-mobile');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth + 1));
    await supplierSelect.selectOption('');
    await field('Acquisition Date').fill('');
    await save();
    await page.getByPlaceholder('Search vehicles').fill('Saloon');
    await row('Saloon').getByText('2026-01-02').waitFor({state:'detached'});
    assert.equal(await row('Saloon').getByText('Lakeside Auto').count(),0);
    await page.getByPlaceholder('Search vehicles').fill('');
    const csv = page.locator('.import-disclosure').first();
    await csv.locator('summary').click();
    const upload = date => csv.locator('input[type=file]').setInputFiles({
      name:'stock.csv',mimeType:'text/csv',
      buffer:Buffer.from('vehicle_id,brand,model,supplier_name,acquisition_date\nNEW1,Test,Coupe,Lakeside Auto,'+date)
    });
    await upload('2026-02-30');
    await csv.getByText(/Row 2 needs a valid acquisition date/).waitFor();
    await upload('2026-02-20');
    await row('NEW1').getByText('Lakeside Auto').waitFor();
    await row('NEW1').getByText('2026-02-20').waitFor();
    assert.deepEqual(errors,[]);
    console.log('Passed supplier creation and rename, independent dates, search, edit, reload, clearing, mobile and CSV.');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1});

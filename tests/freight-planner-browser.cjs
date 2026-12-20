const assert = require('node:assert/strict');
const { chromium } = require('@playwright/test');
const base = new URL(process.env.FREIGHT_TEST_URL || 'http://127.0.0.1:4184');
assert.ok(['localhost', '127.0.0.1'].includes(base.hostname));
(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({viewport:{width:1366,height:900},locale:'en-US'});
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (r) => new URL(r.request().url()).origin === base.origin ? r.continue() : r.abort());
    await page.goto(new URL('/app',base).href, {waitUntil:'domcontentloaded'});
    await page.getByRole('button',{name:'Continue as Guest'}).click();
    await page.getByRole('navigation',{name:'Workspace modules'}).getByRole('button',{name:'Shipments',exact:true}).click();
    await page.locator('main .toolbar').getByRole('button',{name:'Freight Planner',exact:true}).click();
    const desk = page.locator('.freight-planner');
    const field = (label) => desk.getByLabel(label,{exact:true});
    for (const [label,value] of Object.entries({'Pickup location':'Busan','Delivery location':'Mumbai','Evaluation date':'2026-12-18','Value of one transit day (optional)':'20'})) await field(label).fill(value);
    await field('Comparison currency').selectOption('USD');
    await field('Quote currency').selectOption('USD');
    const confirm = () => desk.getByRole('checkbox',{name:/confirmed cargo/}).check();
    async function fill(name, rate, days) {
      for (const [label,value] of Object.entries({'Carrier or forwarder':name,'Quote reference / scope':'Test, port-to-port','Base freight rate':rate,'Quote expiry':'2026-12-31','Transit days':days})) await field(label).fill(value);
      await confirm();
    }
    await fill('Economy Freight','800','25');
    await desk.getByRole('button',{name:'Add quote'}).click();
    await field('Freight mode').selectOption('fcl');
    await fill('Express Freight','950','10');
    const recommendations = desk.getByRole('region',{name:'Recommendations',exact:true});
    assert.match(await recommendations.innerText(), /Cheapest eligible\s+Economy Freight/);
    assert.match(await recommendations.innerText(), /Best fit\s+Express Freight/);
    await field('Maximum transit days (optional)').fill('20');
    assert.match(await recommendations.innerText(), /Cheapest eligible\s+Express Freight/);
    await desk.getByRole('button',{name:'PDF comparison'}).click();
    const studio = page.getByRole('dialog',{name:'PDF Studio'});
    const [download] = await Promise.all([page.waitForEvent('download'),studio.getByRole('button',{name:'Download PDF'}).click()]);
    assert.match(download.suggestedFilename(),/^velora-freight-.*\.pdf$/);
    await studio.getByRole('button',{name:'Close PDF Studio'}).click();
    await page.setViewportSize({width:390,height:844});
    await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth + 1);
    assert.deepEqual(errors,[]);
    console.log('Freight Planner: shipment navigation, cheapest vs best fit, transit eligibility, PDF, and mobile passed.');
  } finally { await browser.close(); }
})().catch((error) => {console.error(error);process.exitCode=1;});

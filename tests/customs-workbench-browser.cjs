const assert = require('node:assert/strict');
const { chromium } = require('@playwright/test');
const base = new URL(process.env.CUSTOMS_TEST_URL || 'http://127.0.0.1:4184');
assert.ok(['127.0.0.1', 'localhost'].includes(base.hostname));

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 900 }, locale: 'en-US' });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (r) => new URL(r.request().url()).origin === base.origin ? r.continue() : r.abort());
    await page.goto(new URL('/app', base).href, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Continue as Guest' }).click();
    await page.getByRole('navigation', { name: 'Workspace modules' }).getByRole('button', { name: 'Shipments', exact: true }).click();
    await page.locator('main .toolbar').getByRole('button', { name: 'Customs Workbench', exact: true }).click();
    const workbench = page.locator('.customs-workbench');
    const cargo = workbench.getByRole('region', { name: 'Cargo and charges' });
    await workbench.getByRole('combobox', { name: 'Destination' }).selectOption('GB');
    async function fillCargo(description, quantity, invoice, customs) {
      for (const [label, value] of Object.entries({
        Description: description, 'Verified tariff code': '1234.56.78', 'Country of origin': 'Japan',
        'Dutiable quantity': quantity, 'Invoice line total (GBP)': invoice, 'Verified customs value (GBP)': customs, 'Tariff or broker reference': 'Testing only',
      })) await cargo.getByLabel(label, { exact: true }).fill(value);
    }
    await fillCargo('Test vehicle', '1', '10000', '11000');
    await cargo.getByLabel('Rate (%)', { exact: true }).fill('10');
    await cargo.getByRole('checkbox').check();
    await workbench.getByLabel('Freight not included in invoice (GBP)', { exact: true }).fill('1000');
    assert.match(await workbench.locator('.tax-total').innerText(), /12,100\.00/);
    await cargo.getByRole('button', { name: 'Add cargo' }).click();
    await cargo.getByRole('combobox', { name: 'Commodity group' }).selectOption('Fuel');
    await fillCargo('Test fuel', '100.125', '50', '60');
    await cargo.getByRole('combobox', { name: 'Calculation basis' }).selectOption('unit');
    await cargo.getByLabel('Amount per unit', { exact: true }).fill('0.1234');
    await cargo.getByRole('checkbox').check();
    assert.match(await workbench.locator('.tax-total').innerText(), /12,162\.36/);
    await workbench.getByRole('button', { name: 'PDF brief' }).click();
    const studio = page.getByRole('dialog', { name: 'PDF Studio' });
    const [file] = await Promise.all([page.waitForEvent('download'), studio.getByRole('button', { name: 'Download PDF' }).click()]);
    assert.match(file.suggestedFilename(), /^velora-customs-.*\.pdf$/);
    await studio.getByRole('button', { name: 'Close PDF Studio' }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth + 1);
    await workbench.getByRole('combobox', { name: 'Destination' }).selectOption('IN');
    await workbench.getByRole('button', { name: 'PDF brief' }).isDisabled().then(assert.ok);
    assert.equal(await cargo.getByLabel('Invoice line total (INR)', { exact: true }).inputValue(), '');
    assert.deepEqual(errors, []);
    console.log('Customs Workbench: shipment entry, mixed vehicle/fuel charges, PDF, mobile layout, and destination reset passed.');
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exitCode = 1; });

const assert = require('node:assert/strict');
const { chromium } = require('@playwright/test');
const fs = require('node:fs/promises');
const base = new URL(process.env.TAX_TEST_URL || 'http://127.0.0.1:4184');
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
    await page.getByRole('navigation', { name: 'Workspace modules' }).getByRole('button', { name: 'Finance', exact: true }).click();
    await page.locator('main .toolbar').getByRole('button', { name: 'Tax Workbench' }).click();
    const workbench = page.locator('.tax-workbench');
    const fillAmounts = async () => {
      await workbench.getByLabel('Quoted sale price').fill('1000');
      await workbench.getByLabel('Direct cost before purchase tax').fill('600');
    };
    const choose = (name) => workbench.getByRole('group', { name: 'Tax market' }).getByRole('button', { name });
    await choose(/United Kingdom/).click();
    await workbench.getByLabel('Transaction date').fill('2026-12-18');
    await workbench.getByLabel('VAT treatment').selectOption('standard');
    await fillAmounts();
    assert.match(await workbench.locator('.tax-total').innerText(), /1,200\.00/);
    const stress = workbench.getByRole('region', { name: 'Price and cost sensitivity table' });
    assert.equal(await stress.getByRole('button').count(), 9);
    await workbench.getByLabel('Scenario name').fill('UK reference deal');
    await workbench.getByRole('button', { name: 'Save scenario' }).click();
    await workbench.getByText('UK reference deal', { exact: true }).waitFor();
    await workbench.getByRole('button', { name: 'PDF brief' }).click();
    const studio = page.getByRole('dialog', { name: 'PDF Studio' });
    await studio.getByLabel('Paper size').selectOption('letter');
    await studio.getByLabel('Orientation').selectOption('landscape');
    await studio.getByLabel('Layout').selectOption('banner');
    await studio.getByLabel('Banner color').fill('#ad5642');
    await studio.getByRole('button', { name: 'Preview PDF' }).click();
    await studio.getByTitle('Generated PDF preview').waitFor();
    const [brief] = await Promise.all([page.waitForEvent('download'), studio.getByRole('button', { name: 'Download PDF' }).click()]);
    assert.equal(brief.suggestedFilename(), 'velora-tax-gb-2026-12-18.pdf');
    assert.equal((await fs.readFile(await brief.path())).subarray(0, 5).toString(), '%PDF-');
    if (process.env.TAX_PDF_SAMPLE) await brief.saveAs(process.env.TAX_PDF_SAMPLE);
    await studio.getByRole('button', { name: 'Close PDF Studio' }).click();
    await workbench.getByRole('button', { name: 'Pin baseline' }).click();
    await workbench.getByLabel('Price basis').selectOption('inclusive');
    assert.match(await workbench.getByRole('region', { name: 'Scenario comparison' }).innerText(), /-GBP\s*200\.00/);
    await choose(/United States$/).click();
    await fillAmounts();
    await workbench.getByLabel('State sales tax').fill('6');
    await workbench.getByLabel('Local sales tax').fill('2');
    await workbench.getByText('Currencies differ', { exact: false }).waitFor();
    const [file] = await Promise.all([page.waitForEvent('download'), workbench.getByRole('button', { name: 'Export estimate' }).click()]);
    assert.match(file.suggestedFilename(), /velora-tax-us-2026-12-18\.json/);
    await choose(/Brazil/).click();
    await fillAmounts();
    assert.equal(await workbench.getByRole('button', { name: 'Export estimate' }).isDisabled(), true);
    await workbench.getByLabel('ICMS', { exact: true }).fill('200');
    await workbench.getByRole('checkbox', { name: /confirmed/ }).check();
    assert.match(await workbench.locator('.tax-total').innerText(), /1,200\.00/);
    await page.setViewportSize({ width: 390, height: 844 });
    const geometry = await page.evaluate(() => ({
      width: innerWidth, document: document.documentElement.scrollWidth,
      excess: [...document.querySelectorAll('body *')].filter((el) => !el.closest('.tax-compare-scroll') && el.scrollWidth > el.clientWidth + 10)
        .slice(0, 24).map((el) => [el.tagName, el.getAttribute('class'), el.scrollWidth, el.clientWidth, getComputedStyle(el).overflowX]),
    }));
    assert.ok(geometry.document <= 391, JSON.stringify(geometry));
    await workbench.getByRole('button', { name: 'Load baseline' }).click();
    assert.match(await workbench.locator('.tax-total').innerText(), /1,200\.00/);
    if (process.env.TAX_SCREENSHOT) await page.screenshot({ path: process.env.TAX_SCREENSHOT });
    const nav = page.getByRole('navigation', { name: 'Workspace modules' });
    await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
    await nav.getByRole('button', { name: 'Orders', exact: true }).click();
    await page.getByRole('button', { name: 'Invoice', exact: true }).first().click();
    await studio.getByLabel('Paper size').selectOption('a4');
    await studio.getByLabel('Orientation').selectOption('portrait');
    const [invoice] = await Promise.all([page.waitForEvent('download'), studio.getByRole('button', { name: 'Download PDF' }).click()]);
    assert.match(invoice.suggestedFilename(), /^INV-.*\.pdf$/i);
    if (process.env.INVOICE_PDF_SAMPLE) await invoice.saveAs(process.env.INVOICE_PDF_SAMPLE);
    await studio.getByRole('button', { name: 'Close PDF Studio' }).click();
    await page.setViewportSize({ width: 1366, height: 900 });
    await nav.getByRole('button', { name: 'Quotes', exact: true }).click();
    if (await page.getByRole('button', { name: 'Quote PDF', exact: true }).count()) {
      await page.getByRole('button', { name: 'Quote PDF', exact: true }).first().click();
      await studio.getByText('Quotation / Velora Guest Workspace').waitFor();
      await studio.getByRole('button', { name: 'Close PDF Studio' }).click();
    }
    await nav.getByRole('button', { name: 'Reports', exact: true }).click();
    await page.getByRole('button', { name: 'Export PDF', exact: true }).first().click();
    await studio.getByRole('button', { name: 'Preview PDF' }).click();
    await studio.getByTitle('Generated PDF preview').waitFor();
    await studio.getByRole('button', { name: 'Close PDF Studio' }).click();
    await page.reload();
    await nav.getByRole('button', { name: 'Tax Workbench', exact: true }).click();
    await workbench.getByText('UK reference deal', { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    console.log('Tax Workbench and PDF Studio: scenarios, sensitivity grid, VAT, baseline, Brazil confirmation, JSON export, preview, PDF downloads and mobile width passed.');
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });

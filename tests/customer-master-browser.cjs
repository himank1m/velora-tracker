const assert = require('node:assert/strict');
const { chromium } = require('@playwright/test');
const base = new URL(process.env.CUSTOMER_TEST_URL || 'http://127.0.0.1:4184');
assert.ok(['localhost', '127.0.0.1'].includes(base.hostname));

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (r) => new URL(r.request().url()).origin === base.origin ? r.continue() : r.abort());
    await page.goto(new URL('/app', base).href, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Continue as Guest' }).click();
    const nav = page.getByRole('navigation', { name: 'Workspace modules' });
    await nav.getByRole('button', { name: 'Customers', exact: true }).click();
    await page.getByRole('button', { name: 'Add customer', exact: true }).click();
    const editor = page.getByRole('dialog', { name: 'Add customer' });
    await editor.getByLabel('Customer name', { exact: true }).fill('Asterline Demo Motors');
    await editor.getByText('Possible duplicate').waitFor();
    await editor.getByLabel('Customer name', { exact: true }).fill('Juniper Test Fleet');
    await editor.getByLabel('Email', { exact: true }).fill('fleet@juniper.example');
    await editor.getByRole('button', { name: 'Continue', exact: true }).click();
    await editor.getByLabel('Billing name (optional)', { exact: true }).fill('Juniper Billing');
    await editor.getByLabel('Shipping address (optional)', { exact: true }).fill('Test Depot 4');
    await editor.getByRole('button', { name: 'Continue', exact: true }).click();
    await editor.getByLabel('Credit days').fill('30');
    await editor.getByLabel('Next follow-up').fill('2001-01-01');
    await editor.getByRole('combobox', { name: /Relationship stage/ }).selectOption('Qualified');
    await editor.getByRole('button', { name: 'Save customer' }).click();
    await page.getByLabel('Filter customer follow-ups').selectOption('Overdue');
    const row = page.getByRole('row').filter({ hasText: 'Juniper Test Fleet' });
    await row.getByRole('button', { name: 'Profile', exact: true }).click();
    await page.getByText('Juniper Billing', { exact: true }).waitFor();
    await page.getByText('Test Depot 4', { exact: true }).waitFor();
    await page.getByLabel('Filter customer follow-ups').selectOption('All');
    await page.locator('.import-disclosure summary').filter({ hasText: 'Import customers' }).click();
    await page.getByLabel('Customer CSV').setInputFiles({
      name: 'sample.csv', mimeType: 'text/csv',
      buffer: Buffer.from('customer_name,email,credit_days\nJuniper Test Fleet,test@example.test,10\nPine Test Motors,pine@example.test,20\nCedar Test Motors,cedar@example.test,30'),
    });
    await page.getByText('2 ready / 1 skipped').waitFor();
    assert.equal(await page.getByRole('row').filter({ hasText: 'Pine Test Motors' }).count(), 0);
    await page.getByRole('button', { name: 'Import ready rows' }).click();
    await page.getByText('Imported 2 customer(s). 1 skipped during review.').waitFor();
    await page.getByRole('row').filter({ hasText: 'Pine Test Motors' }).waitFor();
    await page.getByRole('row').filter({ hasText: 'Cedar Test Motors' }).waitFor();
    await page.getByRole('button', { name: 'Export customers' }).click();
    await page.getByRole('dialog', { name: 'PDF Studio' }).getByRole('button', { name: 'Close PDF Studio' }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Add customer', exact: true }).click();
    assert.ok(await editor.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    assert.deepEqual(errors, []);
    console.log('Customer master: duplicate review, create, follow-up filter, CSV preview/import, PDF entry and mobile width passed.');
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exitCode = 1; });

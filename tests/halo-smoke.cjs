// Run against a local Vite dev or preview server. Never send requests to a live tenant.
const assert = require('node:assert/strict');
const { chromium } = require('@playwright/test');
const base = process.env.HALO_TEST_URL || 'http://127.0.0.1:4179';
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname));

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1366, height: 880 } });
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return url.origin === new URL(base).origin || ['blob:', 'data:'].includes(url.protocol)
      ? route.continue() : route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(45000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.stack || e.message));
  try {
    for (const path of ['/', '/home', '/demo', '/showcase', '/privacy']) {
      await page.goto(base + path, { waitUntil: 'domcontentloaded' });
      await page.locator('main h1').first().waitFor();
      console.log('Public', path);
    }
    await page.goto(base + '/app');
    await page.getByRole('button', { name: 'Forgot password?' }).click();
    await page.locator('input[type="email"]').fill('not-an-email');
    assert.equal(await page.locator('.auth-form').evaluate(form => form.checkValidity()), false);
    await page.getByRole('button', { name: 'Back to sign in' }).click();
    await page.getByRole('button', { name: 'Continue as Guest' }).click();
    const nav = page.getByRole('navigation', { name: 'Workspace modules' });
    await nav.locator('button[title]').first().waitFor();
    const pages = await nav.locator('button[title]').evaluateAll((els) => els.map((el) => el.title));
    assert.ok(pages.length > 10);
    assert.ok(!pages.includes('User Management'), 'Guest must not see role administration');
    const group = nav.locator('.halo-group').first();
    await group.click();
    assert.equal(await group.getAttribute('aria-expanded'), 'false');
    await group.click();
    const rail = page.getByRole('button', { name: 'Toggle sidebar' });
    await rail.click();
    await page.locator('.app.sidebar-collapsed').waitFor();
    await rail.click();
    for (const name of pages) {
      await nav.getByRole('button', { name, exact: true }).click();
      await page.waitForFunction((n) => document.querySelector('.page-title h1')?.textContent === n, name);
      await page.locator('main > .page-skeleton').waitFor({ state: 'detached' });
      await page.locator('main > :is(section,div,article,header):not(.topbar,.data-freshness,.app-message,[class*="skeleton"])').last().waitFor({ state: 'attached' });
      assert.equal(await page.getByText('Something interrupted this screen').count(), 0, name);
      console.log('Workspace', name);
    }
    await nav.getByRole('button', { name: 'Inventory', exact: true }).click();
    const editor = page.locator('.record-entry').first();
    await editor.locator('summary').click();
    await editor.getByRole('button', { name: 'Add vehicle', exact: true }).click();
    assert.equal(await editor.locator('form').evaluate(form => form.checkValidity()), false);
    await editor.getByLabel('Brand', { exact: true }).fill('Test marque');
    await editor.getByLabel('Model', { exact: true }).fill('Layout verification');
    await editor.getByLabel('Category', { exact: true }).fill('Sedan');
    await editor.getByRole('button', { name: 'Add vehicle', exact: true }).click();
    await page.getByPlaceholder('Search vehicles').fill('Layout verification');
    await page.locator('.table-shell tbody tr').filter({ hasText: 'Test marque' }).first().waitFor();
    await page.getByPlaceholder('Search vehicles').fill('no matching inventory record');
    await page.locator('.empty-state').first().waitFor();
    await nav.getByRole('button', { name: 'Settings', exact: true }).click();
    const settingsNav = page.getByRole('navigation', { name: 'Settings sections' });
    await settingsNav.getByRole('button', { name: 'Infrastructure' }).click();
    await page.getByRole('heading', { name: 'Infrastructure overview', exact: true }).waitFor();
    await settingsNav.getByRole('button', { name: 'Appearance' }).click();
    await page.getByLabel('Outline color', { exact: true }).selectOption('Custom');
    await page.getByLabel('Custom outline color', { exact: true }).fill('#bc7860');
    await page.getByLabel('Outline width').selectOption('3');
    await page.keyboard.press('Control+k');
    await page.getByRole('textbox', { name: 'Search Velora Spotlight' }).fill('Command Center');
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Arrange dashboard' }).click();
    const checkOutline = () => page.waitForFunction(() => {
      return ['.executive-kpis .metric', '.executive-trend-card', '.executive-dashboard .table-shell'].every((selector) => {
        const box = document.querySelector(selector);
        return box && getComputedStyle(box).borderTopWidth === '3px' && getComputedStyle(box).borderTopColor === 'rgb(188, 120, 96)';
      });
    });
    await checkOutline();
    await page.getByRole('button', { name: 'Move Risks and decisions up' }).click();
    assert.ok(await page.locator('.executive-decision-grid').evaluate((el) => el.nextElementSibling.classList.contains('executive-analytics-grid')));
    await page.keyboard.press('Escape');
    const account = page.getByRole('button', { name: 'Account and appearance' });
    await account.click();
    for (const theme of ['velora-light', 'grey-white', 'velora-dark']) {
      await page.getByLabel('Workspace theme').selectOption(theme);
      await page.waitForFunction((id) => document.documentElement.dataset.themePreset === id, theme);
    }
    await page.getByLabel('Content density').selectOption('Compact');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Focus mode' }).click();
    assert.equal(await nav.isVisible(), false);
    await page.reload();
    await page.locator('.app.halo-focus').waitFor();
    await checkOutline();
    await page.getByRole('button', { name: 'Focus mode' }).click();
    for (const width of [820, 390]) {
      await page.setViewportSize({ width, height: 850 });
      await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
      await nav.getByRole('button', { name: 'Command Center', exact: true }).click();
      await page.locator('.executive-dashboard').waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Dashboard overflow at ' + width);
    }
    await account.click();
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await page.getByRole('button', { name: 'Continue as Guest' }).waitFor();
    assert.deepEqual(errors, []);
    console.log('Passed 5 public paths, guest sign-in/out, ' + pages.length + ' modules, Spotlight, widget order, themes, density, focus, tablet and phone.');
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });

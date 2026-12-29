// Run against a local Vite instance built with VITE_SUPABASE_URL=https://setup-test.supabase.co
// and any nonempty dummy VITE_SUPABASE_ANON_KEY. No request leaves the browser.
const assert = require('node:assert/strict');
const { chromium } = require('@playwright/test');
const base = new URL(process.env.SETUP_TEST_URL || 'http://127.0.0.1:4192');
const mock = 'https://setup-test.supabase.co';
assert.ok(['localhost', '127.0.0.1'].includes(base.hostname));

const id = '00000000-0000-4000-8000-000000000001';
const companyId = '00000000-0000-4000-8000-000000000002';
const user = { id, aud: 'authenticated', email: 'alex@example.test', user_metadata: { full_name: 'Alex Rivera' }, app_metadata: { provider: 'email' } };
const session = { access_token: 'dummy', refresh_token: 'dummy', expires_at: Math.floor(Date.now() / 1000) + 3600, user };
const company = { id: companyId, name: 'Northline Motors', country: 'India', industry: 'Automotive', slug: 'northline' };

(async () => {
  const browser = await chromium.launch();
  try {
    for (const kind of ['new', 'member', 'existing', 'guest', 'owner']) {
      let profile = { id, full_name: '', email: user.email, role: kind === 'owner' ? 'CEO' : 'Inventory Manager', onboarding_pending: kind === 'new' || kind === 'member' ? true : null };
      let companies = kind === 'new' ? [] : [company];
      let calls = 0;
      const page = await browser.newPage({ viewport: { width: kind === 'member' ? 390 : 1366, height: 860 } });
      await page.addInitScript(({ kind, session }) => {
        if (kind !== 'guest') localStorage.setItem('sb-setup-test-auth-token', JSON.stringify(session));
      }, { kind, session });
      const pageErrors = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));
      await page.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        if (url.origin === base.origin) return route.continue();
        if (url.origin !== mock) return route.abort();
        const reply = (json, status = 200) => route.fulfill({ status, json, headers: { 'access-control-allow-origin': base.origin, 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS' } });
        if (route.request().method() === 'OPTIONS') return reply({});
        if (url.pathname === '/rest/v1/profiles') return reply([profile]);
        if (url.pathname === '/rest/v1/companies') return reply(companies);
        if (url.pathname === '/auth/v1/user') return reply(user);
        if (url.pathname === '/rest/v1/rpc/finish_workspace_setup_v2') {
          calls += 1;
          const body = route.request().postDataJSON();
          assert.equal(body.p_full_name, 'Alex Rivera');
          assert.equal(body.p_company_id, kind === 'member' ? companyId : null);
          assert.equal(body.p_company_name, kind === 'new' ? company.name : null);
          if (kind === 'new') assert.equal(body.p_setup.printName, 'Northline Trade');
          else assert.deepEqual(body.p_setup, {});
          if (kind === 'new' && calls === 1) return reply({ message: 'Temporary error. Please retry.' }, 500);
          companies = [{ ...company, settings: { setup: body.p_setup } }];
          profile = { ...profile, full_name: body.p_full_name, onboarding_pending: false, onboarding_company_id: companyId };
          return reply({ company, full_name: profile.full_name, setup: body.p_setup });
        }
        return reply([]);
      });
      await page.goto(new URL('/app', base).href, { waitUntil: 'domcontentloaded' });
      if (kind === 'guest') await page.getByRole('button', { name: 'Continue as Guest' }).click();
      if (kind === 'new' || kind === 'member') {
        await page.getByRole('heading', { name: 'Set up your profile' }).waitFor();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await page.getByLabel('Full name').fill('Alex Rivera');
        await page.getByRole('button', { name: 'Continue', exact: true }).click();
        if (kind === 'new') {
          await page.getByLabel('Legal company name').fill(company.name);
          await page.getByLabel('Print name').fill('Northline Trade');
          await page.getByLabel('Country or region').fill(company.country);
        } else {
          assert.equal(await page.getByLabel('Company workspace').inputValue(), companyId);
        }
        await page.getByRole('button', { name: 'Continue', exact: true }).click();
        if (kind === 'new') {
          await page.getByLabel('Reference currency').selectOption('USD');
          await page.getByLabel('Financial year begins').fill('2026-04-01');
          await page.getByLabel('Books commence').fill('2027-04-01');
          await page.getByRole('button', { name: 'Continue', exact: true }).click();
          await page.getByRole('alert').filter({ hasText: 'within the first financial year' }).waitFor();
          await page.getByLabel('Books commence').fill('2026-06-01');
          await page.getByRole('button', { name: 'Continue', exact: true }).click();
          await page.getByRole('combobox', { name: /Start page/ }).selectOption('Inventory');
        }
        await page.getByRole('button', { name: 'Continue', exact: true }).click();
        await page.getByRole('button', { name: 'Back', exact: true }).click();
        await page.getByRole('button', { name: 'Continue', exact: true }).click();
        await page.getByRole('button', { name: 'Open workspace' }).click();
        if (kind === 'new') {
          await page.getByRole('alert').filter({ hasText: 'Temporary error' }).waitFor();
          await page.getByRole('button', { name: 'Open workspace' }).click();
        }
        await page.getByRole('heading', { name: kind === 'new' ? 'Vehicle stock' : 'Operating overview', exact: true }).waitFor();
        await page.getByRole('button', { name: 'Account and appearance' }).click();
        await page.locator('.halo-identity').getByText('Alex Rivera').waitFor();
        await page.reload();
      }
      await page.getByRole('heading', { name: kind === 'new' ? 'Vehicle stock' : 'Operating overview', exact: true }).waitFor();
      assert.equal(await page.locator('.first-setup').count(), 0);
      assert.equal(calls, kind === 'new' ? 2 : kind === 'member' ? 1 : 0);
      if (kind === 'owner') {
        await page.getByRole('navigation', { name: 'Workspace modules' })
          .getByRole('button', { name: 'User Management', exact: true }).click();
        const role = page.getByRole('combobox', { name: 'Role for ' + user.email, exact: true });
        await role.waitFor();
        assert.equal(await role.inputValue(), 'CEO');
        for (const width of [1920, 1440, 1280, 1024, 820, 390]) {
          await page.setViewportSize({ width, height: 860 });
          const fits = await role.evaluate(el => {
            const ctx = document.createElement('canvas').getContext('2d');
            const css = getComputedStyle(el);
            ctx.font = css.font;
            const space = el.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight) - 16;
            return Array.from(el.options).every(option => ctx.measureText(option.textContent).width <= space + 1);
          });
          assert.ok(fits, 'Role selection at ' + width + 'px');
          if (width === 390) {
            await role.scrollIntoViewIfNeeded();
            const pos = await role.boundingBox();
            assert.ok(pos.x >= 0 && pos.x + pos.width <= width, 'Role is reachable inside the table');
          }
          const issues = await page.evaluate(() => {
            const defects = [];
            if (document.documentElement.scrollWidth > innerWidth + 1) defects.push('page width');
            for (const el of document.querySelectorAll('main td, .invite-form, main [data-action]')) {
              if (el.clientWidth && el.scrollWidth > el.clientWidth + 2) defects.push(el.tagName + ' overflow');
            }
            return defects;
          });
          if (process.env.HALO_PROOF && [1440, 390].includes(width)) {
            await page.screenshot({ path: require('node:path').join(process.env.HALO_PROOF, 'users-' + width + '.png') });
          }
          assert.deepEqual(issues, [], 'User Management at ' + width + 'px');
        }
      }
      assert.deepEqual(pageErrors, []);
      await page.close();
      console.log('Passed setup case:', kind);
    }
  } finally { await browser.close(); }
})().catch((err) => { console.error(err); process.exitCode = 1; });

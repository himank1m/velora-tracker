// Collect viewport geometry and contact sheets without connecting to a live tenant.
const { chromium } = require('@playwright/test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const base = process.env.HALO_TEST_URL || 'http://127.0.0.1:4182';
if (!['localhost', '127.0.0.1'].includes(new URL(base).hostname)) throw Error('Local server required');

(async () => {
  const browser = await chromium.launch();
  const out = await fs.mkdtemp(path.join(os.tmpdir(), 'velora-presentation-'));
  console.log(out);
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    await page.route('**/*', (r) => new URL(r.request().url()).origin === new URL(base).origin ? r.continue() : r.abort());
    const issues = [];
    page.on('pageerror', (e) => issues.push(e.message));
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      for (const route of ['/', '/demo', '/showcase', '/privacy', '/app']) {
        await page.goto(base + route);
        await page.locator('main h1').first().waitFor();
        if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) issues.push(route + ' overflows at ' + width);
        if (route === '/' || route === '/app') await page.screenshot({ path: path.join(out, (route === '/' ? 'product' : 'access') + '-' + width + '.jpg'), type: 'jpeg', quality: 65 });
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(base + '/app');
    await page.getByRole('button', { name: 'Continue as Guest' }).click();
    const nav = page.locator('nav[aria-label="Workspace modules"]');
    await nav.locator('button[title]').first().waitFor();
    const pages = await nav.locator('button[title]').evaluateAll((buttons) => buttons.map((b) => b.title));
    if (pages.length < 10) throw Error('Workspace navigation did not load');
    for (const width of [1920, 1440, 1280, 1024, 820, 390]) {
      // Exercise a light preset before returning to graphite for mobile.
      if (width === 1440 || width === 1024) {
        const theme = width === 1440 ? 'velora-light' : 'velora-dark';
        await page.getByRole('button', { name: 'Account and appearance' }).click();
        await page.getByLabel('Workspace theme').selectOption(theme);
        await page.waitForFunction(id => document.documentElement.dataset.themePreset === id, theme);
        await page.keyboard.press('Escape');
      }
      const thumbnails = [];
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      for (const name of pages) {
        if (width <= 900) await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
        await nav.getByRole('button', { name, exact: true }).click();
        await page.waitForFunction((title) => document.querySelector('.page-title h1')?.textContent === title && !document.querySelector('main > .page-skeleton'), name);
        const overflow = await page.evaluate(() => {
          for (const el of document.querySelectorAll('main [data-action]')) {
            if (!el.getClientRects().length) continue;
            if (!el.textContent.trim() && !el.getAttribute('aria-label') && !el.title) return 'unnamed action';
            const style = getComputedStyle(el);
            if (el.offsetHeight < parseFloat(style.getPropertyValue('--control-' + el.dataset.size))) return 'short action ' + el.textContent;
          }
          // Intentional horizontal scrolling belongs to the shell, never to a cell.
          for (const cell of document.querySelectorAll('main td, main th')) {
            if (!cell.clientWidth) continue;
            if (cell.scrollWidth > cell.clientWidth + 2)
              return 'cell spills into neighbour ' + cell.textContent.trim().slice(0, 42);
            if (cell.classList.contains('numeric') && getComputedStyle(cell).textAlign !== 'right')
              return 'unaligned numeric column';
          }
          for (const field of document.querySelectorAll('main .toolbar :is(input,select,textarea)')) {
            if (field.clientWidth && !field.labels?.length && !field.hasAttribute('aria-label') && !field.hasAttribute('aria-labelledby'))
              return 'unnamed toolbar field ' + (field.placeholder || field.tagName);
          }
          for (const card of document.querySelectorAll('main :is(.metric,.metric-card,.table-shell,.entry-form,.launch-panel,.bk-panel)')) {
            const style = getComputedStyle(card);
            if (style.backdropFilter !== 'none' || style.backgroundColor.startsWith('rgba(')) return 'transparent card ' + card.className;
          }
          if (document.documentElement.scrollWidth <= innerWidth + 1) return '';
          return [...document.querySelectorAll('main *')].filter((x) => x.getBoundingClientRect().right > innerWidth + 2 && !x.closest('.table-shell')).slice(0, 6).map(x => x.className || x.tagName).join(', ') || 'document';
        });
        if (overflow) issues.push(name + ' @' + width + ': ' + overflow);
        if (name === 'Command Center') {
          const ratios = await page.locator('.executive-hero h1, .executive-hero-score strong').evaluateAll(nodes => {
            const lum = rgb => rgb.match(/[\d.]+/g).slice(0,3).reduce((l,v,i) => {
              const n=Number(v)/255;
              return l + [.2126,.7152,.0722][i]*(n<=.04045?n/12.92:((n+.055)/1.055)**2.4);
            }, .05);
            return nodes.map(node => {
              let surface=node;
              while (surface.parentElement && getComputedStyle(surface).backgroundColor==='rgba(0, 0, 0, 0)') surface=surface.parentElement;
              const a=lum(getComputedStyle(node).color), b=lum(getComputedStyle(surface).backgroundColor);
              return Math.max(a,b)/Math.min(a,b);
            });
          });
          if (ratios.length!==2 || ratios.some(r => r<4.5)) issues.push('Dashboard contrast ' + width + ' ' + ratios);
        }
        if (width === 1440 || width === 390) {
          const data = await page.screenshot({ type: 'jpeg', quality: 48 });
          if (['Command Center', 'Inventory', 'Payroll', 'Settings'].includes(name)) await fs.writeFile(path.join(out, name + '-' + width + '.jpg'), data);
          thumbnails.push([name, data.toString('base64')]);
        }
      }
      console.log(width + 'px: ' + pages.length + ' modules inspected');
      if (!thumbnails.length) continue;
      const proof = await browser.newPage({ viewport: { width: 1200, height: 900 } });
      await proof.setContent('<style>body{margin:0;background:#222;color:white;font:14px system-ui;display:grid;grid-template-columns:repeat(4,1fr);gap:6px}figure{margin:0}img{width:100%;display:block}</style>' + thumbnails.map(([name, data]) => '<figure><figcaption>' + name + '</figcaption><img src="data:image/jpeg;base64,' + data + '"></figure>').join(''));
      await proof.screenshot({ path: path.join(out, width + '.jpg'), fullPage: true });
      await proof.close();
    }
    if (issues.length) throw Error(issues.join('\n'));
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });

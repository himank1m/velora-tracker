// Run against local Vite dev (the appearance service is imported from source).
const { chromium } = require('@playwright/test');
const assert = require('node:assert/strict');
const base = new URL(process.env.THEME_TEST_URL || 'http://127.0.0.1:5173');
assert.ok(['localhost','127.0.0.1'].includes(base.hostname));

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 850 }, reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
    await page.goto(new URL('/app', base).href);
    const button = name => page.getByRole('button', { name, exact: true });
    const field = name => page.getByLabel(name, { exact: true });
    await page.addStyleTag({content:'*,*::before,*::after{transition:none!important;animation:none!important}'});
    await button('Continue as Guest').click();
    const nav = page.getByRole('navigation', { name: 'Workspace modules' });
    const go = name => nav.getByRole('button', { name, exact: true }).click();
    await go('Settings');
    const { brands, workspace } = await page.evaluate(async () => {
      const { brandModes } = await import('/src/services/themeService.js');
      return { brands: brandModes, workspace: ['Region', 'Notification density', 'AI response style'] };
    });
    const select = name => page.getByRole('combobox', {name, exact:true});
    await select('Region').waitFor();
    const choices = await Promise.all(workspace.map(name => select(name).locator('option').allTextContents()));
    let preferences = 0;
    for (const region of choices[0]) for (const density of choices[1]) for (const style of choices[2]) {
      const values = [region, density, style];
      for (const [i, name] of workspace.entries()) {
        await select(name).selectOption({label:values[i]});
        assert.equal(await select(name).inputValue(), values[i]);
      }
      preferences++;
    }
    assert.equal(preferences,45);
    console.log('Workspace preference combinations', preferences);
    let count = 0;
    for (const [index, brand] of brands.entries()) {
      await button('Appearance').click();
      await field('Workspace display name').fill('Velora' + 'International'.repeat(9));
      await field('Hosted logo URL').fill(base.origin + '/app-icon.svg');
      await select('Logo mode').selectOption(brand);
      const mark = page.locator('.sidebar .brand-mark');
      assert.equal(await mark.getAttribute('data-brand'), brand);
      if (brand === 'Text only') assert.equal(await mark.locator('span').count(), 0);
      if (brand === 'Company initials') assert.equal(await mark.locator('span').innerText(), 'VE');
      if (['Custom logo','Branded workspace'].includes(brand)) await mark.locator('img').waitFor();
      await go('Command Center');
      await page.locator('.executive-kpis .metric').first().waitFor();
      for (const width of [1366,390]) {
        await page.setViewportSize({width,height:850});
        const result = await page.evaluate(async ({brand,index,width}) => {
          const { applyAppearanceTheme, themePresets, densityOptions, dashboardStyles } = await import('/src/services/themeService.js');
          const root = document.documentElement;
          const metric = document.querySelector('.executive-kpis .metric');
          const row = document.querySelector('.sidebar nav button[title]');
          const colors = ['#000000','#ffffff','#74d5bd','#ff00ff','#808080','#00ff00','#ffff00','#ff0000'];
          const failures = new Set();
          let count = 0;
          const rgb = hex => 'rgb(' + hex.slice(1).match(/../g).map(s=>parseInt(s,16)).join(', ') + ')';
          for (const [i, preset] of themePresets.entries()) {
            await new Promise(resolve => requestAnimationFrame(resolve));
            for (const density of densityOptions) for (const dashboardStyle of dashboardStyles)
              for (const outlineMode of ['Automatic','Accent','Custom']) for (const outlineWidth of [1,2,3]) {
                if (count % 18 === 0) await new Promise(resolve => setTimeout(resolve,0));
                const accentColor = colors[(index + i + Math.floor(count/9)) % colors.length];
                const outlineColor = colors[(count + 3) % colors.length];
                applyAppearanceTheme({themeId:preset.id,density,dashboardStyle,brandMode:brand,outlineMode,outlineWidth,accentColor,outlineColor});
                const css = getComputedStyle(metric);
                const expected = outlineMode === 'Custom' ? outlineColor : outlineMode === 'Accent' ? accentColor : null;
                if (expected && css.borderTopColor !== rgb(expected)) failures.add('outline colour ' + outlineMode);
                if (css.borderTopWidth !== outlineWidth+'px') failures.add('outline width');
                if (getComputedStyle(root).getPropertyValue('--accent').trim() !== accentColor) failures.add('accent');
                if (width > 900 && row.offsetHeight !== ({Compact:32, Comfortable:40, Executive:48})[density]) failures.add('row '+density+' '+row.offsetHeight);
                if (root.scrollWidth > innerWidth + 1) failures.add('page overflow ' + width);
                if (metric.scrollWidth > metric.clientWidth + 1) failures.add('metric overflow '+dashboardStyle);
                const icon = getComputedStyle(metric.querySelector('.metric-icon'));
                if ((icon.display === 'none') !== (dashboardStyle === 'Minimal')) failures.add('minimal icon');
                if ((icon.gridColumnStart === '1') !== (dashboardStyle === 'Classic')) failures.add('classic alignment');
                if (css.boxShadow.includes('inset') !== (dashboardStyle === 'Executive')) failures.add('executive highlight');
                count++;
              }
          }
          return {count, failures:[...failures]};
        }, {brand,index,width});
        count += result.count;
        console.log(brand, width, result.count, result.failures);
        errors.push(...result.failures);
      }
      await page.setViewportSize({width:1366,height:850});
      await go('Settings');
    }
    await button('Appearance').click();
    await button('Reset to default').click();
    assert.equal(await field('Hosted logo URL').inputValue(), '');
    assert.equal(await field('Workspace display name').inputValue(), '');
    await page.reload();
    await page.locator('.executive-kpis').waitFor();
    assert.equal(await page.locator('.sidebar .brand-mark').getAttribute('data-brand'), 'Velora mark');
    console.log('Rendered',count,'appearance cases');
    assert.equal(count,8640);
    assert.deepEqual([...new Set(errors)], []);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });

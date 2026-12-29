// Guest-only rendered UI contracts. All non-local requests are blocked.
const {chromium}=require('@playwright/test');
const assert=require('node:assert/strict');
const path=require('node:path');
const base=new URL(process.env.HALO_TEST_URL || 'http://127.0.0.1:4184');
assert.ok(['localhost','127.0.0.1'].includes(base.hostname));
(async()=>{
  const browser=await chromium.launch();
  try {
    const page=await browser.newPage({viewport:{width:1366,height:860},reducedMotion:'reduce',serviceWorkers:'block'});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(25000);
    await page.route('**/*',r=>new URL(r.request().url()).origin===base.origin?r.continue():r.abort());
    const click=name=>page.getByRole('button',{name,exact:true}).first().click();
    const nav=page.getByRole('navigation',{name:'Workspace modules'});
    const go=async name=>{
      if(page.viewportSize().width<=900)await click('Open navigation');
      await nav.getByRole('button',{name,exact:true}).click();
      await page.waitForFunction(text=>document.querySelector('.page-title h1')?.textContent===text&&!document.querySelector('main > .page-skeleton'),name);
    };
    async function check(name){
      await page.evaluate(()=>document.fonts.ready);
      const defects=await page.evaluate(()=>{
        const issues=[];
        if(document.documentElement.scrollWidth>innerWidth+1)issues.push('Page width');
        for(const el of document.querySelectorAll('main td, .command-list button, .notice-drawer, .entry-form, .halo-pop-panel, main [data-action]')){
          if(!el.clientWidth)continue;
          if(el.scrollWidth>el.clientWidth+2)issues.push('Overflow '+el.className+' '+el.textContent.trim().slice(0,25));
          if(el.matches('button')&&el.scrollHeight>el.clientHeight+2)issues.push('Height '+el.textContent.slice(0,25));
          if(el.matches('dialog,.halo-pop-panel')&&(el.getBoundingClientRect().right>innerWidth+1||el.getBoundingClientRect().left<0))issues.push('Overlay left viewport');
        }
        return issues;
      });
      if(process.env.HALO_PROOF)await page.screenshot({path:path.join(process.env.HALO_PROOF,name+'.png')});
      assert.deepEqual(defects,[],name);
    }
    await page.goto(new URL('/app',base).href);
    await click('Continue as Guest');
    await go('Inventory');
    await check('table');
    await page.locator('.record-entry > summary').first().click();
    await check('vehicle-form');
    const escape=()=>page.keyboard.press('Escape');
    await click('Open Spotlight');
    await page.locator('.command-list button').first().waitFor();
    await check('spotlight');
    await escape();
    await click('Account and appearance');
    await page.getByLabel('Workspace theme').selectOption('velora-light');
    await check('account');
    await escape();
    await go('Reports');
    await page.getByText('Business reports',{exact:true}).waitFor();
    await page.locator('.sy-stats').first().waitFor();
    await check('reports');
    await page.setViewportSize({width:1440,height:900});
    await go('Payroll');
    await page.locator('.activity-list :is(.activity-item,.empty-state)').first().waitFor();
    for(const width of [1440,1280,1024,820,390,1920]){
      await page.setViewportSize({width,height:width===390?844:900});
      await check('payroll-summary-'+width);
    }
    await page.setViewportSize({width:1366,height:860});
    await go('Settings');
    await click('Appearance');
    await check('theme-settings');
    const sectionTabs=page.locator('.settings-sections button');
    await sectionTabs.first().hover();
    const [hovered,selected]=await sectionTabs.evaluateAll(buttons=>buttons.map(button=>getComputedStyle(button).borderTopColor));
    assert.notEqual(hovered,selected,'Selected tab must remain distinct from hover');
    await page.setViewportSize({width:390,height:844});
    await click('Open navigation');
    await page.waitForFunction(()=>document.activeElement.matches('.mobile-close'));
    await escape();
    await page.waitForFunction(()=>document.activeElement.matches('.mobile-menu'));
    await page.locator('.halo-tools .notice-bell').click();
    await page.locator('.notice-drawer[open]').waitFor();
    await check('inbox-mobile');
    const clipped=await page.locator('.notice-drawer select').evaluateAll(fields=>{
      const ctx=document.createElement('canvas').getContext('2d');
      return fields.filter(field=>{
        const css=getComputedStyle(field);
        ctx.font=css.font;
        const room=field.clientWidth-parseFloat(css.paddingLeft)-parseFloat(css.paddingRight)-18;
        return ctx.measureText(field.selectedOptions[0].textContent).width>room;
      }).map(f=>f.getAttribute('aria-label'));
    });
    assert.deepEqual(clipped,[], 'Drawer filter text must fit at 390px');
    await escape();
    for(const name of ['Procurement','Digital Twin','Finance','ATLAS','Employees','Orders']){
      await go(name);
      await check(name+'-mobile');
    }
    // Only visit navigation controls, never record actions or submission buttons.
    const views={
      Employees:'.tabs', Payroll:'.tabs', 'AI COO':'.coo-tabs', AIOS:'.aios-tabs',
      Finance:'.finance-views', Portals:'.portal-tabs', Settings:'.settings-sections', ATLAS:'.atlas-tabs'
    };
    let visited=0;
    for(const [name,selector] of Object.entries(views)){
      await go(name);
      const tabs=page.locator('main '+selector+' > button');
      await tabs.first().waitFor();
      const titles=await tabs.allTextContents();
      for(const [i,title] of titles.entries()){
        const tab=tabs.nth(i);
        if(!await tab.isEnabled())continue;
        await tab.click();
        await page.waitForFunction(()=>!document.querySelector('main .page-skeleton'));
        await check((name+'-'+title).replace(/[^\w-]+/g,'-'));
        visited++;
      }
    }
    console.log('Mobile subviews checked',visited);
    assert.deepEqual(errors,[]);
    console.log('Unified UI passed · forms, table cells, Spotlight, account, reports, appearance, keyboard return, drawer and mobile layouts');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

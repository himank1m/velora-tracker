// Local build only. Intercept every non-local request and use in-memory HR data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require('@playwright/test');
const { loadEnv } = require('vite');
const base = new URL(process.env.HALO_TEST_URL || 'http://127.0.0.1:4184');
assert.ok(['localhost','127.0.0.1'].includes(base.hostname));
const app = new URL('/app',base).href;
const button = (area,name) => area.getByRole('button',{name,exact:true}).first();
const open = async page => {
  await button(page.getByRole('navigation',{name:'Workspace modules'}),'Employees').click();
  const panel = page.locator('details.employee-import');
  await panel.getByText('Import employees',{exact:true}).click();
  return panel;
};
const upload = (panel,text) => panel.getByLabel('Upload employee CSV').setInputFiles({
  name:'staff.csv',mimeType:'text/csv',buffer:Buffer.from(text),
});
const csv = 'employee_id,full_name,department,role,email,reporting_manager_id\n,Alex Example,Logistics,Planner,alex@example.test,HEAD-21\nHEAD-21,Morgan Example,Supply,Team Lead,morgan@example.test,';
const guestRows = page=>page.evaluate(()=>JSON.parse(localStorage.getItem('velora-guest-records')).employees);
const company='10000000-0000-4000-8000-000000000002';
const user={id:'10000000-0000-4000-8000-000000000001',email:'manager@example.test',app_metadata:{},user_metadata:{}};

(async()=>{
  const browser=await chromium.launch();
  const errors=[];
  const newPage=async()=>{
    const page=await browser.newPage({serviceWorkers:'block',viewport:{width:1366,height:860}});
    page.setDefaultTimeout(20000);
    page.on('pageerror',err=>errors.push(err.message));
    return page;
  };
  try {
    const page=await newPage();
    await page.route('**/*',route=>new URL(route.request().url()).origin===base.origin ? route.continue() : route.abort());
    await page.goto(app);
    await button(page,'Continue as Guest').click();
    const panel=await open(page);
    const [template] = await Promise.all([page.waitForEvent('download'),button(panel,'Download template').click()]);
    assert.equal(template.suggestedFilename(),'employees-template.csv');
    const {employeeHeaders}=await import('../src/services/employeeImport.mjs');
    assert.equal(fs.readFileSync(await template.path(),'utf8'),employeeHeaders.join(','));
    const before=await guestRows(page);
    await upload(panel,'full_name,role\nAri,Manager\nBen,');
    await panel.getByText(/Row 3 .*Enter a role/).waitFor();
    assert.deepEqual(await guestRows(page),before);
    await button(panel,'Cancel').click();
    await upload(panel,csv);
    await button(panel,'Import 2 employees').waitFor();
    assert.deepEqual(await guestRows(page),before);
    await page.setViewportSize({width:375,height:750});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    assert.ok(await panel.locator('.table-card').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    assert.ok(await panel.locator('td').evaluateAll(cells=>cells.every(cell=>cell.scrollHeight<=cell.clientHeight+1)));
    if(process.env.IMPORT_SHOT) await panel.screenshot({path:process.env.IMPORT_SHOT});
    await button(panel,'Cancel').click();
    assert.deepEqual(await guestRows(page),before);
    await page.setViewportSize({width:1366,height:860});
    await upload(panel,csv);
    await button(panel,'Import 2 employees').click();
    await panel.getByText(/Imported 2 employees/).waitFor();
    const saved=await guestRows(page);
    assert.equal(saved.length,before.length+2);
    assert.equal(saved[0].reportingManagerId,saved[1].id);
    assert.equal(saved[0].employeeCode,'EMP-0022');
    await upload(panel,csv);
    await panel.getByText(/already exists/).first().waitFor();
    assert.deepEqual(await guestRows(page),saved);
    await page.reload();
    await open(page);
    await page.locator('tbody tr').filter({hasText:'Alex Example'}).getByText('Morgan Example',{exact:true}).waitFor();
    await page.close();
    console.log('Guest import passed: template, invalid file, mobile, cancellation, full batch, duplicate prevention, reload and manager link.');

    const api = new URL(loadEnv('production',process.cwd()).VITE_SUPABASE_URL);
    const signed = await newPage();
    await signed.addInitScript(({key,user})=>localStorage.setItem(key,JSON.stringify({
      access_token:'test',refresh_token:'test',expires_at:Math.floor(Date.now()/1000)+600,user
    })),{key:'sb-'+api.hostname.split('.')[0]+'-auth-token',user});
    const posts = [];
    let role='Company Manager';
    const directory = [
      {id:'10000000-0000-4000-8000-000000000003',employee_id:'OLD-1',full_name:'Existing One',email:'one@example.test',company_id:company},
      {id:'10000000-0000-4000-8000-000000000004',employee_id:'OLD-2',full_name:'Existing Two',email:'two@example.test',company_id:company},
    ];
    await signed.route('**/*', async route=>{
      const request=route.request(), url=new URL(request.url());
      if(url.origin===base.origin) return route.continue();
      if(url.origin!==api.origin) return route.abort();
      const reply=json=>route.fulfill({json});
      const table=url.pathname.split('/').pop();
      if(table==='profiles') return reply([{...user,role,onboarding_pending:false}]);
      if(table==='companies') return reply([{id:company,name:'Test company',is_primary:true}]);
      if(table==='synchrony_inbox') return reply({items:[],recommendations:true});
      if(table==='employees') {
        if(request.method()==='POST') {
          posts.push(request.postDataJSON());
          return route.fulfill({status:201,body:''});
        }
        if(url.searchParams.get('company_id')!=='eq.'+company) return reply([]);
        const offset=Number(url.searchParams.get('offset') || 0);
        return route.fulfill({status:206,headers:{'Content-Range':offset+'-'+offset+'/'+directory.length,'Access-Control-Expose-Headers':'Content-Range'},json:directory.slice(offset,offset+1)});
      }
      return reply([]);
    });
    await signed.goto(app);
    const form=await open(signed);
    const input=csv.trim()+'OLD-2';
    await upload(form,input);
    await button(form,'Import 2 employees').waitFor();
    directory[1].employee_id='CHANGED';
    await button(form,'Import 2 employees').click();
    await form.getByText(/employee list changed/).waitFor();
    assert.equal(posts.length,0);
    directory[1].employee_id='OLD-2';
    await upload(form,input);
    await button(form,'Import 2 employees').click();
    await form.getByText(/Imported 2 employees into Test company/).waitFor();
    assert.equal(posts.length,1);
    const [staff,lead]=posts[0];
    assert.equal(staff.reporting_manager_id,lead.id);
    assert.equal(lead.reporting_manager_id,directory[1].id);
    assert.equal(staff.employee_id,'EMP-0022');
    assert.ok(posts[0].every(e=>e.company_id===company && e.created_by===user.id && e.status==='Active'));
    role='Inventory Manager';
    await signed.reload();
    const nav=signed.getByRole('navigation',{name:'Workspace modules'});
    await button(nav,'Inventory').waitFor();
    assert.equal(await button(nav,'Employees').count(),0);
    assert.deepEqual(errors,[]);
    console.log('Mock signed-in import passed: paged directory, stale preview, single company-scoped insert, manager IDs, role visibility.');
  } finally {await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1;});

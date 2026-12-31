// Isolated PostgreSQL only. Numeric codes, sources, FX and rates here are test fixtures.
// They deliberately do not assert any tariff or law and are never installed as seed data.
const {company,owner}=require('./finance-db.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict');
const supplier='00000000-0000-4000-8000-000000000010';
const clerk='00000000-0000-4000-8000-000000000004';
const inventory='00000000-0000-4000-8000-000000000007',logistics='00000000-0000-4000-8000-000000000008';
async function setup(){
 const env=await require('./transactions-db.cjs').fixture(),{db,as}=env;
 const migration=name=>fs.readFileSync('supabase/migrations/'+fs.readdirSync('supabase/migrations').find(x=>x.endsWith('_'+name+'.sql')),'utf8');
 await db.exec('reset role;'+migration('finance_treasury'));
 await db.exec('alter table vehicles add column supplier_id uuid');
 const schema=fs.readFileSync('supabase/phase2-procurement-id-repair.sql','utf8').match(/create table if not exists public\.procurement_requests \([\s\S]*?\);/)[0];
 await db.exec('drop table procurement_requests;'+schema+
  'alter table procurement_requests add column id uuid default gen_random_uuid(),add column company_id uuid;'+
  'alter table orders add column order_date date,add column vehicle text;'+
  'alter table vehicles add primary key(id),add column created_by uuid,add column brand text,add column model text,add column category text,add column selling_price numeric,add column department text,add column location_name text,add column arrival_date date,add column acquisition_date date,add column delivery_date date,add column variant text,add column color text,add column model_year integer,add column engine_number text;'+
  'grant select,insert,update on orders,procurement_orders,procurement_requests,vehicles to authenticated;grant select on profiles,company_memberships to authenticated; grant usage on schema auth to authenticated;create policy self_read on profiles for select to authenticated using(id=auth.uid());');
 for(const name of ['procurement_vehicle_receipts','procurement_vehicle_details','taxonomy','taxonomy_department_roles'])await db.exec(migration(name));
 await db.exec(`insert into profiles(id,role) values('${inventory}','Inventory Manager'),('${logistics}','Logistics Manager');
   insert into company_memberships(company_id,user_id,status) values('${company}','${inventory}','Active'),('${company}','${logistics}','Active');`);
 await as(owner);
 const call=(q,c=company)=>db.query('select public.taxonomy($1,$2) result',[c,JSON.stringify(q)]).then(r=>r.rows[0].result);
 const api=(op,args={})=>call({op,...args});
 const approve=async(record,branch='MAIN')=>{
  const {id}=await api('submit',{record,branch});
  await api('verify',{record:{id},branch});
  const impact=record.kind==='config'?await api('impact',{id,branch,market:record.market}):null;
  return api('approve',{record:{id,confirm:'ACTIVATE',preview:impact},branch});
 };
 return {...env,call,api,approve};
}
module.exports={setup};
if(require.main===module)(async()=>{
 const {db,api,as,tx,call,approve}=await setup();
 try{
 const from='2026-04-01',evidence={authority:'TEST ONLY',source:'https://example.invalid/test',from};
 const cfg={kind:'config',market:'IN',jurisdiction:'A',status:'Registered',regime:'Test',precision:'2',rounding:'Nearest',registration:'TEST ONLY',base:'INR',display:'INR',currency:'INR',framework:'HSN',from};
 await approve(cfg);
 console.log('Configuration passed');
 await assert.rejects(call({op:'dashboard',market:'IN'},supplier),/denied/);
 await as(clerk);
 await assert.rejects(api('submit',{record:cfg}),/denied/);
 await assert.rejects(api('dashboard',{branch:'NORTH',market:'IN'}),/denied/);
 assert.equal((await api('list',{kind:'config'}))[0].body.registration,undefined);
 await assert.rejects(api('approve',{record:{id:(await api('list',{kind:'config'}))[0].id}}),/denied/);
 await assert.rejects(db.query('select * from taxon.entry'),/permission/);
 for(const role of ['Inventory Manager','Logistics Manager']){
   await assert.rejects(db.query('insert into profiles(id,role) values(gen_random_uuid(),$1)',[role]),/row-level security/);
 }
 await as(logistics);
 assert.equal((await api('dashboard',{market:'IN'})).role,'Logistics Manager');
 await assert.rejects(api('submit',{record:{kind:'code'}}),/denied/);
 await as(inventory);
 await assert.rejects(api('submit',{record:{kind:'rule'}}),/denied/);
 await assert.rejects(api('dashboard',{branch:'WEST',market:'IN'}),/denied/);
 await as(owner);
 const products=['CAR','KIT','PART','LABOUR'];
 const markets=['IN','BR','AE','GB','US'];
 const goods=['HSN','NCM','HS','UK commodity','HTSUS'];
 const services=['SAC','NBS','UAE service','UK service','US taxability'];
 const sample=(kind,market,extra)=>({...evidence,kind,market,...extra});
 const item=i=>sample('item','*',{type:i===3?'Service':'Goods',category:'Test category',description:products[i]+' fixture',sku:products[i],markets});
 const code=(i,service)=>sample('code',markets[i],{description:service?'Fixture labour':'Fixture vehicle kit',type:service?'Service':'Goods',level:1,
    framework:service?services[i]:goods[i],code:service?'990000':'000000'});
 const rule=(market,names,extra={})=>sample('rule',market,{key:'NORMAL',treatment:'Test',jurisdiction:'A',regime:'Test',side:'Sale',mode:'Taxable',
   buyer:'Unregistered',seller:'Registered',flow:'Domestic',sourcing:'Destination',components:names.map(name=>({name,rate:'5',basis:'Net'})),...extra});
 const spec={date:'2026-04-03',side:'Sale',party:'C',currency:'INR',jurisdiction:'A',location:'A',place:'A',flow:'Domestic',pricing:'Exclusive',
   sourcing:'Destination',counterparty:'Unregistered',lines:products.map(sku=>({sku,qty:'1',price:'100'}))};
 const preview=(patch={},branch='MAIN')=>api('preview',{spec:{...spec,...patch},branch});
 await assert.rejects(preview(),/classification/);
 await assert.rejects(api('submit',{record:rule('IN',['VAT'])}),/unsupported tax component/);
 await assert.rejects(api('submit',{record:rule('IN',['SGST'])}),/GST component/);
 await assert.rejects(api('submit',{record:{...code(0,false),type:'Service'}}),/framework/);
 const bad=await api('batch',{action:'submit',rows:[item(0),item(0)]});
 assert.equal(bad.errors,1);
 if(process.env.TAXONOMY_DBT){
   const {importRows}=await import('../src/services/taxonomy.mjs');
   const rows=importRows('code','GB',fs.readFileSync(process.env.TAXONOMY_DBT,'utf8'),'870310');
   const checked=await api('batch',{action:'submit',rows});
   assert.equal(checked.errors,0,JSON.stringify(checked.rows));
   console.log('UK DBT rows validated in PostgreSQL without import',rows.length);
 }
 assert.equal((await api('list',{kind:'item'})).length,0);
 const batch=await api('batch',{action:'submit',rows:products.map((_,i)=>item(i))});
 assert.equal(batch.errors,0);
 assert.equal((await api('list',{kind:'item'})).length,0);
 await assert.rejects(api('batch',{action:'submit',rows:[item(0)],commit:'yes',preview:batch.preview}),/Validate/);
 const imported=await api('batch',{action:'submit',rows:products.map((_,i)=>item(i)),commit:'yes',preview:batch.preview});
 for(const action of ['verify','approve']){
   const validation=await api('batch',{action,rows:imported.rows});
   const res=await api('batch',{action,rows:imported.rows,commit:'yes',preview:validation.preview});assert.equal(res.errors,0);
 }
 const all=[['CGST','SGST'],['ICMS','IBS','CBS'],['VAT'],['VAT'],['State','Local','District']];
 let inRule;
 for(let i=0;i<5;i++){
   const market=markets[i], branch=i===0?'MAIN':market;
   if(i)await approve({...cfg,framework:goods[i],market},branch);
   for(const service of [false,true])await approve(code(i,service));
   for(const sku of products){
     const {framework,code:classification}=code(i,sku==='LABOUR');
     await approve(sample('profile',market,{sku,framework,code:classification,treatment:'Test'}),branch);
   }
   await assert.rejects(preview({},branch),/No verified rule/);
   const approved=await approve(rule(market,all[i]),branch);
   const q=await preview({},branch);
   assert.equal(q.tax,all[i].length*20);
   assert.equal(q.lines[3].framework,services[i]);
   assert.equal((await api('dashboard',{branch,market})).classified,4);
   if(!i)inRule=approved;
   if(i===1){
     await approve({...rule(market,['CBS']),previous:approved.id,from:'2026-05-01'},branch);
     assert.equal((await preview({date:'2026-05-02'},branch)).tax,20);
     assert.equal((await preview({},branch)).tax,60);
   }
   if(i===2){
     await approve(rule(market,[],{key:'EXPORT',flow:'Export',mode:'Zero-rated'}),branch);
     assert.equal((await preview({flow:'Export'},branch)).tax,0);
     await approve(rule(market,['VAT'],{key:'REV',special:'Review',mode:'Reverse charge'}),branch);
     const self=await preview({special:'Review'},branch);
     assert.deepEqual([self.reverse,self.tax,self.total,self.registration],[20,0,400,'TEST ONLY']);
   }
   if(i===4){
     await approve(rule(market,[],{key:'EXEMPT',buyer:'Exempt',mode:'Exempt'}),branch);
     assert.equal((await preview({counterparty:'Exempt',evidence:'test'},branch)).tax,0);
     await approve(rule(market,['Use'],{key:'B',jurisdiction:'B'}),branch);
     assert.equal((await preview({location:'B',jurisdiction:'B'},branch)).tax,20);
     await assert.rejects(preview({location:'C'},branch),/sourcing/);
   }
   console.log(market,'classification and rules passed');
 }
 assert.equal((await api('suggest',{market:'IN',type:'Goods',description:'vehicle'}))[0].state,'Approved');
 assert.ok((await api('history')).length>0);
 assert.equal((await api('exceptions',{market:'IN'})).products.length,0);
 await approve(rule('IN',['IGST'],{key:'INTER',jurisdiction:'B'}));
 assert.equal((await preview({location:'B',jurisdiction:'B',place:'B'})).tax,20);
 await assert.rejects(preview({location:'B',jurisdiction:'B'}),/GST/);
 await approve(sample('fx','IN',{currency:'USD',base:'INR',rate:'2'}));
 const fx=await preview({currency:'USD',discount:'20'});
 assert.equal(fx.total,418);assert.equal(fx.baseTotal,836);
 assert.equal((await preview({pricing:'Inclusive'})).total,400);
 await assert.rejects(preview({currency:'GBP'}),/exchange/);
 const verified=await preview();
 await assert.rejects(preview({discount:'400'}),/exhausts/);
 await assert.rejects(preview({counterparty:'Registered'}),/evidence/);
 await assert.rejects(preview({party:'UNKNOWN'}),/existing party/);
 const request={branch:'MAIN',spec,review:verified.review};
 const saveOrder=(data,id='TEST')=>db.query("insert into orders(company_id,id,customer_name,order_date,status,tax_data) values($1,$2,'Buyer','2026-04-03','Delivered',$3) returning *",[company,id,JSON.stringify(data)]);
 await assert.rejects(saveOrder({...request,review:'fake'}),/Review again/);
 const saved=(await saveOrder({...request,tax:900})).rows[0];
 assert.equal(Number(saved.selling_price),440);
 await assert.rejects(db.query("update orders set tax_data=null where id='TEST'"),/locked/);
 const doc=await api('document',saved.tax_data);assert.equal(doc.lines.length,4);
 await as('00000000-0000-4000-8000-000000000005');
 assert.equal((await api('document',saved.tax_data)).registration,undefined);
 assert.equal((await preview()).registration,undefined);
 await assert.rejects(preview({side:'Purchase'}),/denied/);
 await assert.rejects(api('submit',{record:rule('IN',['IGST'])}),/denied/);
 await as(owner);
 const form={kind:'Sale',branch:'MAIN',source:'TEST',party:'C',basis:'Credit',memo:'test',dated:'2026-04-03',reference:'T1',items:products.map(name=>({name,unit:'Unit',qty:'1',price:'1',rate:'100'}))};
 const calc=await tx('preview',{form});assert.equal(calc.taxonomy.total,440);assert.equal(+calc.tax,40);
 assert.equal(calc.items[3].classification.framework,'SAC');
 const draft=await tx('save',{form});await tx('post',{id:draft.voucher,version:draft.version});
 await approve({...rule('IN',['CGST','SGST']),previous:inRule.id,from:'2026-05-01',components:[{name:'CGST',rate:'7'},{name:'SGST',rate:'7',basis:'Compound'}]});
 assert.equal((await preview({date:'2026-06-02'})).tax,57.96);
 const goodsCode=(await api('list',{kind:'code',market:'IN',type:'Goods'}))[0];
 await approve({...goodsCode.body,description:'Changed fixture',from:'2026-06-15',previous:goodsCode.id});
 await assert.rejects(preview({date:'2026-06-20'}),/classification/);
 assert.deepEqual((await tx('detail',{id:draft.voucher})).calc.taxonomy,doc);
 await approve(rule('IN',['CGST','SGST'],{side:'Purchase',key:'BUY',buyer:'Registered'}));
 const buy={...spec,side:'Purchase',counterparty:'Registered',evidence:'TEST',party:supplier,lines:[{...spec.lines[0],qty:'2',supplierCode:'TEST-SUPPLIER'}]};
 await assert.rejects(preview(buy),/conflict/);
 const profile=await api('profile',{market:'IN',sku:'CAR',date:spec.date});
 await api('issue',{ref:[supplier,profile.id,'TEST-SUPPLIER'].join('/'),reason:'Check supplier'});
 const issues=await api('exceptions',{market:'IN'});
 await api('resolve',{id:issues.issues[0].id,reason:'Keep reviewed internal classification'});
 await as(inventory);
 const quote=await preview(buy);
 assert.equal(quote.registration,undefined);
 const receipt=(await db.query('select public.receive_procurement($1,$2,null) as data',[company,JSON.stringify({procurement_id:'PRC-TEST',vehicle_brand:'Test',
  vehicle_model:'Car',quantity:2,unit_buy_price:100,currency:'INR',order_date:spec.date,status:'Arrived',item_type:'Vehicle',supplier_id:supplier,tax_data:{branch:'MAIN',spec:buy,review:quote.review}})])).rows[0].data;
 assert.deepEqual(receipt.vehicles[0].tax_receipt,receipt.request.tax_data);
 const masked=await api('document',receipt.request.tax_data);
 assert.equal(masked.registration,undefined);
 assert.equal(masked.context.evidence,undefined);
 await assert.rejects(api('document',saved.tax_data),/denied/);
 await as(owner);
 const purchaseForm={...form,kind:'Purchase',source:'PRC-TEST',party:supplier,items:[form.items[0]]};
 const purchase=await tx('preview',{form:purchaseForm});
 assert.equal(purchase.taxonomy.tax,20);
 assert.equal(+purchase.total,220);
 assert.deepEqual(purchase.items.map(x=>x.stock),receipt.request.inventory_ids);
 assert.ok(purchase.items.every(x=>+x.delta===0));
 const po=async qty=>db.query("insert into procurement_orders(company_id,id,procurement_number,supplier_id,procurement_id,status,quantity,unit_buy_price,currency,order_date) values($1,gen_random_uuid(),'PO2',$2,'PRC-TEST','Arrived',$3,100,'INR',current_date) returning id,tax_data",[company,supplier,qty]);
 await assert.rejects(po(1),/differs/);
 const linked=(await po(2)).rows[0];
 assert.deepEqual(linked.tax_data,receipt.request.tax_data);
 assert.deepEqual((await tx('orders',{party:supplier})).find(x=>x.id===linked.id).tax_data,linked.tax_data);
 assert.deepEqual((await tx('preview',{form:{...purchaseForm,source:'PO/'+linked.id}})).taxonomy,purchase.taxonomy);
 const bill=await tx('save',{form:purchaseForm});
 await tx('post',{id:bill.voucher,version:bill.version});
 const old=(await api('list',{kind:'config'}))[0];
 await approve({...cfg,market:'GB',framework:'UK commodity',base:'GBP',display:'GBP',currency:'GBP',previous:old.id,from:'2026-07-01'});
 assert.deepEqual(await api('document',saved.tax_data),doc);
 assert.equal((await api('dashboard',{market:'GB'})).active,'GB');
 for(const service of [false,true]){
   for(const sku of service?['LABOUR']:['CAR','KIT','PART']){
     const row=code(3,service);
     await approve(sample('profile','GB',{sku,framework:row.framework,code:row.code,treatment:'Test',from:'2026-07-01'}));
   }
 }
 await approve(rule('GB',['VAT'],{from:'2026-07-01'}));
 const sterling={...spec,date:'2026-07-02',currency:'GBP'};
 assert.equal((await preview(sterling)).ledgerTotal,null);
 const direct=await approve(sample('fx','GB',{currency:'GBP',base:'INR',rate:'2'}));
 const gb=await preview(sterling);
 assert.equal(gb.baseTotal,420);assert.equal(gb.ledgerTotal,840);
 const foreign=(await db.query("insert into orders(company_id,id,customer_name,order_date,status,tax_data) values($1,'FOREIGN','Buyer','2026-07-02','Delivered',$2) returning *",
   [company,JSON.stringify({branch:'MAIN',spec:sterling,review:gb.review})])).rows[0];
 assert.equal(+foreign.selling_price,840);
 await approve(sample('fx','GB',{currency:'GBP',base:'INR',rate:'3',previous:direct.id,from:'2026-07-03'}));
 const converted=await tx('preview',{form:{...form,source:'FOREIGN',dated:'2026-07-05'}});
 assert.equal(+converted.total,840);assert.equal(converted.taxonomy.ledgerRate,2);
 assert.equal((await preview({...sterling,date:'2026-07-05'})).ledgerTotal,1260);
 const region=(await api('list',{kind:'config'}))[0];
 const required=await api('submit',{record:{...region.body,from:'2026-08-01',policy:'Required',previous:region.id}});
 await api('verify',{record:{id:required.id}});
 await assert.rejects(api('approve',{record:{id:required.id,confirm:'ACTIVATE',preview:{}}}),/Preview/);
 const impact=await api('impact',{market:'GB',id:required.id});
 assert.equal(impact.missing,0);
 await api('approve',{record:{id:required.id,confirm:'ACTIVATE',preview:impact}});
 await assert.rejects(db.query("insert into orders(company_id,id) values($1,'UNCLASSIFIED')",[company]),/requires classified lines/);
 await db.query("update orders set status='Delivered' where id='O'");
 const alerts=async()=> (await db.query('select public.synchrony_inbox($1,null) as data',[company])).rows[0].data.items;
 await api('issue',{ref:'T1',reason:'Correction'});
 const once=await alerts();assert.equal(once.filter(x=>x.action_key?.startsWith('taxon/')&&x.linked_record_id==='T1').length,1);
 assert.equal((await alerts()).length,once.length);
 console.log('Passed bulk atomicity, permissions, corrections, FX, receipt, posting, versioning, switching and inbox');
 }finally{await db.close()}
})().catch(e=>{console.error(e.message,e.where,e.position,e.query?.slice(+e.position-100,+e.position+110),e.stack?.slice(0,290));process.exitCode=1});

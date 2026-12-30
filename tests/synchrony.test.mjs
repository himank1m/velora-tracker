import {test} from 'node:test';
import assert from 'node:assert/strict';
import {appendBatch,orchestrate,metrics,explain} from '../src/services/synchrony.mjs';
import {guestPatch,guestCommand} from '../src/services/synchronyGuest.mjs';
const day='2026-12-28';
const quote={quoteId:'Q',vehicle:'Mercedes-Benz G63',quantity:5,sellingPrice:500,purchaseCost:350,status:'Draft',customerName:'Buyer',validUntil:'2027-01-05',createdAt:day};
const create=()=>guestPatch({customers:[{id:'C',name:'Buyer'}],quotes:[quote],vehicles:[
 {id:'V',brand:'Mercedes-Benz',model:'G63',quantity:2,status:'Available'},
 {id:'R',brand:'Mercedes-Benz',model:'G63',quantity:9,status:'Reserved'}]});
const command=(records,kind,data)=>guestCommand(records,records.synchrony.length,{kind,data,ref:kind==='rule'?'company':'quotes:Q'},day);
const model=r=>orchestrate(r.synchrony,day);
const journey=r=>model(r).operations.find(x=>x.key==='quotes:Q');
const approved=()=>command(guestPatch(create(),{quotes:[{...quote,status:'Accepted'}]}),'plan',{payment:'Deposit',route:'International',customer:'C'});
const lock=r=>command(r,'lock',{confirmed:'yes',stock:'V',units:'2'});
test('A/B forecast uses quote total, exact available stock, stable tasks and conditional sourcing',()=>{
 const a=create(),op=journey(a);
 assert.equal(op.free,2);assert.equal(op.shortage,3);
 assert.equal(op.pipeline,500);assert.equal(op.committed,0);
 assert.deepEqual(new Set(op.open.map(x=>x.department)),new Set(['Sales','Inventory','Procurement','Finance','Shipment','Freight','Customs']));
 assert.equal(a.orders,undefined);assert.throws(()=>lock(a));
 const b=guestPatch(a,{quotes:[{...quote,quantity:3,sellingPrice:300,status:'Sent'}]});
 assert.equal(journey(b).shortage,1);assert.equal(journey(b).level,'Probable');
 assert.equal(journey(b).pipeline,300);
 assert.deepEqual(op.open.map(x=>x.taskId),journey(b).open.map(x=>x.taskId));
 assert.ok(journey(b).history.some(e=>e.changes.includes('quantity')));
 const c=guestPatch(b,{quotes:[{...quote,quantity:1}]});
 assert.ok(!journey(c).open.some(x=>x.department==='Procurement'));
});
test('C/D/E acceptance is not confirmation, allocated units cannot be reused',()=>{
 const r=approved();
 assert.equal(journey(r).level,'Expected');assert.equal(r.orders,undefined);
 const s=lock(r);
 assert.equal(s.orders.length,1);assert.throws(()=>lock(s));
 const op=journey(s);
 assert.equal(op.allocated,2);assert.equal(op.shortage,3);assert.equal(op.free,0);
 assert.equal(metrics([op]).pipeline,0);assert.equal(metrics([op]).committed,500);
 assert.ok(op.open.find(x=>x.id==='delivery').requires.includes('Stock allocation'));
 const extra=guestPatch(s,{quotes:[...s.quotes,{...quote,quoteId:'Q2'}]});
 assert.equal(model(extra).operations.find(x=>x.key==='quotes:Q2').shortage,5);
});
test('F/H independent shipment, supplier, ATLAS and payment branches reassess a delay',()=>{
 const a=lock(approved()),linkedOrderId=a.orders[0].id;
 assert.equal(a.orders[0].orderNumber,'VLO-0001');
 const b=guestPatch(a,{procurementRequests:[{procurementId:'R1',status:'Delayed',linkedOrderId},{procurementId:'R2',status:'Received',linkedOrderId}],
 shipments:[{shipmentId:'S1',status:'Delivered',quantity:1,customsStatus:'Cleared',linkedOrderId},{shipmentId:'S2',status:'Planning',quantity:4,customsStatus:'Held',linkedOrderId}],
 financeRecords:[{id:'F',recordType:'Expense',amount:500,currency:'INR',paymentStatus:'Paid',orderId:linkedOrderId}]});
 for(const [kind,ref,data] of [['transfers','X',{shipment:'S2',origin:'A',destination:'B',ids:['CAR'],status:'Requested'}],['transfers','X',{status:'Completed'}],['procurement_orders','P1',{linked_order_id:linkedOrderId,status:'Ordered'}],['procurement_orders','P2',{linked_order_id:linkedOrderId,status:'Received'}]])b.synchrony.push({kind,ref,data,seq:b.synchrony.length+1});
 const op=journey(b);
 assert.equal(model(b).operations.length,1);
 assert.equal(op.records.filter(x=>x.kind==='procurement_orders').length,2);
 assert.ok(op.delayed);assert.match(explain(op),/Customer date at risk/);
 assert.equal(op.rows.find(x=>x.department==='Shipment'&&x.id==='shipments:S1').state,'Verified');
 assert.equal(op.rows.find(x=>x.department==='Shipment'&&x.id==='shipments:S2').state,'Blocked');
 assert.ok(op.open.some(x=>x.department==='Finance'));
 assert.ok(op.rows.find(x=>x.id==='transfers:X').fact.includes('A → B'));
});
test('G rejection closes forecasts but preserves a locked order and its commitments',()=>{
 const cancel=a=>guestPatch(a,{quotes:[{...quote,status:'Rejected'}]});
 assert.equal(journey(cancel(create())).open.length,0);
 assert.equal(journey(cancel(create())).pipeline,0);
 const locked=journey(cancel(lock(approved())));
 assert.equal(locked.committed,500);assert.equal(locked.allocated,2);
 assert.match(locked.open[0].action,/Reconcile/);
});
test('I failed downstream projection can be retried from the original cursor without duplicates',()=>{
 const state={events:[],revision:0},batch={events:create().synchrony,revision:4};
 const consume=(batch,render)=>{const next=appendBatch(state,batch);render(next);return next};
 assert.throws(()=>consume(batch,()=>{throw Error('Offline')}));
 assert.equal(state.revision,0);
 const once=consume(batch,x=>orchestrate(x.events,day));
 assert.deepEqual(appendBatch(once,batch),once);
 assert.equal(orchestrate(once.events,day).operations.length,1);
});
test('configurable parallel rules are versioned and obsolete tasks close',()=>{
 const rule={id:'A',department:'Sales',trigger:'Shortage',until:'Allocated',action:'Review date',enabled:'yes'};
 const a=command(create(),'rule',rule);
 const b=command(a,'rule',{...rule,action:'Call customer'});
 assert.equal(journey(b).rows.filter(x=>x.id==='rule-A').length,1);
 assert.equal(journey(b).open.find(x=>x.id==='rule-A').state,'Blocked');
 assert.equal(journey(command(b,'rule',{...rule,enabled:'no'})).open.some(x=>x.id==='rule-A'),false);
});

test('a summary and its underlying receipts do not count twice toward payment',()=>{
 const a=lock(approved()),orderId=a.orders[0].id;
 const rows=[{id:'R',orderId,recordType:'Receipt',currency:'INR',amount:250,paymentStatus:'Paid'},
 {id:'S',orderId,recordType:'Sale summary',amountPaid:250,paymentStatus:'Partially Paid'}];
 const b=guestPatch(a,{financeRecords:rows});
 const payment=x=>journey(x).rows.find(t=>t.department==='Finance'&&t.id==='terms');
 assert.match(payment(b).fact,/250/);
 assert.equal(payment(b).state,'Open');
 const c=guestPatch(b,{financeRecords:[...rows,{...rows[0],id:'R2'}]});
 assert.equal(payment(c).state,'Verified');
});
test('external inventory assignments and planned stock are excluded',()=>{
 const a=create();
 const vehicles=a.vehicles.concat([{...a.vehicles[0],id:'X',linkedOrderId:'elsewhere'},{...a.vehicles[0],id:'Y',lifecycleStatus:'Planned'}]);
 assert.equal(journey(guestPatch(a,{vehicles})).free,2);
});

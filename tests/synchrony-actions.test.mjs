import test from 'node:test';
import assert from 'node:assert/strict';
import {actionSet,deliver,reconcile} from '../supabase/functions/_shared/actions.mjs';
import {orchestrate} from '../src/services/synchrony.mjs';
const day='2026-12-28';
const people=[{id:'M',role:'Company Manager'},{id:'L',role:'Logistics Manager',employee:'E'},{id:'S',role:'Inventory Manager'}];
const events=(...rows)=>rows.map(([kind,ref,data],i)=>({seq:i+1,kind,ref,data}));
const quote={status:'Draft',vehicle:'G63',quantity:5,valid_until:'2027-02-01'};
const shipment={status:'Planning',shipping_company:'Carrier',origin_country:'IN',destination_country:'GB',customs_status:'Held',freight_cost:12877};
test('Shipment notification targets the right record, clears its blocker, resolves and cancels',()=>{
 const start=events(['shipments','S1',shipment]);
 const batch=actionSet(start,people,day);
 const blocked=batch.rows.find(x=>x.info.department==='Shipment');
 assert.equal(blocked.record,'S1');assert.equal(blocked.module,'Shipments');
 assert.equal(blocked.info.state,'Blocked');assert.equal(blocked.recipient,'L');
 assert.deepEqual(blocked.info.requires,['Customs clearance']);
 assert.doesNotMatch(JSON.stringify(batch.rows),/12877/);
 const cleared=[...start,{...start[0],seq:2,data:{...shipment,customs_status:'Cleared'}}];
 const ready=actionSet(cleared,people,day);
 assert.equal(ready.rows.find(x=>x.key===blocked.key).info.state,'Required');
 const done=actionSet([...cleared,{...start[0],seq:3,data:{...cleared[1].data,status:'Delivered'}}],people,day);
 assert.equal(done.closed[blocked.key],'Completed');
 const cancelled=actionSet(events(['shipments','S1',{...shipment,status:'Cancelled'}]),people,day);
 assert.equal(cancelled.rows.length,0);assert.equal(cancelled.closed['shipments:S1'],'Cancelled');
});
test('Reassignment, absent employee, escalation and replay',()=>{
 const task={department:'Shipment',step:'plan',owner:'E'};
 const history=events(['quotes','Q',quote],['task','quotes:Q',task]);
 const pool=[...people,{id:'L2',role:'Logistics Manager',employee:'F'}];
 const route=()=>actionSet(history,pool,day).rows.filter(x=>x.info.department==='Shipment');
 assert.deepEqual(route().map(x=>x.recipient),['L']);
 history.push({...history[1],seq:3,data:{...task,owner:'F'}});
 assert.deepEqual(route().map(x=>x.recipient),['L2']);
 pool.pop();assert.ok(route().some(x=>x.recipient==='M'&&x.info.assigned==='Unassigned'));
 const guest=actionSet(history,[people[0]],day), first=reconcile([],guest);
 assert.deepEqual(reconcile(first,guest),first);
 assert.equal(new Set(first.map(x=>x.action_key)).size,first.length);
});
test('Approval, blocking allocation, re-evaluation, physical asset custody and movement',()=>{
 const log=events(['quotes','Q',{...quote,customer_name:'Co',selling_price:100,status:'Accepted'}],['customers','C',{name:'Co'}],['plan','quotes:Q',{customer:'C',payment:'Deposit'}]);
 assert.ok(actionSet(log,people,day).rows.some(x=>x.info.state==='Awaiting approval'&&x.recipient==='M'));
 const add=(kind,ref,data)=>log.push({seq:log.length+1,kind,ref,data});
 add('orders','O',{quantity:5,status:'Confirmed'});add('lock','quotes:Q',{order:'O'});
 const booking=actionSet(log,people,day).rows.find(x=>x.info.detail==='booking');
 assert.equal(booking.info.state,'Blocked');
 add('allocate','quotes:Q',{stock:'V',units:5});
 assert.equal(actionSet(log,people,day).closed[booking.key],'Completed');
 add('units','V',{operation:'asset',name:'Car',location:'A'});
 add('units','V',{operation:'custody',name:'Team'});
 add('shipments','S',{...shipment,linked_order_id:'O'});
 add('transfers','T',{ids:['V'],shipment:'S',destination:'B',status:'Completed'});
 const car=orchestrate(log,day).operations[0].records.find(x=>x.kind==='units');
 assert.equal(car.name,'Car');assert.equal(car.location,'B');
});
test('Interrupted, incomplete and reordered delivery never commit',async()=>{
 for(const next of [{revision:3,events:[{seq:2}]},{revision:2,events:[]},{revision:2,events:[{seq:1}]}]){
   await assert.rejects(deliver('M',async request=>{
    assert.ok(!request.rows);
    return request.after?next:{day,people,revision:2,events:[{seq:1}]};
   }),/Revision changed|Incomplete journal/);
 }
});

const nouns={quotes:'QUOTE',orders:'SALE',shipments:'SHIPMENT',procurement_requests:'PURCHASE_REQUEST',procurement_orders:'PURCHASE_ORDER',vehicles:'STOCK',customers:'CUSTOMER',finance_records:'PAYMENT',transfers:'TRANSFER',units:'ASSET'};
const special={plan:'REQUIREMENTS_REVISED',lock:'SALE_CONFIRMED',allocate:'ASSET_ALLOCATED',settle:'STOCK_ISSUED',task:'ACTION_REVIEWED',rule:'RULE_CHANGED',policy:'POLICY_CHANGED'};
const code=value=>String(value).trim().toUpperCase().replace(/[^A-Z0-9]+/g,'_');
export function catalogue(event,before){
  const {kind,data}=event;
  const name=nouns[kind]||code(kind);
  if(!data)return [name+'_REMOVED'];
  if(data.baseline)return [name+'_BASELINE'];
  if(special[kind])return [special[kind]];
  const types=[];
  if(!before)types.push(name+'_CREATED');
  if(data.status&&data.status!==before?.status){
    if(kind==='orders'&&['Delivered','Completed'].includes(data.status))types.push('DELIVERY_COMPLETED');
    else if(kind==='shipments'&&data.status==='In Transit')types.push('SHIPMENT_DISPATCHED');
    else if(kind==='transfers'&&data.status==='Completed')types.push('ASSET_RECEIVED','ASSET_LOCATION_CHANGED');
    else types.push(name+'_'+code(data.status));
  }
  if(kind==='units'&&data.operation==='correct')types.push('ASSET_LOCATION_CHANGED');
  if(data.customs_status&&data.customs_status!==before?.customs_status)types.push(data.customs_status==='Documents Pending'?'CUSTOMS_DOCUMENTATION_REQUIRED':'CUSTOMS_'+code(data.customs_status));
  if(data.payment_status&&data.payment_status!==before?.payment_status)types.push(data.payment_status==='Paid'&&data.record_type!=='Expense'?'PAYMENT_RECEIVED':'PAYMENT_'+code(data.payment_status));
  if(before&&before.quantity!==data.quantity)types.push(name+'_QUANTITY_CHANGED');
  return types.length?types:[name+'_UPDATED'];
}
// The journal is the input. Re-running this projection has no business side effects.
export const modules = {
  quotes:'Quotes', orders:'Orders', vehicles:'Inventory', customers:'Customers',
  procurement_requests:'Procurement', procurement_orders:'Procurement', shipments:'Shipments',
  finance_records:'Finance', transfers:'ATLAS',units:'ATLAS'
};
export const teams = {
  Sales:'Company Manager',Inventory:'Inventory Manager',Procurement:'Inventory Manager',
  Shipment:'Logistics Manager',Freight:'Logistics Manager',Customs:'Logistics Manager',Finance:'Finance Manager'
};
export const executive = role=>['CEO','Company Manager'].includes(role);
const doneSale = x=>['Delivered','Completed'].includes(x?.status);
const closedQuote = x=>['Rejected','Expired'].includes(x?.status);
const norm = v=>String(v||'').trim().toLowerCase();

const positive = v=>Math.max(0,Number(v)||0);
const total = (rows,get)=>rows.reduce((n,row)=>n+positive(get(row)),0);
const byKey = (a,b)=>a.seq-b.seq;
export function appendBatch(state,batch) {
  const events=[...state.events];
  let last=state.revision;
  for(const e of batch.events) {
    if(e.seq<=state.revision)continue;
    if(e.seq<=last || e.seq>batch.revision)throw Error('Out-of-order delivery. Refresh the journey.');
    events.push(e); last=e.seq;
  }
  return {revision:Math.max(batch.revision,state.revision),events};
}
export function describe(event){
  const {kind,data:d}=event;
  if(!d)return 'Removed';
  if(d.baseline)return 'Existing record';
  if(kind==='allocate'||kind==='settle')return (kind==='allocate'?'Committed ':'Issued ')+d.units+' · '+d.stock;
  if(kind==='lock')return 'Sale confirmed · '+d.order;
  if(kind==='task')return d.department+' · '+d.state;
  if(kind==='plan')return 'Requirements revised · '+d.route;
  return [d.status,d.quantity&&d.quantity+' units',d.customs_status,d.payment_status].filter(Boolean).join(' · ')||'Record updated';
}
export function orchestrate(events,day,role='CEO'){
  const admin=executive(role),financial=admin||role==='Finance Manager';
  const map=new Map(), histories=new Map(), tasks=new Map(), locks=new Map(), plans=new Map();
  const rules=new Map(),held=new Map(), allocations=[], config={days:'3',route:'Review',paymentGate:'no'};
  const items=kind=>[...map.values()].filter(x=>x.kind===kind);
  for(const e of events){
    const {kind,ref,data:d}=e;
    const key=modules[kind]?kind+':'+ref:ref;
    if(!histories.has(key))histories.set(key,[]);
    const history=histories.get(key);
    const previous=history.findLast(x=>x.kind===kind);
    if(modules[kind]){
      if(d){
        const current=map.get(key);
        const merge=kind==='transfers'||kind==='units';
        const record={...(merge?current:{}),...d,key,ref,kind,seq:e.seq};
        if(kind==='units'&&d.operation==='custody'){record.custodian=d.name;record.name=current?.name}
        if(kind==='units'&&d.operation==='verify')record.location=current?.location;
        map.set(key,record);
      }
      else map.delete(key);
    }
    if(kind==='task') {
      const id=JSON.stringify([ref,d.department,d.step]);
      tasks.set(id,{...tasks.get(id),...d});
    }
    if(kind==='plan')plans.set(ref,d);
    if(kind==='policy')Object.assign(config,d);
    if(kind==='rule')rules.set(d.id,{...d,revision:e.seq});
    if(kind==='lock')locks.set(ref,{...d,seq:e.seq,at:e.at});
    if(kind==='allocate'||kind==='settle'){
      held.set(d.stock,(held.get(d.stock)||0)+(kind==='allocate'?1:-1)*Number(d.units));
      allocations.push(e);
    }
    const changes=modules[kind]&&previous?.data&&d?Object.keys(d).filter(k=>k!=='baseline'&&JSON.stringify(d[k])!==JSON.stringify(previous.data[k])):[];
    history.push({...e,changes,types:catalogue(e,previous?.data),previousStatus:previous?.data?.status});
  }
  const stock=items('vehicles').map(v=>({...v,free:v.status==='Available'&&!v.linked_order_id&&!v.linked_shipment_id&&(!v.lifecycle_status||v.lifecycle_status==='In Inventory')?positive(v.quantity-(held.get(v.ref)||0)):0,held:held.get(v.ref)||0}));
  const orders=items('orders'),purchases=items('procurement_requests'),pos=items('procurement_orders'),ships=items('shipments'),payments=items('finance_records'),moves=items('transfers');
  const linked=new Set(),operations=[];
  const lockedOrders=new Set([...locks.values()].map(l=>l.order));
  function build(root){
    const {key,kind}=root;
    const isQuote=kind==='quotes', lock=locks.get(key), quote=isQuote?root:null;
    const sale=isQuote?map.get('orders:'+lock?.order):kind==='orders'?root:null;
    const source=sale||root, demand=positive(source.quantity||source.ids?.length), date=day;
    const plan={route:config.route,...plans.get(key)};
    const customer=map.get('customers:'+(lock?.customer||plan.customer||source.customer_id));
    const commercial=!!(quote||sale),confirmed=!!sale&&sale.status!=='Inquiry';
    const expired=quote?.valid_until && quote.valid_until<day;
    const cancelled=!!quote&&!sale&&(closedQuote(quote)||expired);
    const related=row=>row.key===key||!!sale&&row.linked_order_id===sale.ref;
    const prs=purchases.filter(related);
    const po=pos.filter(x=>related(x)||prs.some(p=>p.id&&p.id===x.request_id||p.ref===x.procurement_id));
    const shipping=ships.filter(related);
    const transport=moves.filter(m=>m.key===key||shipping.some(s=>m.shipment===s.ref));
    const finance=payments.filter(f=>sale&&(f.order_id||f.order_ref)===sale.ref||shipping.some(s=>s.id&&f.shipment_id===s.id));
    const supply=[...prs,...po];
    const assetIds=new Set(transport.flatMap(m=>m.ids||[]));
    const units=items('units').filter(a=>assetIds.has(a.ref)).map(a=>{
      const last=transport.filter(m=>m.ids?.includes(a.ref)&&m.status==='Completed').sort(byKey).at(-1);
      const correction=histories.get(a.key).findLast(e=>['correct','asset'].includes(e.data?.operation));
      return last&&last.seq>(correction?.seq||0)?{...a,location:last.destination}:a;
    });
    const scope=[root,sale,customer,...shipping,...supply,...finance,...transport,...units].filter(Boolean);
    const records=[...new Map(scope.map(x=>[x.key,x])).values()];
    for(const x of records)linked.add(x.key);
    const model=source.vehicle||[source.vehicle_brand,source.vehicle_model].filter(Boolean).join(' ')||source.ref;
    const candidates=commercial?stock.filter(v=>norm(v.brand+' '+v.model)===norm(model)):[];
    const free=total(candidates,x=>x.free);
    const own=allocations.filter(x=>x.ref===key);
    const allocated=total(own.filter(x=>x.kind==='allocate'),x=>x.data.units);
    const reservations=candidates.map(v=>({...v,quantity:own.filter(x=>x.data.stock===v.ref).reduce((sum,x)=>sum+(x.kind==='allocate'?1:-1)*x.data.units,0)})).filter(x=>x.quantity>0);
    const shortage=commercial&&!cancelled&&!doneSale(sale)?positive(demand-allocated-free):0;
    const suppliers=Array.from(new Set([...purchases,...pos].filter(p=>p.supplier_name&&norm(p.vehicle_brand+' '+p.vehicle_model)===norm(model)).map(p=>p.supplier_name)));
    const delayed=supply.some(p=>p.status==='Delayed'||(!p.actual_delivery_date&& !['Received','Arrived','Added To Inventory','Cancelled'].includes(p.status)&&(p.expected_delivery_date||p.expected_arrival||'9999')<day));
    const lateShip=shipping.some(s=>s.status==='Delayed'||(s.eta&&s.eta<day&&!['Delivered','Cancelled'].includes(s.status)));
    const completed=doneSale(sale)||!commercial&&['Completed','Delivered','Arrived','Received','Added To Inventory'].includes(source.status);
    const stopped=cancelled||sale?.status==='Cancelled'||!commercial&&['Rejected','Cancelled'].includes(root.status);
    const level=stopped?(sale?.status==='Cancelled'?'Cancelled':expired?'Expired':root.status):completed?'Completed':confirmed?
      (sale.status==='Confirmed'&&!shipping.length&&!supply.length?'Confirmed':'In execution'):
      quote?({Accepted:'Expected',Sent:'Probable'}[quote.status]||'Potential'):sale?'Potential':'In execution';
    const saleChanged=!!lock&&root.seq>lock.seq;
    const rows=[],open=[],seen=new Set();
    const milestones=[...shipping.filter(s=>!['Delivered','Cancelled'].includes(s.status)).map(s=>s.eta),
      ...supply.filter(p=>!['Arrived','Received','Added To Inventory','Cancelled'].includes(p.status)).map(p=>p.expected_delivery_date||p.expected_arrival)].filter(Boolean).sort();
    const due=plan.due||(!sale&&quote?.valid_until)||milestones[0]||source.expected_delivery_date||source.eta?.slice(0,10)||'';
    function step(department,id,fact,action='',requires=[],deadline=due,missing=false){
      const taskId=JSON.stringify([key,department,id]);
      if(seen.has(taskId))return;
      seen.add(taskId);
      const input=JSON.stringify([department==='Freight'?fact.split(' · Recorded ₹')[0].replace(/^Estimate ₹.*$/,'Rate estimate recorded'):fact,action,requires,deadline,demand,model,plan.route,department==='Finance'?source.selling_price:null,department==='Finance'?plan.estimate:null]);
      const last=tasks.get(taskId);
      const blocked=requires.length>0,late=!!action&&!!deadline&&deadline<date;
      const state=!action?'Verified':blocked?'Blocked':last?.input===input?last.state:'Open';
      const row={department,id,taskId,input,owner:last?.owner,role:teams[department],fact,action,requires,deadline,state,blocked,late,missing,
        writable:admin||role===teams[department]};
      rows.push(row);
      if(action)open.push(row);
    }
    const requiresTransport=plan.route!=='Pickup'||shipping.length>0;
    const receipts=finance.filter(f=>(!f.record_type||f.record_type==='Sale summary')?['Paid','Partially Paid'].includes(f.payment_status):f.payment_status==='Paid'&&['Income','Receipt','Payment Received'].includes(f.record_type)&&f.currency==='INR');
    // Summaries can include the same receipts. Never add a summary to its ledger.
    const paid=Math.max(total(receipts.filter(f=>f.amount_paid==null),f=>f.amount),
      ...receipts.map(f=>positive(f.amount_paid)));
    const settled=paid>=positive(source.selling_price)&&paid>0;
    const overdue=finance.some(f=>f.payment_status==='Overdue'||f.due_date&&f.due_date<day&&f.payment_status!=='Paid');
    const cashGate=config.paymentGate==='yes'&&!settled;
    const verifiedCustomer=customer&&customer.active!==false&&norm(customer.name)===norm(source.customer_name);
    if(!stopped){
      if(commercial){
        const problems=[];
        if(!confirmed){
          if(!verifiedCustomer&&financial)problems.push('Match a customer ID');
          if(!plan.payment&&financial)problems.push('Record payment terms');
          if(financial&&!(source.selling_price>0))problems.push('Check price');
          if(quote?.status!=='Accepted')problems.push('Customer acceptance');
          if(quote&&!quote.valid_until)problems.push('Validity date');
        }
        step('Sales','terms',saleChanged?'Quote revised after confirmation · order retained':source.status+' · '+demand+' units',
          saleChanged?'Reconcile the revision with signed commitments':confirmed?'':quote?'Review and lock accepted version':'Confirm in Orders',problems);
        if(!completed){
          step('Inventory','stock',allocated+' committed · '+free+' free · '+demand+' required',
            allocated>=demand?'':confirmed?'Allocate remaining units':'Verify matching stock',delayed?['Supplier delay · revise availability']:[]);
          if(shortage)step('Procurement','source',shortage+(shortage===1?' unit short':' units short'),confirmed?'Review linked requests and source the balance':'Check supplier availability and lead time',[],due,true);
        }
        if(financial)step('Finance','terms',(plan.payment||'Payment terms missing')+' · '+(settled?'Paid':overdue?'Overdue':paid?'Received ₹'+paid:'Settlement unverified'),
          settled?'':confirmed?'Reconcile deposit and receivables':'Validate payment terms and exposure',[],finance.find(f=>f.due_date)?.due_date||due,overdue);
        if(financial&&(delayed||lateShip))step('Finance','delay','Delivery timing at risk','Reassess cash timing and storage costs',[],due,true);
        if(completed&&lock&&allocated<demand)step('Inventory','mismatch','Delivery recorded without full allocation','Reconcile the delivery record and physical stock',[],due,true);
        if(confirmed&&(!completed||lateShip||delayed)){
          const gates=[];
          if(delayed)gates.push('Supplier delivery delayed');
          if(lateShip)gates.push('Shipment delayed');
          if(!confirmed)gates.push('Sale confirmation');
          if(allocated<demand&&lock)gates.push('Stock allocation');
          if(cashGate)gates.push(financial?'Payment approval':'Finance release required');
          if(requiresTransport&&(!shipping.length||total(shipping.filter(s=>s.status==='Delivered'),s=>s.quantity)<demand))gates.push('Delivery receipt');
          step('Sales','delivery',delayed||lateShip?'Customer date at risk':'Delivery pending',delayed||lateShip?'Revise customer ETA':'Verify final handover',gates);
        }
      }
      for(const p of supply){
        const received=['Received','Arrived','Added To Inventory','Cancelled'].includes(p.status);
        step('Procurement',p.key,p.ref+' · '+p.status+' · '+(p.supplier_name||'Supplier pending'),
          received?'':p.status==='Delayed'?'Obtain revised supplier ETA':p.status==='Pending Approval'?'Request purchase approval':'Confirm supplier and receipt',[],p.expected_delivery_date||p.expected_arrival||due,p.status==='Delayed');
      }
      if(!completed&&requiresTransport&&(commercial||supply.length)&&!shipping.length){
        step('Shipment','plan',plan.route+' · '+demand+' units',plan.route==='Review'?'Confirm transport requirements':'Prepare capacity and shipment dates',delayed?['Revised supplier ETA']:[]);
        if(lock&&allocated<demand)step('Shipment','booking',allocated+' of '+demand+' units allocated','Check booking readiness',['Inventory allocation']);
        step('Freight','estimate',plan.estimate&&financial?'Estimate ₹'+plan.estimate:plan.has_estimate?'Rate estimate recorded':'Rate not verified',plan.estimate||plan.has_estimate?'Validate capacity for '+demand+' units':'Request rate for '+demand+' units');
        if(['International','Review'].includes(plan.route))step('Customs','documents','Route · '+plan.route,'Check origin, destination and required documents');
      }
      for(const s of shipping){
        const delivered=s.status==='Delivered', cancelledLeg=s.status==='Cancelled';
        const cross=s.origin_country&&s.destination_country?norm(s.origin_country)!==norm(s.destination_country):plan.route!=='Domestic';
        const gates=[];
        if(delayed)gates.push('Supplier ETA');
        if(lock&&allocated<demand)gates.push('Inventory allocation');
        if(cashGate&&commercial)gates.push('Finance release');
        if(!s.shipping_company)gates.push('Carrier');
        if(cross&&s.customs_status!=='Cleared')gates.push('Customs clearance');
        step('Shipment',s.key,s.ref+' · '+s.status+' · '+s.quantity+' units',delivered?'':cancelledLeg?'Review cancelled leg':s.status==='Delayed'||delayed?'Replan ETA':'Verify dispatch and receipt',delivered||cancelledLeg?[]:gates,s.eta||due,s.status==='Delayed'||cancelledLeg);
        if(!cancelledLeg){
          step('Freight',s.key,s.ref+' · '+(s.shipping_company||'Carrier missing')+(financial&&Number(s.freight_cost)>0?' · Recorded ₹'+s.freight_cost:''),s.shipping_company&&(Number(s.freight_cost)>0||s.has_freight)?'':'Verify carrier and freight cost',[],s.eta);
          if(cross)step('Customs',s.key,s.ref+' · '+(s.customs_status||'Documentation pending'),s.customs_status==='Cleared'?'':'Verify route, documentation and clearance',!s.origin_country||!s.destination_country?['Origin and destination']:[],s.eta,s.customs_status==='Held');
        }
      }
      for(const m of transport)step('Inventory',m.key,m.ref+' · '+m.origin+' → '+m.destination+' · '+m.status,['Completed','Cancelled','Rejected'].includes(m.status)?'':'Verify ATLAS receipt',[],m.eta?.slice(0,10));
      if(completed&&reservations.length)step('Inventory','issue','Reserved units remaining','Reconcile delivered stock');
    }
    const near=due&&Date.parse(due)-Date.parse(day)<=Number(config.days)*86400000;
    const triggers={Shortage:shortage>0,Delay:delayed||lateShip,Accepted:level==='Expected',Confirmed:confirmed,
      International:plan.route==='International','Due soon':near,Transfer:transport.length>0};
    const gates={Allocated:demand>0&&allocated>=demand,Receipt:shipping.length>0&&shipping.every(x=>x.status==='Delivered')||transport.length>0&&transport.every(m=>m.status==='Completed'),
      Clearance:shipping.length>0&&shipping.every(x=>x.customs_status==='Cleared'),Payment:settled,Review:true};
    for(const rule of rules.values())if(!completed&&!stopped&&rule.enabled==='yes'&&triggers[rule.trigger]&&(rule.department!=='Finance'||financial)){
      const gate=rule.until;
      step(rule.department,'rule-'+rule.id,rule.trigger+' · '+demand+' units · rule v'+rule.revision,rule.action,gates[gate]?[]:[gate]);
    }
    const history=[...records,...candidates].flatMap(x=>histories.get(x.key)||[]).concat(histories.get('company')||[]).sort(byKey);
    const sequence=history.at(-1)?.seq||0;
    const urgent=open.some(x=>x.missing||x.late)||saleChanged||lateShip||delayed;
    const soon=due&&Date.parse(due)-Date.parse(day)<=Number(config.days)*86400000;
    const priority=stopped?'Closed':urgent?'High':soon&&open.length?'Due soon':'Normal';
    const value=financial?positive(source.selling_price):null;
    operations.push({key,root,plan,customer,lock,sale,quote,source,records,history,model,demand,free,allocated,candidates,reservations,
      suppliers,shortage,delayed,lateShip,level,stopped,completed,rows,open,priority,due,sequence,confirmed,admin,financial,
      canLock:admin&&demand>0&&quote?.status==='Accepted'&&!stopped&&!sale&&!rows.find(x=>x.id==='terms')?.blocked,
      pipeline:commercial&&!stopped&&!confirmed?value:0,committed:confirmed&&!stopped?value:0,
      exposure:financial&&commercial&&!stopped?positive(source.purchase_cost)+positive(plan.estimate):0});
  }
  for(const x of items('quotes'))build(x);
  for(const x of orders)if(!lockedOrders.has(x.ref))build(x);
  for(const x of [...purchases,...pos,...ships,...moves])if(!linked.has(x.key))build(x);
  return {rules:[...rules.values()],operations:operations.sort((a,b)=>b.sequence-a.sequence),config,stock,customers:items('customers'),financial,admin};
}
export function explain(op){
  const actions=op.open.filter(x=>x.blocked||x.late||x.missing);
  const next=(actions.length?actions:op.open).map(x=>x.department+' · '+x.fact+' → '+x.action+(x.requires.length?' (waiting for '+x.requires.join(', ')+')':''));
  return [op.key+' · '+op.level,...next.length?next:['No outstanding actions in the tracked workflow.'],
    'Journal revision '+op.sequence+' · Based on '+op.records.map(x=>x.key).join(', ')+'. Estimates require human verification.'].join('\n');
}
export function metrics(ops){
  const avg=values=>values.length?values.reduce((a,b)=>a+b,0)/values.length:null;
  const days=(a,b)=>(Date.parse(b)-Date.parse(a))/86400000;
  return {pipeline:total(ops,x=>x.pipeline),committed:total(ops,x=>x.committed),
    shortage:total(ops.filter(x=>!x.completed),x=>x.shortage),delayed:ops.filter(x=>x.delayed||x.lateShip).length,
    conversionDays:avg(ops.filter(x=>x.lock&&x.quote.created_at).map(x=>days(x.quote.created_at,x.lock.at)).filter(x=>x>=0)),
    deliveryDays:avg(ops.filter(x=>x.lock&&x.completed).map(x=>days(x.lock.at,x.history.find(e=>e.kind==='orders'&&doneSale(e.data)&&!e.data.baseline)?.at)).filter(x=>x>=0))};
}

// Guest state and its event log share one browser-storage write.
import {orchestrate} from './synchrony.mjs';
import {nextDisplayId} from './recordIds.mjs';
const sources={quotes:'quoteId',orders:'id',vehicles:'id',customers:'id',procurementRequests:'procurementId',shipments:'shipmentId',financeRecords:'id'};
const snake=s=>s.replace(/[A-Z]/g,c=>'_'+c.toLowerCase());
const dataFor=row=>Object.fromEntries(Object.entries(row).filter(([,v])=>v===null||typeof v!=='object').map(([k,v])=>[snake(k),v]));
function emit(events,kind,ref,data){
  events.push({kind,ref,data,seq:events.length+1,at:new Date().toISOString(),actor:'Guest'});
}
export function guestPatch(records,patch={}){
  const events=[...(records.synchrony||[])];
  const next={...records,...patch,synchrony:events};
  for(const [key,id] of Object.entries(sources)){
    if(records.synchrony&&!patch[key])continue;
    const kind=snake(key);
    const before=new Map((records.synchrony?records[key]||[]:[]).map(x=>[x[id],x]));
    const keys=new Set();
    for(const x of next[key]||[]){
      if(!x[id])continue;
      if(keys.has(x[id]))throw Error('Duplicate '+kind+' ID');
      keys.add(x[id]);
      if(JSON.stringify(before.get(x[id]))!==JSON.stringify(x))emit(events,kind,x[id],dataFor(x));
      before.delete(x[id]);
    }
    for(const ref of before.keys())emit(events,kind,ref,null);
  }
  return next;
}
export function guestCommand(records,revision,cmd,day){
  let next=guestPatch(records);
  if(next.synchrony.length!==revision)throw Error('Workspace changed. Refresh before retrying.');
  const {kind,ref,data}=cmd;
  const op=orchestrate(next.synchrony,day).operations.find(x=>x.key===ref);
  if(kind==='plan'||kind==='policy'||kind==='rule'||kind==='task')emit(next.synchrony,kind,ref,data);
  else if(kind==='settle'){
    const hold=op.reservations.find(x=>x.ref===data.stock);
    if(!hold||!op.completed||data.confirmed!=='yes'||!data.reason)throw Error('Verify delivered units.');
    next=guestPatch(next,{vehicles:next.vehicles.map(v=>v.id!==data.stock?v:{...v,quantity:v.quantity-hold.quantity,status:v.quantity===hold.quantity?'Sold':v.status})});
    emit(next.synchrony,'settle',ref,{...data,units:hold.quantity,order:op.sale.ref});
  }else if(['lock','allocate'].includes(kind)){
    let order=op.sale?.ref;
    if(kind==='lock'){
      if(!op.canLock||data.confirmed!=='yes')throw Error('Check acceptance, customer, price, validity and payment terms.');
      order=crypto.randomUUID();
      const q=next.quotes.find(x=>x.quoteId===op.root.ref);
      const sale={...q,id:order,orderNumber:nextDisplayId(next.orders||[],'orderNumber'),orderDate:day,createdAt:new Date().toISOString(),status:'Confirmed',department:'Sales'};
      next=guestPatch(next,{orders:[sale,...(next.orders||[])]});
      emit(next.synchrony,'lock',ref,{order,customer:op.plan.customer,version:revision,payment:op.plan.payment});
    }else if(!op.lock||!data.stock||op.completed)throw Error('Check the active sale.');
    if(data.stock){
      const free=op.candidates.find(v=>v.ref===data.stock)?.free||0,units=Number(data.units);
      if(!Number.isInteger(units)||units<1||units>Math.min(free,op.demand-op.allocated))throw Error('Check free stock and required quantity.');
      emit(next.synchrony,'allocate',ref,{stock:data.stock,units,order});
    }
  }else throw Error('Unknown action.');
  return next;
}

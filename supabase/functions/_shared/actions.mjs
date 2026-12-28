import {orchestrate,teams,executive,modules} from './coordination.mjs';

export const priorities=['Critical','High','Medium','Low'];
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export const stamp=()=>new Date().toISOString();
export function destination(op,t){
  const linked=op.records.find(x=>x.key===t.id);
  if(linked)return {module:modules[linked.kind],record:linked.ref,kind:linked.kind};
  const item=t.department==='Finance'?op.records.find(x=>x.kind==='finance_records'):null;
  const source=item||op.sale||op.root;
  return {module:modules[source.kind],record:source.ref,kind:source.kind};
}
export function actionState(op,t){
  if(!t.action)return 'Completed';
  if(t.blocked)return 'Blocked';
  if(t.state==='In progress')return 'In progress';
  if(t.department==='Sales'&&t.id==='terms'&&op.canLock||t.fact.includes('Pending Approval'))return 'Awaiting approval';
  if(t.state==='Reviewed')return 'Pending';
  return op.level==='Potential'||op.level==='Probable'?'Recommended':'Required';
}
function resolution(op,t){
  if(op.stopped)return 'Cancelled';
  if(!t.action)return 'Completed';
  return 'No longer required';
}
function basis(op,t){
  if(t.department==='Finance')return t.fact;
  if(t.department==='Freight')return t.fact.split(' · Recorded ₹')[0].replace(/^Estimate ₹.*$/,'Rate estimate recorded');
  if(t.id==='terms'&&op.canLock)return 'Customer acceptance recorded. Internal approval is still pending.';
  return t.fact;
}
export function impact(t){
  return ({Sales:'Customer commitment may slip',Procurement:'Stock may arrive late',Inventory:'Allocation or handover may stall',
    Shipment:'Dispatch or arrival may slip',Finance:'Payment or release may be delayed',Customs:'Clearance may be delayed',Freight:'Carrier capacity may be lost'})[t.department];
}
export function actionSet(events,people,day){
  const model=orchestrate(events,day,'CEO');
  const rows=[],closed=Object.create(null);
  const managers=people.filter(p=>executive(p.role));
  for(const op of model.operations){
    for(const t of op.rows){
      if(!t.action){closed[t.taskId]=resolution(op,t);continue}
      const stage=actionState(op,t),dest=destination(op,t);
      const strength=['Potential','Probable'].includes(op.level)&&!t.late?'Recommended':'Required';
      if(t.state==='Reviewed'&&strength==='Recommended'&&!t.blocked){closed[t.taskId]='Completed';continue}
      const severity=t.late?'Critical':t.blocked&&strength==='Required'||stage==='Awaiting approval'||t.missing&&strength==='Required'?'High':strength==='Recommended'?'Low':'Medium';
      const pool=people.filter(p=>p.role===teams[t.department]);
      const owner=t.owner&&people.find(p=>p.employee===t.owner&&(p.role===teams[t.department]||executive(p.role)));
      const unassigned=!!t.owner&&!owner||!owner&&!pool.length;
      const recipients=new Set(owner?[owner]:pool);
      if(unassigned||t.late||stage==='Awaiting approval')for(const m of managers)recipients.add(m);
      const latest=op.history.findLast(x=>x.kind!=='task'||x.data?.department===t.department&&x.data?.step===t.id);
      const title=t.id==='terms'&&op.canLock&&t.department==='Sales'?'Confirm accepted quotation':t.action;
      const reason=basis(op,t);
      for(const person of recipients){
        const info={role:person.role,journey:op.key,department:t.department,state:stage,strength,
          assigned:owner?.id===person.id?'You':owner?'Assigned employee':unassigned?'Unassigned':t.role,
          assignee:owner?.employee||'',deadline:t.deadline||'',requires:t.requires,impact:impact(t),level:op.level,kind:dest.kind,
          overdue:t.late,units:op.demand,source:latest?.seq||0,sourceType:latest?.types?.[0]||'REVIEW',
          detail:t.id,scope:op.model};
        // Changes to financial assumptions can require review even when the action wording is unchanged.
        if(t.department==='Finance')info.amount=op.source.selling_price;
        rows.push({key:t.taskId,recipient:person.id,...dest,title,severity,info,
          message:[op.model,reason,...(t.requires.length?['Waiting for '+t.requires.join(', ')]:[])].filter(Boolean).join(' · ')});
      }
    }
    if(op.lock&&op.allocated>=op.demand&&!op.stopped)closed[JSON.stringify([op.key,'Shipment','booking'])]='Completed';
    if(op.stopped)closed[op.key]='Cancelled';
    else if(op.completed)closed[op.key]='Completed';
  }
  return {rows,closed};
}

// In guest mode a single storage write mirrors the database upsert and resolution.
export function reconcile(previous,batch,now=stamp()){
  const byKey=new Map(previous.map(n=>[n.action_key,n]));
  const active=batch.rows.map(x=>{
    const old=byKey.get(x.key);
    byKey.delete(x.key);
    const info={...x.info,source:undefined,sourceType:undefined};
    if(old&&!old.resolved_at&&same({...old.action_info,source:undefined,sourceType:undefined},info)&&old.title===x.title&&old.message===x.message&&old.severity===x.severity&&old.linked_record_id===x.record)return old;
    return {id:old?.id||crypto.randomUUID(),action_key:x.key,action_info:x.info,notification_type:'Synchrony',
      created_at:old?.created_at||now,changed_at:now,edition:crypto.randomUUID(),title:x.title,message:x.message,severity:x.severity,
      linked_module:x.module,linked_record_id:x.record,read_at:null,resolved_at:null,dismissed_at:null};
  });
  for(const old of byKey.values()){
    active.push(old.resolved_at?old:{...old,changed_at:now,resolved_at:now,edition:crypto.randomUUID(),
      action_info:{...old.action_info,state:batch.closed[old.action_key]||batch.closed[old.action_info.journey]||'No longer required'}});
  }
  return active;
}

export async function deliver(caller,invoke){
  const first=await invoke({caller,after:0});
  if(first.clean)return first;
  const {revision,people,day}=first;
  const events=[...first.events];
  while(events.length<revision){
    const next=await invoke({caller,after:events.length});
    if(next.revision!==revision||!next.events?.length)throw Error('Revision changed during replay');
    events.push(...next.events);
  }
  if(events.length!==revision||events.some((e,i)=>e.seq!==i+1))throw Error('Incomplete journal');
  return invoke({caller,people,day,revision,...actionSet(events,people,day)});
}

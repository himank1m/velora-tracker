import {actionState,impact} from '../../supabase/functions/_shared/actions.mjs';
import {requestDelivery,useInbox,guestEvents} from './ActionNotifications';
import React,{useState,useEffect,useMemo,useRef} from 'react';
import {ArrowLeft,ArrowRight,RefreshCw,Network} from 'lucide-react';
import Button from './Button';
import {supabase} from '../supabaseClient';
import {orchestrate,metrics,describe,explain,modules,teams,appendBatch} from '../services/synchrony.mjs';
import {guestPatch,guestCommand} from '../services/synchronyGuest.mjs';
import './synchrony.css';

const rupees=n=>'₹'+Number(n).toLocaleString('en-IN',{maximumFractionDigits:2});
const date=()=>new Date().toISOString().slice(0,10);
const routes=['Review','Pickup','Domestic','International'];
const fields=form=>Object.fromEntries(new FormData(form));
const options=list=>list.map(x=><option key={x}>{x}</option>);
const span=n=>n===null?'No samples':n.toFixed(1)+' days';
const unique=values=>[...new Set(values.filter(Boolean))];
const blank={revision:0,events:[]};
function Pick({label,items,value,onChange}){
  return <label>{label}<select value={value||''} onChange={e=>onChange(e.target.value)}><option value="">All</option>{options(unique(items))}</select></label>
}
function Rules({model,submit}){
  const [key,setKey]=useState('');
  const rule=model.rules.find(x=>x.id===key);
  return <details className="sy-card">
    <summary>Preparation rules · {model.rules.filter(r=>r.enabled==='yes').length} active</summary>
    <p>Each matching rule opens one parallel review per operation. Only source records can verify a prerequisite. Rules never approve or issue transactions.</p>
    <label>Rule<select value={key} onChange={e=>setKey(e.target.value)}><option value="">New rule</option>
      {model.rules.map(x=><option key={x.id} value={x.id}>{x.department} · {x.action} · v{x.revision}</option>)}</select></label>
    <form className="sy-grid" key={key} onSubmit={e=>{e.preventDefault();submit('rule',{...fields(e.currentTarget),id:key||crypto.randomUUID()})}}>
      <label>When<select name="trigger" defaultValue={rule?.trigger}>{options(['Shortage','Delay','Accepted','Confirmed','International','Due soon','Transfer'])}</select></label>
      <label>Responsible team<select name="department" defaultValue={rule?.department}>{options(Object.keys(teams))}</select></label>
      <label>Prerequisite<select name="until" defaultValue={rule?.until}><option value="Review">None · parallel</option>{options(['Allocated','Receipt','Clearance','Payment'])}</select></label>
      <label>Shared instruction<input name="action" maxLength="120" required defaultValue={rule?.action}/></label>
      <label>Active<select name="enabled" defaultValue={rule?.enabled}><option value="yes">Yes</option><option value="no">No</option></select></label>
      <Button type="submit">Save rule</Button>
    </form>
  </details>
}
function Plan({op,model,submit}){
  const plan=op?.plan||model.config;
  return <details className="sy-card"><summary>{op?'Requirements & customer link':'Workflow settings'}</summary>
    <form onSubmit={e=>{e.preventDefault();submit(op?'plan':'policy',fields(e.currentTarget))}} className="sy-grid">
      <label>{op?'Delivery method':'Default route'}<select name="route" defaultValue={plan.route}>{options(routes)}</select></label>
      {op?<><label>Customer record<select name="customer" defaultValue={op.lock?.customer||plan.customer||''}>
        <option value="">Select customer ID</option>{model.customers.filter(c=>c.active!==false&&(!op.lock||op.lock.customer===c.ref)).map(c=><option key={c.ref} value={c.ref}>{c.name} · {c.ref}</option>)}</select></label>
        <label>Payment terms<input name="payment" defaultValue={plan.payment} maxLength={300}/></label>
        <label>Target delivery<input type="date" name="due" defaultValue={plan.due}/></label>
        <label>Freight estimate (₹)<input type="number" step="0.01" min="0" name="estimate" defaultValue={plan.estimate}/></label>
        <label>Change reason<input name="reason" maxLength={240} required defaultValue=""/></label>
      </>:<>
        <label>Flag due within days<input type="number" required min="0" max="365" name="days" defaultValue={plan.days}/></label>
        <label>Payment before delivery<select name="paymentGate" defaultValue={plan.paymentGate}><option value="yes">Require review</option><option value="no">Parallel review</option></select></label>
        <p>Applies to readiness checks. Saved routes override the default. Source approvals stay in force.</p>
      </>}
      <Button type="submit" variant="primary">{op?'Save requirements':'Save workflow'}</Button>
    </form>
  </details>;
}
function Commitment({op,submit,revision}){
  const [stock,setStock]=useState('');
  const max=Math.min(op.demand-op.allocated,op.candidates.find(x=>x.ref===stock)?.free||0);
  if(!op.admin||!op.quote||op.stopped)return null;
  if(op.completed)return op.reservations.map(h=><form className="sy-card sy-grid" key={h.ref} onSubmit={e=>{e.preventDefault();submit('settle',{stock:h.ref,...fields(e.currentTarget)})}}>
    <label>Receipt reference<input name="reason" required/></label>
    <label><input name="confirmed" type="checkbox" value="yes" required/> Deduct {h.quantity} delivered units from {h.ref}</label>
    <Button type="submit">Issue delivered stock</Button></form>);
  if(!op.canLock&&(!op.lock||op.allocated>=op.demand))return null;
  return <form className="sy-card" onSubmit={e=>{e.preventDefault();submit(op.lock?'allocate':'lock',fields(e.currentTarget))}}>
    <h3>{op.lock?'Allocate inventory':'Confirm accepted quotation'}</h3>
    <p>{op.root.ref} · {op.demand} × {op.model} · {rupees(op.source.selling_price)} total · Revision {revision}</p>
    <div className="sy-grid"><label>Stock row<select required={!!op.lock} name="stock" value={stock} onChange={e=>setStock(e.target.value)}>
      <option value="">{op.lock?'Select stock':'Allocate later'}</option>
      {op.candidates.filter(v=>v.free>0).map(v=><option key={v.ref} value={v.ref}>{v.ref} · {v.free} free · {v.location_name}</option>)}</select></label>
      {stock&&<label>Reserve units<input key={stock} type="number" min="1" max={max} required name="units" defaultValue={max}/></label>}
      <label><input name="confirmed" type="checkbox" value="yes" required/> {op.lock?'Confirm reservation':'Approve this version and create a confirmed order'}</label>
      <Button variant="primary" type="submit">{op.lock?'Reserve stock':'Lock sale'}</Button>
    </div>
  </form>
}
function Journey({op,model,submit,employees,revision,navigate,canView,ask,back,focusTask,guest}){
  const {staff:access,employee}=useInbox();
  const target=useRef(null);
  useEffect(()=>{target.current?.scrollIntoView({block:'center'})},[focusTask]);
  const eligible=(e,t)=>e.status==='Active'&&(guest||[t.role,'CEO','Company Manager'].includes(access?.[e.id]));
  const focused=op.rows.find(t=>t.taskId===focusTask);
  const progress=op.open.filter(t=>!t.blocked&&t.state!=='Reviewed');
  const first=focused||progress[0]||op.open[0];
  const staff=id=>employees.find(x=>x.id===id)?.fullName;
  const leg=op.records.find(x=>x.kind==='shipments'&&!['Delivered','Cancelled'].includes(x.status));
  const quantity=String(leg?.quantity||op.demand||1);
  const origin=leg?.origin_country||'';
  const final=op.confirmed&&!op.completed;
  const outstanding=op.records.filter(x=>x.kind==='procurement_requests'&&!['Arrived','Received','Added To Inventory','Cancelled'].includes(x.status)).reduce((n,x)=>n+Number(x.quantity||0),0);
  const toSource=Math.max(0,op.shortage-outstanding);
  const toShip=Math.max(0,op.demand-op.records.filter(x=>x.kind==='shipments'&&x.status!=='Cancelled').reduce((n,x)=>n+Number(x.quantity||0),0));
  return <>
    <div className="sy-line"><Button onClick={back}><ArrowLeft/>Radar</Button><span>{op.key} / {op.level}</span>
      <Button onClick={()=>ask(explain(op))}>Explain in AI COO</Button></div>
    <article className="sy-card">
      <p className="eyebrow">Business journey · {op.priority}</p>
      <h2>{op.demand||''} {op.model}</h2>
      <div className="sy-line"><span>{op.source.customer_name||op.customer?.name||op.source.supplier_name||'No linked party'}</span><span>{op.source.status}</span>
        <span>{op.due?'Target '+op.due:'Date pending'}</span>
        {op.financial&&!op.stopped&&(op.sale||op.quote)&&<strong>{op.confirmed?'Order value':'Forecast'} {rupees(op.committed||op.pipeline)} · Estimated cost {rupees(op.exposure)}</strong>}</div>
      {first&&<div className="sy-gate"><strong>{first.department} · {actionState(op,first)}</strong><p>{first.action||first.fact}</p>{first.blocked&&<small>Waiting for {first.requires.join(', ')}</small>}</div>}
      {op.quote?.notes&&<p>{op.quote.notes}</p>}
      {op.lock&&<p>Confirmed at revision {op.lock.version} · {op.lock.payment||'Terms on file'}</p>}
      {op.stopped&&<p>Preparation closed. Existing commitments remain unchanged.</p>}
      {op.records.some(x=>x.kind==='transfers')&&<p>ATLAS assets · {unique(op.records.filter(x=>x.kind==='transfers').flatMap(x=>x.ids||[])).join(', ')||'Details restricted'}</p>}
      <div className="sy-line">{op.records.map(x=>canView(modules[x.kind])&&x.kind!=='procurement_orders'?
        <Button key={x.key} onClick={()=>navigate(modules[x.kind],x.ref,x.kind==='transfers'||x.kind==='units'?{kind:x.kind}:null)}>{modules[x.kind]} · {x.ref}<ArrowRight/></Button>:<small key={x.key}>{x.key}</small>)}</div>
    </article>
    {op.records.some(r=>r.kind==='units')&&<article className="sy-card"><h3>Individual assets</h3>{op.records.filter(r=>r.kind==='units').map(r=><div key={r.key} className="sy-line">
      <strong>{r.name} · {r.ref}{r.operation==='deleteAsset'?' · Deleted':''}</strong><span>Recorded location · {r.location||'Unknown'}</span><Button onClick={()=>navigate('ATLAS',r.ref,{kind:r.kind})}>Open asset</Button></div>)}</article>}
    {op.admin&&!op.stopped&&<Plan op={op} model={model} submit={submit}/>}
    <Commitment {...{op,submit,revision}}/>
    <h2>Department readiness</h2>
    <div className="sy-flow" aria-label="Dependency flow">
      {unique(op.rows.map(x=>x.department)).map(dept=>{
        const tasks=op.open.filter(x=>x.department===dept);
        return <div key={dept}><strong>{dept}</strong><small>{tasks.length?tasks.length+' actions':'Verified'}</small>
          {unique(tasks.flatMap(x=>x.requires)).map(req=><small key={req}>← {req}</small>)}</div>
      })}
    </div>
    <div className="sy-branches">{op.rows.map(row=><article ref={row.taskId===focusTask?target:null} className="sy-card" data-selected={row.taskId===focusTask} data-alert={row.blocked||row.late||row.missing} key={row.taskId}>
      <div className="sy-line"><strong>{row.department}</strong><small>{actionState(op,row)}{row.late?' · Overdue':''}</small></div>
      <h3>{row.fact}</h3>
      {row.id==='source'&&<small>{op.suppliers.length?'Previous suppliers · '+op.suppliers.join(', '):'No matching supplier history'}</small>}
      {row.department==='Inventory'&&row.id==='stock'&&<div>{op.candidates.map(x=><small key={x.ref}>{x.ref} · {x.location_name||'Location missing'} · {x.status} · {x.free} free / {x.held} held {canView('Inventory')&&<Button size="sm" onClick={()=>navigate('Inventory',x.ref)}>Inventory · {x.ref}</Button>}</small>)}</div>}
      {row.requires.map(x=><span className="sy-gate" key={x}>↳ {x}</span>)}
      {row.action&&<><p>{row.action}</p>
        {row.id==='source'&&final&&toSource>0&&row.writable&&<Button onClick={()=>navigate('Procurement','',{linkedOrderId:op.sale.ref,quantity:toSource,vehicleBrand:op.candidates[0]?.brand||'',vehicleModel:op.candidates[0]?.model||op.model,notes:'From '+op.key})}>Prepare purchase request</Button>}
        {row.id==='plan'&&final&&toShip>0&&row.writable&&<Button onClick={()=>navigate('Shipments','',{linkedOrderId:op.sale.ref,customerName:op.sale.customer_name||'',vehicle:op.model,quantity:toShip,eta:op.plan.due||'',status:'Planning'})}>Prepare shipment</Button>}
        {row.department==='Freight'&&canView('Freight Planner')&&<Button onClick={()=>{const s=op.records.find(x=>x.key===row.id)||leg;navigate('Freight Planner','',{quantity:String(s?.quantity||quantity),origin:s?.origin_country||origin,destination:s?.destination_country||''})}}>Compare rates</Button>}
        {row.department==='Customs'&&canView('Customs Workbench')&&<Button onClick={()=>{const s=op.records.find(x=>x.key===row.id)||leg;navigate('Customs Workbench','',{description:op.model,quantity:String(s?.quantity||quantity),origin:s?.origin_country||origin,reference:s?.ref||op.root.ref})}}>Prepare documentation</Button>}<small>{staff(row.owner)||row.role}{row.deadline?' · '+row.deadline:''}</small>
      <small>{impact(row)}</small>
      {row.owner&&op.admin&&!employees.some(x=>x.id===row.owner&&eligible(x,row))&&<strong>Unassigned · Check employee access</strong>}
      {row.writable&&(op.admin||!row.owner||row.owner===employee)&&<details><summary>Manage task</summary>
        <form onSubmit={e=>{e.preventDefault();submit('task',{department:row.department,step:row.id,input:row.input,...fields(e.currentTarget)})}}>
          {op.admin&&<label>Assignee<select name="owner" defaultValue={row.owner||''}><option value="">{row.role}</option>
            {employees.filter(x=>eligible(x,row)).map(x=><option key={x.id} value={x.id}>{x.fullName}</option>)}</select></label>}
          <label>Review status<select name="state" defaultValue={row.state==='Blocked'?'Open':row.state}>{options(['Open','In progress','Reviewed'])}</select></label>
          <small>Review does not clear a source dependency.</small>
          <Button type="submit">Save task</Button>
        </form>
      </details>}</>}
    </article>)}</div>
    <article className="sy-card"><h2>Activity & impact</h2>
      <ol>{op.history.slice().reverse().map(e=><li key={e.seq}>
        <strong>{modules[e.kind]||e.kind} · {e.ref} / {e.kind==='units'&&e.data?.operation==='deleteAsset'?'Asset deleted':e.kind==='units'&&e.data?.operation==='restoreAsset'?'Asset restored':describe(e)}</strong>
        <small>{e.types.map(type=>type.toLowerCase().replaceAll('_',' ')).join(' · ')}{e.previousStatus&&e.data?.status&&e.previousStatus!==e.data.status?' · '+e.previousStatus+' → '+e.data.status:''}</small>
        {e.changes.length>0&&<p>Changed {e.changes.join(', ')} · {e.kind==='quotes'?'Recheck demand, terms, logistics and forecast':e.kind==='procurement_requests'?'Recheck inventory, shipment and delivery':'Reevaluate linked work'}</p>}
        <small>#{e.seq} · {new Date(e.at).toLocaleString()} · {e.actor||'System / existing record'}</small>
        {e.data&&<details><summary>Record snapshot</summary><dl>{Object.entries(e.data).filter(([,v])=>v!=null&&v!=='').map(([k,v])=><div key={k}><dt>{k.replaceAll('_',' ')}</dt><dd>{String(v)}</dd></div>)}</dl></details>}
      </li>)}</ol>
    </article>
  </>;
}
function RadarFocus({ops,focus,setFocus,open,filterTeam}){
  const pairs=ops.flatMap(op=>op.open.map(t=>({op,t})));
  const groups=[
    ['Overdue',({t})=>t.late],
    ['Awaiting approval',({op,t})=>actionState(op,t)==='Awaiting approval'],
    ['Blocked',({t})=>t.blocked],
    ['Ready to act',({op,t})=>!t.blocked&&actionState(op,t)!=='Recommended'&&t.state!=='Reviewed'],
    ['Prepare',({op,t})=>actionState(op,t)==='Recommended'&&t.state!=='Reviewed']
  ];
  const match=groups.find(([name])=>name===focus)?.[1]||(()=>true);
  const selected=pairs.filter(match).filter(x=>!filterTeam||x.t.department===filterTeam)
    .sort((a,b)=>Number(b.t.late)-Number(a.t.late)||Number(b.t.blocked)-Number(a.t.blocked)||(a.t.deadline||'9999').localeCompare(b.t.deadline||'9999'));
  return <>
    <div className="sy-pulses">{groups.map(([name,test])=><button key={name} aria-pressed={name===focus} onClick={()=>setFocus(name===focus?'':name)}>
      <strong>{pairs.filter(x=>test(x)&&(!filterTeam||x.t.department===filterTeam)).length}</strong>{name}
    </button>)}</div>
    <article className="sy-card">
      <div className="sy-line"><h3>{focus||'Next actions'}</h3><small>{selected.length} matching · Select a row to act</small></div>
      {!selected.length&&<p>No outstanding actions in this view.</p>}
      {selected.slice(0,focus?50:4).map(({op,t})=><button key={t.taskId} className="sy-next" onClick={()=>open(op,t.taskId)}>
        <span><strong>{t.department}</strong><small>{op.root.ref} · {op.model}</small></span>
        <span>{t.action}<small>{t.requires.length?'Waiting for '+t.requires.join(', '):t.fact}</small></span>
        <span>{t.late?'Overdue':actionState(op,t)}<small>{t.deadline||t.role}</small></span><ArrowRight/>
      </button>)}
      {selected.length>4&&!focus&&<small>Showing the first four. Choose a category or department to narrow the list.</small>}
    </article>
  </>;
}
export default function Synchrony({company,guest,role,start,focusTask,navigate,canView,ask,employees,loadGuest,saveGuest,refresh,compact}){
  const [journal,setJournal]=useState(blank),cache=useRef(blank),lock=useRef(false);
  const [ready,setReady]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [focus,setFocus]=useState(''),[highlight,setHighlight]=useState(focusTask);
  const [selection,setSelection]=useState(start||''),[filters,setFilters]=useState({});
  const [day,setDay]=useState(date);
  const pref='velora.synchrony.'+company+'.'+role;
  const [team,setTeam]=useState(()=>localStorage.getItem(pref)||'');
  async function sync(command=null){
    if(lock.current||!company)return;
    lock.current=true;setBusy(true);
    try{
      let next;
      if(guest){
        const records=loadGuest();
        const result=command?guestCommand(records,cache.current.revision,command,date()):guestPatch(records);
        if(command||!records.synchrony)saveGuest(result);
        next={revision:result.synchrony.length,events:guestEvents(result,company)};
        if(command&&['lock','settle'].includes(command.kind))refresh();
      }else{
        next=cache.current;
        let more=true;
        while(more){
          const {data,error}=await supabase.rpc('synchrony_sync',{company,since:next.revision,command:next===cache.current?command:null});
          if(error)throw error;
          if(data.more&&data.revision<=next.revision)throw Error('Could not advance the journal.');
          if(data.revision!==next.revision)next=appendBatch(next,data);
          more=data.more;
        }
        if(command&&['lock','settle'].includes(command.kind))refresh();
      }
      if(command)requestDelivery();
      cache.current=next;setJournal(next);setDay(date());setError('');setReady(true);
    }catch(e){setError(e.message||'Unable to refresh. Retry to resume.')}
    finally{setBusy(false);lock.current=false}
  }
  useEffect(()=>{
    sync();
    const tick=setInterval(()=>{if(!document.hidden&&!document.querySelector('.sy form:focus-within')&&!document.querySelector('.sy [name=confirmed]:checked'))sync()},60000);
    return ()=>clearInterval(tick);
  },[company]);
  const model=useMemo(()=>orchestrate(journal.events,day,role),[journal,day,role]);
  const selected=model.operations.find(x=>x.key===selection);
  const list=selection&&!selected?model.operations.filter(x=>[...x.records,...x.candidates].some(r=>r.key===selection)):model.operations;
  const op=selected||(selection&&list.length===1?list[0]:null);
  const submit=(kind,data)=>sync({kind,data,ref:op?.key||'company'});
  const filter=(key,value)=>setFilters({...filters,[key]:value});
  const match=(x,f)=>!f||String(x||'').toLowerCase().includes(f.trim().toLowerCase());
  const visible=list.filter(x=>
    match([x.key,x.model,x.source.customer_name,x.customer?.name,...x.records.flatMap(r=>[r.ref,r.supplier_name])].join(' '),filters.q)
    &&(!filters.minimum||x.pipeline>=Number(filters.minimum))
    &&(!filters.status||filters.status===x.level)&&(!filters.priority||x.priority===filters.priority)
    &&(!filters.date||x.due&&x.due<=filters.date)
    &&(!team||x.rows.some(r=>r.department===team))
    &&(!filters.owner||x.open.some(r=>r.role===filters.owner||employees.some(e=>e.id===r.owner&&e.fullName===filters.owner)))
  );
  const stats=metrics(visible);
  const open=(x,task)=>{setHighlight(task);setSelection(x.key);window.scrollTo(0,0)};
  const retry=<Button disabled={busy} onClick={()=>sync()}><RefreshCw/>Refresh</Button>;
  if(!company)return <p role="status">Waiting for an active company.</p>;
  if(!ready)return <section className="sy sy-card">{error||'Loading enterprise radar…'}{retry}</section>;
  const numbers=<div className="sy-stats">
    {model.financial&&<><div>Pipeline · forecast<strong>{rupees(stats.pipeline)}</strong></div>
      <div>Confirmed orders<strong>{rupees(stats.committed)}</strong></div></>}
    <div>Units to source<strong>{stats.shortage}</strong></div><div>Delayed operations<strong>{stats.delayed}</strong></div>
    <div>Quote to lock · avg<strong>{span(stats.conversionDays)}</strong></div><div>Lock to delivery · avg<strong>{span(stats.deliveryDays)}</strong></div>
  </div>;
  const chooseTeam=<Pick label="Department" items={Object.keys(teams)} value={team} onChange={v=>{setTeam(v);localStorage.setItem(pref,v)}}/>;
  if(compact)return <section className="sy"><div className="sy-line"><h2>Synchrony</h2>{chooseTeam}<Button onClick={()=>navigate('Synchrony')}>Enterprise Radar</Button></div>{error||null}{numbers}</section>;
  return <section className="sy">
    <div className="sy-line"><p className="eyebrow">Synchrony / {guest?'Guest workspace':'Company'} / Revision {journal.revision}</p>{retry}</div>
    {error&&<p role="alert" className="app-message error">{error} · Last loaded data shown. Refresh before acting.</p>}
    <fieldset disabled={busy||!!error}>
    {op?<Journey key={op.key+':'+journal.revision} {...{op,submit,model,employees,navigate,canView,ask,guest}} focusTask={highlight} revision={journal.revision} back={()=>setSelection('')}/>:<>
      <div className="sy-line sy-heading"><h2><Network/> Enterprise Radar</h2><small>{visible.length} operations · {day} UTC</small></div>
      {selection&&<Button onClick={()=>setSelection('')}>Clear record filter · {selection}</Button>}
      <RadarFocus ops={visible} focus={focus} setFocus={setFocus} open={open} filterTeam={team}/>
      <details className="sy-card"><summary>Pipeline, commitments & cycle times</summary>{numbers}</details>
      <div className="sy-grid sy-card sy-filters">
        <label>Search<input placeholder="ID, model, customer or supplier" value={filters.q||''} onChange={e=>filter('q',e.target.value)}/></label>
        {model.financial&&<label>Minimum forecast (₹)<input type="number" min="0" placeholder="Any value" value={filters.minimum||''} onChange={e=>filter('minimum',e.target.value)}/></label>}
        {chooseTeam}
        <Pick label="Status" items={list.map(x=>x.level)} value={filters.status} onChange={v=>filter('status',v)}/>
        <Pick label="Priority" items={list.map(x=>x.priority)} value={filters.priority} onChange={v=>filter('priority',v)}/>
        <Pick label="Owner" items={[...Object.values(teams),...employees.map(x=>x.fullName)]} value={filters.owner} onChange={v=>filter('owner',v)}/>
        <label>Due by<input type="date" value={filters.date||''} onChange={e=>filter('date',e.target.value)}/></label>
      </div>
      <article className="sy-card">
        {!visible.length&&<p>No matching journeys. Check filters or create a source record in Quotes, Orders, Procurement or Shipments.</p>}
        {visible.map(x=><button key={x.key} className="sy-row" onClick={()=>open(x)}>
          <span><strong>{x.model}</strong><small>{x.root.ref} · {x.source.customer_name||x.source.supplier_name||modules[x.root.kind]}</small></span>
          <span>{x.level}<small>{x.priority} · {x.due||'No date'}</small></span>
          <span>{x.shortage?x.shortage+' short':x.open.length+' actions'}<small>{x.open.filter(r=>r.blocked).length} blocked</small></span>
          <ArrowRight/>
        </button>)}
      </article>
      {model.admin&&<><Plan key={journal.revision} model={model} submit={submit}/><Rules key={"rules"+journal.revision} model={model} submit={submit}/></>}
    </>}
    </fieldset>
  </section>;
}

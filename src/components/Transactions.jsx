import {Snapshot,useTax} from './TaxLines';
import {invoiceItems} from '../services/taxonomy.mjs';
import React,{useEffect,useRef,useState} from 'react';
import {Plus,RefreshCw,Printer,ArrowLeft} from 'lucide-react';
import Button from './Button';
import { FinanceTable as Sheet } from './FinanceTable';
import {supabase} from '../supabaseClient';
import {money,csv} from '../services/books.mjs';
import {requestDelivery} from './ActionNotifications';
import './accounting.css';
import './transactions.css';

const kinds=['Sale','Purchase','Receipt','Payment','Credit note','Debit note','Sales return','Purchase return','Contra','Adjustment'];
const states=['Draft','Pending Approval','Approved','Posted','Reversed','Cancelled'];
const label=k=>({Sale:'Sales invoice',Purchase:'Purchase invoice'}[k]||k);
const today=()=>new Date().toLocaleDateString('sv-SE');
const item=()=>({name:'',unit:'Unit',qty:'1',price:'',discount:'0',rate:'0',stock:''});
const fresh=(kind,extra={})=>({kind,dated:today(),party:'',branch:'MAIN',reference:'',memo:'',basis:'Credit',cash:'1111',mode:'Cash',
  items:[item()],discount:'0',charges:'0',eligible:'no',documents:[],allocations:[],tax:'0',amount:'0',line:'0',...extra});
const customer=k=>['Sale','Receipt','Sales return','Credit note'].includes(k);
const options=rows=>rows.map(x=>typeof x==='string'?<option key={x}>{x}</option>:<option key={x[0]} value={x[0]}>{x[1]}</option>);
const formData=e=>Object.fromEntries(new FormData(e.currentTarget));
function Field({title,choices,value,onChange,optional=false,...props}){
 const shared={value:value??'',onChange:e=>onChange(e.target.value),required:!optional,'aria-label':title,...props};
 return <label>{title}{choices?<select {...shared}><option value="">{optional?'Any / none':'Choose'}</option>{options(choices)}</select>:<input {...shared}/>}</label>
}
function Paper({v,setup}){
 const f=v.form,c=v.calc;
 return <article className="bk-panel tx-paper">
   <div className="bk-line"><div><p className="eyebrow">{setup.company} · {v.branch}</p><h2>{f.funding?.startsWith('Refund ')?'Refund · ':''}{label(v.kind)}</h2></div>
     <strong>{v.number||'Preview'} · {v.state||'Unposted'}</strong></div>
   <div className="bk-line"><strong>{c.name}</strong><span>{v.dated||f.dated} · Ref {f.reference}</span>
     {c.due&&<span>Due {c.due}</span>}{f.terms&&<span>{f.terms}</span>}{f.mode&&(f.basis==='Cash'||['Receipt','Payment'].includes(f.kind))&&!f.original&&<span>{f.mode}</span>}</div>
   {c.taxonomy&&<Snapshot doc={c.taxonomy}/>}
   {!c.taxonomy&&!!c.items.length&&<Sheet headers={['Description','Qty','Unit','Price','Discount','Net','Rate','Tax']}>
    {c.items.map((l,i)=><tr key={i}><td>{l.name}{l.stock&&<small>{l.stock}</small>}</td><td className="numeric">{l.qty}</td><td>{l.unit}</td><td className="numeric">{money(l.price)}</td><td className="numeric">{money(l.discount)}</td><td className="numeric">{money(l.net)}</td><td className="numeric">{l.rate}%</td><td className="numeric">{money(l.tax)}</td></tr>)}
   </Sheet>}
   <div className="bk-line">{!!c.items.length&&<><span>Net {money(c.net)}</span><span>Tax {money(c.tax)}</span><span>Charges {money(f.charges||'0')}</span></>}
     <h3>Total {money(c.total)}</h3></div>
   <p>{f.memo}</p><small>INR · Commercial record · No electronic filing or authorisation</small>
 </article>
}
function Allocation({f,patch,rpc,fail}){
 const [rows,setRows]=useState([]),[page,setPage]=useState(0),[search,query]=useState('');
 const payment=['Payment','Receipt'].includes(f.kind);
 const kind=f.advance?f.kind:customer(f.kind)?'Sale':'Purchase';
 useEffect(()=>{
  let stop=false;
  setRows([]);
  if(f.party)rpc({op:'list',kind,party:f.party,side:customer(kind)?'Customer':'Supplier',state:'Posted',branch:f.branch,search,offset:50*page,open:payment?'yes':''})
    .then(r=>{if(!stop)setRows(r)}).catch(fail);
  return ()=>{stop=true};
 },[f.party,kind,page,search,f.branch]);
 return <section className="bk-panel"><h3>{f.advance?'Select advance':payment?'Allocate to invoices':'Original invoice'}</h3>
  <div className="bk-line"><input aria-label="Find invoice" placeholder="Find number or reference" value={search} onChange={e=>{query(e.target.value);setPage(0)}}/>
   <Button type="button" disabled={!page} onClick={()=>setPage(page-1)}>Previous</Button>
   <Button type="button" disabled={rows.length<=50} onClick={()=>setPage(page+1)}>Next</Button></div>
  {!rows.length&&<small>No matching records.</small>}
  {rows.slice(0,50).map(v=><div key={v.id} className="bk-line"><span>{v.number} · {v.dated} · {money(v.remaining??v.total)}</span>
   {payment&&!f.advance?<Field optional title={'Apply '+v.number} inputMode="decimal" value={f.allocations.find(x=>x.invoice===v.id)?.amount||''}
     onChange={amount=>patch({allocations:[...f.allocations.filter(x=>x.invoice!==v.id),...(amount?[{invoice:v.id,amount}]:[])]})}/>:
     <Button type="button" onClick={()=>patch({original:v.id,line:'0'})}>{f.original===v.id?'Selected':'Select'}</Button>}
  </div>)}
  {payment&&!f.advance&&<small>{f.allocations.length} bills selected. Unallocated money becomes an advance.</small>}
 </section>
}
function Editor({initial,setup,context,rpc,fail,submit,back}){
 const [f,set]=useState(initial.form),[preview,show]=useState(null),[po,setPo]=useState([]),[original,load]=useState(null);
 const {customers,suppliers,vehicles,orders,requests,documents}=context;
 const k=f.kind,sale=customer(k),invoice=['Sale','Purchase'].includes(k),payment=['Receipt','Payment'].includes(k);
 const adj=k.endsWith('return')||k.endsWith('note'),manual=!invoice&&!payment&&!adj;
 const generation=useRef(0);
 const patch=change=>{generation.current++;set(old=>({...old,...change}));show(null)};
 const field=(key,title,choices,props={})=><Field {...{title,choices}} value={f[key]} onChange={v=>patch({[key]:v})} {...props}/>;
 const amount=(key,title)=>field(key,title,null,{inputMode:'decimal'});
 const ledgers=setup.accounts.filter(a=>a.cash).map(a=>[a.code,a.code+' · '+a.name]);
  const {call}=useTax();
  const [inherited,inherit]=useState(null);
  const purchaseOrder=invoice&&!sale&&po.find(p=>'PO/'+p.id===f.source);
  const source=invoice&&(sale?orders.find(o=>o.id===f.source):requests.find(r=>purchaseOrder?.request_id?
    r.requestId===purchaseOrder.request_id:r.procurementId===(purchaseOrder?.procurement_id||f.source)));
  const link=source?.taxData||purchaseOrder?.tax_data;
  const received=link?.id&&source?.inventoryIds;
  useEffect(()=>{
    let active=true;
    inherit(null);
    if(link?.id)call({op:'document',...link}).then(doc=>{
      if(!active)return;
      inherit(doc);
      const items=invoiceItems(doc).map((line,i)=>({...line,stock:initial.id?initial.form.items[i]?.stock||'':''}));
      patch({items,party:doc.context.party,branch:doc.branch,discount:'0',charges:'0'});
    }).catch(e=>{if(active)fail(e)});
    return ()=>{active=false};
  },[call,link?.id]);
 const cash=payment&&(!f.original||f.funding?.startsWith('Refund '))||invoice&&f.basis==='Cash';
 useEffect(()=>{
   let stale=false;
   if(k==='Purchase'&&f.party)rpc({op:'orders',party:f.party}).then(rows=>{if(!stale)setPo(rows)}).catch(fail);
   if(adj&&f.original)rpc({op:'detail',id:f.original}).then(r=>{if(!stale)load(r)}).catch(fail);
   return ()=>{stale=true};
 },[k,f.party,f.original]);
 const sources=sale?orders.map(o=>[o.id,o.orderNumber+' · '+o.customerName]):
    [...requests.map(r=>[r.procurementId,r.procurementId+' · '+r.supplierName]),...po.map(p=>['PO/'+p.id,p.procurement_number+' · '+p.status])];
 const selectSource=id=>{
   const o=orders.find(x=>x.id===id),r=requests.find(x=>x.procurementId===id),p=po.find(x=>'PO/'+x.id===id);
   const data=sale?o:r||p;
   if(!data)return patch({source:id});
   const matches=customers.filter(x=>x.name===o?.customerName);
   const price=sale?(Number(o.sellingPrice)/Math.max(1,o.quantity)).toFixed(2):String(r?.unitBuyPrice||p?.price||'');
   patch({source:id,party:sale?(matches.length===1?matches[0].id:f.party):r?.supplierId||p?.supplier_id||f.party,
     items:[{...item(),qty:String(data.quantity),price,name:sale?o.vehicle:r?[r.vehicleBrand,r.vehicleModel].join(' '):p.item_name}]});
 };
 return <form className="bk-panel" onSubmit={async e=>{e.preventDefault();show(null);const ticket=++generation.current;try{const quote=await rpc({op:'preview',form:f});if(ticket===generation.current)show(quote)}catch(err){if(ticket===generation.current)fail(err)}}}>
  <div className="bk-line"><h3>{initial.id?'Edit':'New'} {label(k)}</h3><Button type="button" onClick={back}>Discard</Button></div>
  <div className="bk-fields">
   {field('branch','Branch',[...new Set(['MAIN',...setup.series.map(s=>s.branch)])],{disabled:!!initial.id||!setup.admin,onChange:branch=>patch({branch,allocations:[],original:''})})}
   {field('dated','Voucher date',null,{type:'date'})}
   {field('reference',k==='Purchase'?'Supplier invoice reference':'Reference',null,{maxLength:100})}
   {!manual&&field('party',sale?'Customer':'Supplier',sale?customers.map(x=>[x.id,x.name+' · '+x.id]):suppliers.map(x=>[x.id,x.supplierName]),{
    onChange:party=>{load(null);setPo([]);patch({party,source:'',allocations:[],original:''})}})}
   {invoice&&<>
     {field('source',sale?'Sales order':'Request or purchase order',sources,{optional:true,onChange:selectSource})}
     {field('basis','Settlement',['Credit','Cash'])}
     {f.basis==='Credit'&&field('due','Due date',null,{type:'date',optional:true})}
     {field('terms','Payment terms',null,{optional:true})}
   </>}
   {(payment||manual||k.endsWith('note'))&&amount('amount','Amount')}
   {payment&&field('funding','Funding',['New money','Apply advance','Refund advance',...(f.funding==='Refund credit'?['Refund credit']:[])],{value:f.funding||'New money',onChange:funding=>patch({funding,original:'',allocations:[]})})}
   {cash&&f.funding!=='Apply advance'&&<>{field('cash','Cash or bank',ledgers)}{field('mode','Payment mode',setup.modes.split(','))}</>}
   {(cash||manual)&&<>{field('valueDate','Value date',null,{optional:true,type:'date'})}
     {field('activity','Bank activity',['Deposit','Withdrawal','Bank charge','Interest received','Interest paid','Cheque','Cheque deposit','Cheque return','Standing instruction','Other'],{optional:true})}</>}
   {manual&&['debit','credit'].map(key=><React.Fragment key={key}>{field(key,key==='debit'?'Debit account':'Credit account',k==='Contra'?ledgers:setup.accounts.map(a=>[a.code,a.code+' · '+a.name]))}</React.Fragment>)}
  </div>
  {invoice&&<>
    {link?.id?<Snapshot doc={inherited}/>:<small>Choose Inventory for stock. Leave it empty for services or expenses. Prices exclude tax. Discounts are INR amounts. Charges are separate and untaxed. Stock uses standard unit cost. Receive linked goods in Procurement before billing.</small>}
   {f.items.map((x,i)=>{
     const change=data=>patch({items:f.items.map((l,n)=>n===i?{...l,...data}:l)});
     return <div className="bk-panel" key={i}><div className="bk-fields">
       {received?.length?<small>Received inventory · {received.join(', ')}</small>:inherited?.lines[i]?.type!=='Service'&&<Field title={'Inventory '+(i+1)} value={x.stock} choices={vehicles.map(v=>[v.id,v.id+' · '+v.brand+' '+v.model])} optional onChange={stock=>{
         const v=vehicles.find(v=>v.id===stock);
          change(v&&!link?.id?{stock,name:v.brand+' '+v.model,unit:'Unit',price:x.price||String((sale?v.sellingPrice:v.purchasePrice)||'')}:{stock});
       }}/>}
        {link?.id?<strong>{x.name} × {x.qty}</strong>:Object.entries({name:'Description',qty:'Quantity',unit:'Unit',price:'Unit price',discount:'Line discount',rate:'Tax %'}).map(([key,title])=>
        <Field key={key} title={title+' '+(i+1)} value={x[key]} onChange={v=>change({[key]:v})}/>)}
        {!link?.id&&<Button type="button" disabled={f.items.length===1} onClick={()=>patch({items:f.items.filter((_,n)=>n!==i)})}>Remove line</Button>}
     </div></div>
   })}
   <div className="bk-fields">
      {!link?.id&&<><Button type="button" disabled={f.items.length>=40} onClick={()=>patch({items:[...f.items,item()]})}><Plus/>Add item</Button>
      {amount('discount','Invoice discount')}{amount('charges','Freight and charges')}</>}
     {!sale&&field('eligible','Eligible input tax',['no','yes'])}
   </div>
  </>}
  {payment&&['Apply advance','Refund advance'].includes(f.funding)&&<Allocation f={{...f,advance:true}} {...{patch,rpc,fail}}/>}
  {f.funding==='Refund credit'&&<small>Credit refund for invoice {f.original}. To change the original, start from its outstanding credit.</small>}
  {(payment&&!f.funding?.startsWith('Refund ')||adj)&&<Allocation {...{f,patch,rpc,fail}}/>}
  {adj&&original&&<div className="bk-fields">
    {field('line','Original line',original.calc.items.map((l,i)=>[String(i),l.name+' · '+l.qty+' '+l.unit+' · '+money(l.net)]))}
    {k.endsWith('return')?amount('qty','Return quantity'):amount('tax','Tax adjustment')}
  </div>}
  {field('memo','Narration',null,{maxLength:400})}
  {field('notes','Internal notes',null,{maxLength:2000,optional:true})}
  {!!documents.length&&<label>Supporting documents · Document Vault<select multiple value={f.documents} onChange={e=>patch({documents:[...e.target.selectedOptions].map(o=>o.value)})}>{options(documents.map(doc=>[doc.id,doc.fileName]))}</select></label>}
  <Button type="submit" disabled={!!((adj||['Apply advance','Refund advance'].includes(f.funding))&&!f.original)}>Calculate preview</Button>
  {preview&&<><Paper setup={setup} v={{form:f,calc:preview,branch:f.branch,kind:k}}/>
    {preview.warning&&<strong>{preview.warning}</strong>}
    <Button type="button" variant="primary" onClick={()=>submit(f)}>{initial.id?'Save changes':'Save voucher draft'}</Button></>}
 </form>
}

function Details({v,setup,run,context,edit,open,journal}){
 const pending=['Draft','Approved','Pending Approval'].includes(v.state);
 const action=(op,title)=> <Button onClick={()=>run(op,{id:v.id,version:v.version},title)}>{title}</Button>;
 const approval=v.required||setup.approval;
 return <>
  <Paper v={v} setup={setup}/>
  <div className="bk-line">
    <Button onClick={()=>window.print()}><Printer/>Print voucher</Button>
    {v.journal&&<Button onClick={()=>journal(v.journal)}>View journal</Button>}
    {v.remaining!=null&&['Sale','Purchase','Payment','Receipt'].includes(v.kind)&&<strong>{['Sale','Purchase'].includes(v.kind)?'Balance':'Unallocated'} {money(v.remaining)}</strong>}
    {v.form.source&&<span>Source · {v.form.source}</span>}
  </div>
  {v.form.original&&!v.journal&&<Button onClick={()=>open(v.form.original)}>Original transaction</Button>}
  {v.calc.warning&&<p role="status">{v.calc.warning}</p>}
  <Sheet headers={['Ledger','Debit','Credit']}>{v.calc.lines.map(l=><tr key={l.code}><td>{l.code} · {setup.accounts.find(a=>a.code===l.code)?.name}</td><td className="numeric">{money(l.debit)}</td><td className="numeric">{money(l.credit)}</td></tr>)}</Sheet>
  {v.form.notes&&<p>Internal · {v.form.notes}</p>}
  {v.form.documents?.map(id=>{
    const doc=context.documents.find(d=>d.id===id);
    return doc?<Button key={id} onClick={()=>context.openDocument(doc)}>View {doc.fileName}</Button>:<small key={id}>Attachment unavailable · {id}</small>
  })}
  {v.related.map(x=><Button key={x.id} onClick={()=>open(x.id)}>{x.number} · {x.dated} · {x.state} · {money(x.amount)}</Button>)}
  {!v.journal&&v.form.allocations?.map(x=><Button key={x.invoice} onClick={()=>open(x.invoice)}>Allocation · {x.invoice} · {money(x.amount)}</Button>)}
  {(setup.admin||v.branch==='MAIN')&&<div className="bk-line">
   {v.state==='Draft'&&<>
     {!v.undo&&(setup.admin||v.maker===setup.user)&&<Button onClick={()=>edit({...v,form:{...fresh(v.kind),...v.form}})}>Edit draft</Button>}
     {action('submit','Submit for approval')}
   </>}
   {v.state==='Pending Approval'&&setup.admin&&v.maker!==setup.user&&action('approve','Approve voucher')}
   {(v.state==='Approved'||(v.state==='Draft'&&!approval))&&action('post','Post voucher')}
   {pending&&(setup.admin||v.maker===setup.user)&&<form className="bk-line" onSubmit={e=>{
     e.preventDefault();const op=e.nativeEvent.submitter.value;run(op,{id:v.id,version:v.version,...formData(e)},op==='cancel'?'Cancel voucher':'Return to draft');
   }}>
     <input name="reason" aria-label="Decision reason" placeholder="Decision reason" required maxLength={240}/>
     {setup.admin&&v.state==='Pending Approval'&&<Button type="submit" value="reject">Return to draft</Button>}
     <Button type="submit" variant="destructive" value="cancel">Cancel voucher</Button>
   </form>}
   {setup.admin&&v.state==='Posted'&&!v.undo&&<form className="bk-line" onSubmit={e=>{e.preventDefault();run('reverse',{id:v.id,version:v.version,...formData(e)},'Create reversal draft')}}>
     <input type="date" aria-label="Reversal date" name="dated" min={v.dated} defaultValue={today()} required/>
     <input name="reason" aria-label="Reversal reason" placeholder="Reversal reason" maxLength={240} required/>
     <Button type="submit">Create reversal draft</Button></form>}
  </div>}
  <article className="bk-panel"><h3>Voucher history</h3>{v.history.map((e,i)=><details key={i}><summary>{new Date(e.at).toLocaleString()} · {e.action} · v{e.version}</summary>
    <small>{e.actor} · {e.reason}</small>{e.form&&<pre>{JSON.stringify(e.form,null,2)}</pre>}</details>)}</article>
 </>
}
function Settings({setup,context,run}){
 const save=op=>e=>{e.preventDefault();run(op,formData(e),'Save '+op)};
 return <details className="bk-panel"><summary>Transaction settings</summary>
  <form className="bk-fields" onSubmit={save('settings')}>
    <label>Price tolerance %<input name="tolerance" defaultValue={setup.tolerance} required/></label>
    <label>Credit limit policy<select name="policy" defaultValue={setup.policy}>{options(['Warn','Approve','Block'])}</select></label>
    <label>Payment modes, comma separated<input name="modes" defaultValue={setup.modes} required/></label>
    <Button type="submit">Save settings</Button>
  </form>
  <form className="bk-fields" onSubmit={save('series')}>
    <label>Branch code<input name="branch" required defaultValue="MAIN"/></label>
    <label>Type<select name="kind">{options([...kinds,'Reversal'])}</select></label>
    <label>Prefix<input name="prefix" required maxLength={12}/></label>
    <Button type="submit">Save series</Button>
  </form>
  <small>{setup.series.map(s=>s.branch+' / '+s.kind+' · '+s.prefix).join(' · ')}</small>
  <form className="bk-fields" onSubmit={save('terms')}>
    <label>Supplier<select name="supplier" required>{options(context.suppliers.map(s=>[s.id,s.supplierName]))}</select></label>
    <label>Credit days<input name="days" type="number" min="0" max="365" required/></label>
    <label>Credit limit<input name="limit" inputMode="decimal"/></label>
    <Button type="submit">Save supplier terms</Button>
  </form>
 </details>
}
export default function Transactions({company,guest,context,confirm,exportCsv,start,journal}){
 const choice=useRef(null);
 const [setup,init]=useState(null),[revision,bump]=useState(0),[filter,change]=useState(start?.filter||{}),[page,setPage]=useState(0);
 const [id,open]=useState(start?.id||''),[detail,view]=useState(null),[editor,edit]=useState(start?.form?{form:fresh(start.form.kind,start.form)}:null);
 const [rows,show]=useState(null),[summary,stats]=useState(null),[error,setError]=useState(''),[busy,wait]=useState(false);
 const retry=useRef(),lock=useRef(false);
 async function rpc(command){
   const {data,error}=await supabase.rpc('finance_transactions',{company,command});
   if(error)throw error;
   return data;
 }
 function fail(e){
   if(/access denied/i.test(e.message))init(null);
   setError(e.code==='23505'?'A matching voucher, series number, source or reversal already exists. Check the register.':e.message||'Unable to load transactions.');
   window.scrollTo(0,0);
 }
 useEffect(()=>{
   if(!company||guest)return;
   let stale=false;
   rpc({op:'setup'}).then(data=>{if(!stale)init(data)}).catch(e=>{if(!stale)fail(e)});
   return ()=>{stale=true};
 },[company,revision,guest]);
 useEffect(()=>{
   if(!setup?.years||editor)return;
   let stale=false;view(null);show(null);setError('');
   if(id)rpc({op:'detail',id}).then(v=>{if(!stale)view(v)}).catch(e=>{if(!stale)fail(e)});
   else {
     const timer=setTimeout(()=>rpc({op:'list',...filter,offset:page*50}).then(r=>{if(!stale)show(r)}).catch(e=>{if(!stale)fail(e)}),180);
     return ()=>{clearTimeout(timer);stale=true};
   }
   return ()=>{stale=true};
 },[setup,id,filter,page,editor]);
 useEffect(()=>{
   if(!setup?.years)return;
   let stale=false;stats(null);
   rpc({op:'summary',side:filter.side,party:filter.party}).then(r=>{if(!stale)stats(r)}).catch(e=>{if(!stale)fail(e)});
   return ()=>{stale=true};
 },[setup,filter.party,filter.side]);
 function go(key=''){setError('');edit(null);view(null);open(key);window.scrollTo(0,0)}
 async function run(op,params,title){
   if(lock.current)return;
   lock.current=true;wait(true);setError('');
   try{
     if(title&&!await confirm({title:title+'?',message:detail?detail.number+' · '+money(detail.total)+' · '+detail.reference:'Apply these settings to the company?',confirmLabel:'Confirm'}))return;
     const key=JSON.stringify([op,params]);
     if(retry.current?.key!==key)retry.current={key,token:crypto.randomUUID()};
     const response=await rpc({op,...params,token:retry.current.token});
     retry.current=null;
     go(response.voucher||'');bump(x=>x+1);requestDelivery();
     if(op==='post')context.refresh();
   }catch(e){fail(e)}finally{wait(false);lock.current=false}
 }
 if(guest)return <p>Sign in with accounting access to create company vouchers.</p>;
 const update=data=>{change({...filter,...data});setPage(0)};
 const field=(key,title,choices,type)=> <Field optional {...{title,choices,type}} value={filter[key]} onChange={v=>update({[key]:v})}/>;
 return <section className="bk tx">
  <div className="bk-line"><div><p className="eyebrow">Finance / Transactions · INR</p><h2>{setup?.company||'Transaction centre'}</h2></div>
   {(id||editor)&&<Button onClick={()=>go()}><ArrowLeft/>All vouchers</Button>}
   <Button disabled={busy} onClick={()=>{setError('');bump(x=>x+1)}}><RefreshCw/>Refresh</Button>
  </div>
  {error&&<p role="alert" className="app-message error">{error}</p>}
  {setup&&!setup.years&&<p>Open the first financial year under Accounting to start.</p>}
  {setup?.years&&<fieldset disabled={busy}>
   {editor?<Editor initial={editor} {...{setup,context,rpc,fail}} back={()=>go(editor.id||'')} submit={form=>run(editor.id?'edit':'save',{form,id:editor.id,version:editor.version})}/>:
    id?(detail&&<Details v={detail} {...{setup,context,edit,journal,run}} open={go}/>):<>
    <div className="bk-line"><select aria-label="New voucher type" defaultValue="Sale" id="tx-kind" ref={choice}>{options([...kinds,'Journal','Opening'].map(k=>[k,label(k)]))}</select>
      <Button variant="primary" onClick={()=>{
       const kind=choice.current.value;
       if(['Journal','Opening'].includes(kind))journal('',kind);
       else edit({form:fresh(kind,{party:filter.side===(customer(kind)?'Customer':'Supplier')?filter.party||'':''})});
      }}><Plus/>New voucher</Button>
    </div>
    <div className="bk-fields">
      <Field optional title="Party type" choices={['Customer','Supplier']} value={filter.side} onChange={side=>update({side,party:''})}/>
      {filter.side&&field('party','Party',filter.side==='Customer'?context.customers.map(x=>[x.id,x.name]):context.suppliers.map(x=>[x.id,x.supplierName]))}
    </div>
    {summary&&<>
      <small>All-time posted totals · {filter.party?'Selected party':'Whole company'} · Negative balances indicate credits. Pending approvals are unposted.</small>
      {summary.terms&&<small>Credit days {summary.terms.days??'unset'} · Limit {summary.terms.limit?money(summary.terms.limit):'unset'}</small>}
      <div className="bk-fields bk-metrics">{Object.entries(summary).filter(([key])=>key!=='terms').map(([key,value])=><div key={key} className="bk-panel"><small>{key}</small><strong>{typeof value==='number'?value:money(value)}</strong></div>)}</div>
    </>}
    <div className="bk-fields">
      {field('search','Search vouchers')}{field('kind','Voucher type',[...kinds,'Journal','Opening','Reversal'])}{field('state','Status',states)}
      {field('fy','Financial year',setup.years.map(y=>y.starts))}{field('branch','Branch',[...new Set(['MAIN',...setup.series.map(s=>s.branch)])])}
      {field('from','From',null,'date')}{field('to','Through',null,'date')}{field('min','Minimum amount',null,'number')}{field('max','Maximum amount',null,'number')}
      {field('sort','Order',['Oldest','Largest'])}
      <Button onClick={()=>{change({});setPage(0)}}>Clear filters</Button>
    </div>
    {rows?.length?<Sheet headers={['Voucher','Date','Type','Party','Reference','Status','Total','Remaining','Due']}>
      {rows.slice(0,50).map(row=><tr key={row.id}><td><Button size="sm" onClick={()=>row.id===row.journal?journal(row.id):go(row.id)}>{row.number}</Button></td>
      <td>{row.dated}</td><td>{row.kind}</td><td>{row.name}</td><td>{row.reference}</td><td>{row.state}</td><td className="numeric">{money(row.total)}</td><td className="numeric">{row.remaining==null?'—':money(row.remaining)}</td><td>{row.due}</td></tr>)}
    </Sheet>:rows&&<p>No matching vouchers.</p>}
    <div className="bk-line"><Button disabled={!page} onClick={()=>setPage(page-1)}>Previous</Button><span>Page {page+1}</span>
      <Button disabled={!rows||rows.length<=50} onClick={()=>setPage(page+1)}>Next</Button>
      <Button disabled={!rows?.length} onClick={()=>csv('vouchers',rows.slice(0,50),exportCsv)}>Export page CSV</Button>
    </div>
    {setup.admin&&<Settings {...{setup,context,run}}/>}
   </>}
  </fieldset>}
 </section>;
}

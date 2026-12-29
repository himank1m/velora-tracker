import React,{useEffect,useState} from 'react';
import {ArrowLeft,RefreshCw,Printer,Download} from 'lucide-react';
import Button from './Button';
import {supabase} from '../supabaseClient';
import {money,csv,paise} from '../services/books.mjs';
import {columns,parseStatement,preview} from '../services/treasury.mjs';
import {requestDelivery} from './ActionNotifications';
import './accounting.css';
import './treasury.css';

const today=()=>new Date().toLocaleDateString('sv-SE');
const values=e=>Object.fromEntries(new FormData(e.currentTarget));
const actions=['Deposit','Withdrawal','Bank charge','Interest received','Interest paid','Cheque','Cheque deposit','Cheque return','Standing instruction','Other','Contra'];
const currency=new Set('difference books statement billed paid outstanding overdue not_due unallocated limit available total change balance adjusted advance movement amount debit credit opening closing book linked incoming outgoing transfers ceiling original'.split(' '));
const display=(k,v)=>v==null||v===''?'—':currency.has(k)?money(v):String(v);
const title=k=>k.replaceAll('_',' ').replace(/^./,x=>x.toUpperCase());
function Input({name,label=title(name),list,value,required=false,...props}){
 const common={name,defaultValue:value??'',required,...props};
 return <label>{label}{list?<select {...common}>{!required&&<option value="">Any / none</option>}
 {list.map(v=>Array.isArray(v)?<option key={v[0]} value={v[0]}>{v[1]}</option>:<option key={v}>{v}</option>)}</select>:<input {...common}/>}</label>
}
function Metrics({items}){
 return <div className="bk-fields bk-metrics">{Object.entries(items).map(([k,v])=><div className="bk-panel" key={k}><small>{k}</small><strong>{v??'—'}</strong></div>)}</div>
}
const columnStyle=k=>currency.has(k)||['days','late','terms','average_days','use_pct','row_no','pending'].includes(k)?'numeric':undefined;
function Grid({rows=[],fields,render}){
 return rows.length?<div className="table-shell" tabIndex={0}><table><thead><tr>{render&&<th>Review</th>}{fields.map(k=><th key={k} scope="col" className={columnStyle(k)}>{title(k)}</th>)}</tr></thead>
 <tbody>{rows.map((r,i)=><tr key={i}>{render&&<td><div className="bk-line">{render(r)}</div></td>}{fields.map(k=><td key={k} className={columnStyle(k)}>{display(k,r[k])}</td>)}</tr>)}</tbody></table></div>:<small>No matching records.</small>
}
function Report({data,fields,render,name,exportCsv,offset=0,page}){
 const rows=(data||[]).slice(0,50),keys=fields.split(' ');
 return <section className="bk-panel tr-report"><div className="bk-line"><div><h3>{name}</h3><small>Page {offset/50+1} · INR</small></div>
 <Button disabled={!rows.length} onClick={()=>csv(name.replace(/[^a-z0-9]/gi,'-'),rows.map(r=>Object.fromEntries(keys.map(k=>[k,r[k]??'']))),exportCsv)}><Download/>CSV page</Button>
 <Button onClick={()=>window.print()}><Printer/>Print / PDF</Button>
 {page&&<><Button disabled={!offset} onClick={()=>page(offset-50)}>Previous</Button><Button disabled={!(data?.length>50)} onClick={()=>page(offset+50)}>Next</Button></>}</div>
 <Grid {...{rows,render,fields:keys}}/></section>
}
function Policy({setup:s,write}){
 return <details className="bk-panel"><summary>Ageing, matching and cash alerts</summary>
 <form className="bk-fields" onSubmit={e=>{e.preventDefault();write('policy',values(e))}}>
 {['first','second','third','tolerance','stale','large'].map((name,i)=><Input key={name} name={name} required={i<5}
 label={['First cut-off','Second cut-off','Third cut-off','Match tolerance (days)','Unresolved age (days)','Large receivable (INR)'][i]}
 type="number" step={i===5?'0.01':'1'} value={[...s.bands,s.tolerance,s.stale,s.large][i]}/>)}
 <Button type="submit">Update policy</Button></form></details>
}
function Capital({data,setup,write,go}){
 const {parties,...totals}=data;
 return <>
 <div className="bk-line"><div><h3>Working capital</h3></div><Button onClick={()=>go('Cash')}>Cash book</Button><Button onClick={()=>go('Banking')}>Bank book</Button></div>
 <Metrics items={Object.fromEntries(Object.entries(totals).map(([k,v])=>[k,typeof v==='string'?money(v):v]))}/>
 <div className="bk-fields bk-parties">{['Customer','Supplier'].map((side,i)=>{
 const p=parties?.[side]||{},tab=i?'Payables':'Receivables';
 return <section className="bk-panel" key={side}><div className="bk-line"><div><h3>{tab}</h3></div><Button onClick={()=>go(tab)}>Open {tab.toLowerCase()}</Button></div>
 <Metrics items={Object.fromEntries(Object.entries(p).map(([k,v])=>[k==='Days'?(i?'DPO':'DSO'):k,typeof v==='string'?money(v):v]))}/>
 {!parties?.[side]&&<small>No posted activity.</small>}</section>
 })}</div>
 <small>Book balances include posted journals. Days use 90-day credit activity. A dash indicates insufficient history. Bank clearance reflects the current review status.</small>
 {setup.admin&&<Policy {...{setup,write}}/>}</>
}
function Plan({invoice:v,setup,write,history,back,page,offset,exportCsv}){
 const supplier=v.side==='Supplier';
 return <section className="bk-panel">
 <div className="bk-line"><Button onClick={back}><ArrowLeft/>Invoices</Button><h3>{v.name} · {v.number} · {money(v.balance)}</h3></div>
 <p>Notes and recommendations never change posted balances or send payments.</p>
 <form className="bk-fields" onSubmit={e=>{e.preventDefault();write('plan',{...values(e),invoice:v.id,latest:history?.[0]?.id})}}>
 <Input name="status" required list={supplier?['Recommended','Disputed','On hold']:['Follow-up required','Promise to pay','Partially collected','Not contacted','Overdue','Disputed','Escalated']}/>
 <Input name="priority" required list={['Normal','High','Urgent']}/>
 <Input name="expected" type="date" label={supplier?'Suggested payment date':'Expected payment'}/>
 <Input name="follow" type="date" label="Follow-up"/>
 <Input name="employee" list={(setup.people||[]).map(p=>[p.id,p.name])}/>
 <Input name="note" maxLength="1000" required/><Button disabled={!!offset} type="submit">Record {supplier?'recommendation':'follow-up'}</Button>
 </form>
 {!offset&&setup.admin&&history?.[0]?.status==='Recommended'&&history[0].actor!==setup.user&&
 <Button onClick={()=>write('approvePlan',{invoice:v.id,latest:history[0].id})}>Approve recommendation</Button>}
 <Report name="Follow-up history" data={history} fields="stamp actor status priority employee expected follow note" {...{page,offset,exportCsv}}/>
 </section>
}
function Import({code,write,fail}){
 const [file,set]=useState(null),[mapping,map]=useState({}),[draft,show]=useState(null);
 return <details className="bk-panel"><summary>Import bank statement</summary>
 <p>Use UTF-8 CSV in ascending order, ISO dates and decimal amounts without separators. Include debit and credit columns. Limit 300 rows, 500 KB.</p>
 <form className="bk-fields" onChange={()=>show(null)} onSubmit={e=>{e.preventDefault();try{
 const args=values(e);show({...args,rows:preview(file,mapping,args)})
 }catch(err){fail(err)}}}>
 <Input name="starts" type="date" required/><Input name="to" type="date" label="Through" required/>
 <Input name="opening" required/><Input name="closing" required/>
 <input aria-label="Statement CSV" type="file" accept=".csv" onChange={async e=>{
 const f=e.target.files[0];set(null);if(!f)return;
 try{if(f.size>512000)throw Error('CSV exceeds 500 KB');const next=parseStatement(await f.text());set(next);map(next.mapping)}catch(err){fail(err)}
 }}/>
 {file&&columns.map(k=><label key={k}>{title(k)}<select value={mapping[k]} onChange={e=>map({...mapping,[k]:e.target.value})}>
 <option value="">Skip</option>{file.headers.map(x=><option key={x}>{x}</option>)}</select></label>)}
 <Button type="submit" disabled={!file}>Validate and preview</Button></form>
 {draft&&<><Grid fields={columns} rows={draft.rows}/><Button variant="primary" onClick={()=>write('import',{code,...draft})}>Confirm import · {draft.rows.length} lines</Button></>}
 </details>
}
function Wallet({a,write}){
 return <details className="bk-panel"><summary>{a.configured?'Manage':'Configure'} {a.name}</summary>
 <form className="bk-fields" onSubmit={e=>{e.preventDefault();write('wallet',{code:a.code,...values(e)})}}>
 {a.bank&&<><Input name="bank" label="Bank name" value={a.institution} required/><Input name="category" list={['Current','Savings','Overdraft','Other']} value={a.category||'Current'} required/>
 <Input name="last4" label="Last four digits only" maxLength={4} pattern="[0-9]{4}" value={a.last4} required/></>}
 <Input name="location" label="Branch / location" value={a.location}/>
 <Input name="restricted" label="Posting and statement access" required list={[['false','Books team'],['true','Administrators']]} value={String(a.restricted)}/>
 <Input name="active" label="Status" required list={[['true','Active'],['false','Inactive']]} value={String(a.active)}/>
 <Input name="ceiling" label="Approval above (INR)" value={a.ceiling}/>
 <Button type="submit">Save account</Button></form>
 <small>Use Accounting to create ledgers and post opening journals. All book operators retain general ledger visibility.</small>
 </details>
}

function Reconcile({data:d,q,change,setup,write,transaction,open,exportCsv}){
 const [reason,set]=useState('');
 const m=d.rows?.find(x=>x.row_no===q.row);
 const act=(op,extra={})=>write(op,{code:q.code,sheet:q.sheet,version:d.version,row:q.row,reason,...extra});
 const adjustment=activity=>{
 const amount=paise(m.amount)-paise(m.linked),n=amount<0n?-amount:amount;
 transaction({form:{kind:'Adjustment',dated:m.dated,valueDate:m.valued||m.dated,reference:m.ref||'Statement '+q.sheet+'-'+m.row_no,
 memo:m.details||activity,activity,amount:String(n/100n)+'.'+String(n%100n).padStart(2,'0'),[amount<0n?'credit':'debit']:q.code}})
 };
 return <>
 <div className="bk-line"><Button onClick={()=>change({sheet:null,row:null,lineOffset:0,historyOffset:0,bookOffset:0})}><ArrowLeft/>Statements</Button>
 <h3>{q.code} · {d.starts} – {d.ends}</h3><strong>{d.finished?'Reconciled '+d.finished:'Awaiting approval'}</strong></div>
 <Metrics items={{Opening:money(d.opening),Statement:money(d.closing),Books:money(d.book),Difference:money(d.difference),
 Matched:d.matched,'Pending book lines':d.unmatched,'Pending deposits':money(d.deposits),'Pending withdrawals':money(d.withdrawals)}}/>
 <div className="bk-line"><input placeholder="Reason for review or correction" aria-label="Reason" value={reason} onChange={e=>set(e.target.value)}/>
 {setup.admin&&(d.finished?<Button disabled={!reason} onClick={()=>act('reopen')}>Reopen reconciliation</Button>:<>
 <Button disabled={!reason} onClick={()=>act('void')}>Void import</Button>
 <Button disabled={d.maker===setup.user||!!d.unmatched||d.matched!==d.rows.length||paise(d.difference)!==0n} onClick={()=>act('finalise')}>Approve reconciliation</Button></>)}</div>
 {m&&<section className="bk-panel"><div className="bk-line"><h3>Line {m.row_no} · {m.details} · {money(m.amount)}</h3>
 <Button onClick={()=>change({row:null})}>Close line</Button></div>
 {m.links&&<Grid rows={m.links} fields={['reference','amount','actor']} render={open}/>}
 {!d.finished&&<><div className="bk-line">
 {m.links&&<Button disabled={!reason} onClick={()=>act('unlink')}>Remove matches</Button>}
 <Button disabled={!reason} onClick={()=>act(m.review?'clear':'review')}>{m.review?'Clear review':'Flag for review'}</Button>
 {paise(m.amount)!==paise(m.linked)&&<>{(paise(m.amount)<0n?['Bank charge','Interest paid']:['Interest received']).map(k=>
 <Button key={k} onClick={()=>adjustment(k)}>Draft {k.toLowerCase()}</Button>)}</>}
 </div>
 <small>Suggestions use exact remaining amount within {setup.tolerance} days, ranked by reference and description. Confirm each link. An administrator can add further lines to a partial match.</small>
 <Report name="Book candidates" fields="suggested dated number reference memo amount" data={d.candidates} offset={q.offset} page={offset=>change({offset})} exportCsv={exportCsv}
 render={l=><>{open(l)}<Button onClick={()=>act('match',{lines:[{entry:l.entry,position:l.position}]})}>Confirm match</Button></>}/>
 </>}
 </section>}
 <Report name={'Statement '+q.code+' '+d.starts+' to '+d.ends} fields="row_no dated valued ref details amount linked status review opening statement books difference" data={d.rows?.slice(q.lineOffset||0).map(x=>({...x,opening:d.opening,statement:d.closing,books:d.book,difference:d.difference}))}
 offset={q.lineOffset||0} page={lineOffset=>change({lineOffset})} exportCsv={exportCsv}
 render={x=><Button onClick={()=>change({row:x.row_no})}>Inspect {x.row_no}</Button>}/>
 {!!d.unmatched&&<Report name="Unmatched in statement" fields="dated number reference memo amount branch" data={d.pending}
 exportCsv={exportCsv} render={open} offset={q.bookOffset||0} page={bookOffset=>change({bookOffset})}/>}
 <Report name="Reconciliation log" fields="stamp actor operation row_no reason links" data={d.history?.map(h=>({...h,links:h.links?JSON.stringify(h.links):''}))}
 exportCsv={exportCsv} offset={q.historyOffset||0} page={historyOffset=>change({historyOffset})}/>
 </>
}
const tabs=['Capital','Receivables','Payables','Banking','Reconcile','Cash'];
const initial=(tab,start={})=>({tab,party:start.party||'',code:start.code||'',sheet:start.sheet||null,to:today(),offset:0,report:'Outstanding'});
export default function Treasury({company,guest,start,transaction,journal,confirm,exportCsv}){
 const [q,set]=useState(()=>initial(start.treasury,start)),[setup,configure]=useState(null),[data,load]=useState(null);
 const [busy,wait]=useState(false),[error,warn]=useState(''),[tick,bump]=useState(0);
 const {tab,report,offset,invoice,code}=q,supplier=tab==='Payables',party=supplier||tab==='Receivables',recon=tab==='Reconcile';
 const switchView=next=>{load(null);set(next)};
 const change=extra=>switchView({...q,offset:0,...extra}),go=t=>switchView(initial(t));
 const fail=e=>warn(e.message||String(e));
 async function rpc(command){
  const {data,error}=await supabase.rpc('finance_treasury',{company,command});
  if(error)throw error;return data;
 }
 useEffect(()=>{
  if(guest||!company)return;
  let stale=false;
  load(null);warn('');
  (async()=>{
   const s=await rpc({op:'setup'});
   if(stale)return;
   configure(s);
   if(!s.years)return;
   const op=invoice?'history':party?'parties':tab==='Capital'?'capital':recon&&code?q.sheet?'sheet':'sheets':'accounts';
   const result=await rpc({...q,side:supplier?'Supplier':'Customer',invoice:invoice?.id,op});
   if(!stale)load(result);
  })().catch(e=>{if(!stale)fail(e)});
  return ()=>{stale=true}
 },[q,tick,guest,company]);
 async function write(op,args){
  if(!await confirm({title:title(op)+'?',message:'Confirm this change to company records. An audit entry will be retained.',confirmLabel:'Confirm'}))return;
  wait(true);warn('');
  try{
   const result=await rpc({op,token:crypto.randomUUID(),...args});
   if(op==='import')change({sheet:result.sheet});
   else if(op==='void')change({sheet:null,row:null,lineOffset:0,historyOffset:0,bookOffset:0});
   else bump(x=>x+1);
   requestDelivery();
  }catch(e){fail(e)}finally{wait(false)}
 }
 if(guest||!company)return <p>Sign in with accounting access to view working capital.</p>;
 const page=offset=>change({offset});
 const props={exportCsv,page,offset};
 const open=r=><Button onClick={()=>r.voucher?transaction({id:r.voucher}):journal(r.entry,r.journal_kind||'Journal')}>{r.voucher?'Voucher':'Journal'}</Button>;
 const accounts=data?.accounts?.filter(x=>x.bank===(tab!=='Cash'))||[],a=accounts.find(x=>x.code===code);
 const bands=setup?.bands||[],ages=['Not due','1–'+bands[0],(bands[0]+1)+'–'+bands[1],(bands[1]+1)+'–'+bands[2],'Above '+bands[2]];
 const draft=(kind,extra)=>transaction({form:{kind,cash:code,...extra}});
 return <section className="bk treasury">
 <nav className="bk-line bk-tabs" aria-label="Working capital views">{tabs.map(t=><Button key={t} aria-pressed={t===tab} variant={t===tab?'primary':'secondary'} disabled={busy} onClick={()=>go(t)}>{t}</Button>)}
 <Button aria-label="Refresh treasury" onClick={()=>bump(x=>x+1)}><RefreshCw/></Button></nav>
 {error&&<p role="alert">{error}</p>}
 {setup&&!setup.years&&<p>Open the first financial year in Accounting.</p>}
 {!data&&!error&&setup?.years&&<p>Loading posted records…</p>}
 {setup&&data&&<fieldset disabled={busy}>
 {!invoice&&!recon&&<form key={JSON.stringify(q)} className="bk-panel" onSubmit={e=>{
 e.preventDefault();const next=values(e),year=setup.years.find(x=>x.starts===next.fy);
 if(year&&year.starts!==q.fy){next.from=year.starts;next.to=year.ends}
 change(next)
 }}>
 <div className="bk-fields bk-filters">
 <Input name="to" type="date" required value={q.to} label="As of"/>
 {tab!=='Capital'&&<>
 <Input name="from" type="date" value={q.from}/>
 <Input name="fy" label="Year starting" list={setup.years.map(y=>y.starts)} value={q.fy}/>
 <Input name="branch" list={setup.branches||['MAIN']} value={q.branch}/>
 {party?<><Input name="report" required list={['Outstanding','Profiles','Ageing','Statement','Invoices','Plans','Overdue','Upcoming','Advances']} value={report}/>
 <Input name="party" label={supplier?'Supplier ID':'Customer ID'} value={q.party}/>
 <Input name="search" label="Profile name" value={q.search}/>
 <Input name="min" label="Minimum amount" value={q.min}/><Input name="max" label="Maximum amount" value={q.max}/>
 <Input name="status" list={['Unpaid','Partial','Settled','Credit','Overdue','Disputed','Recommended','Approved','Promise to pay','Escalated','Follow-up required','On hold']} value={q.status}/></>:
 <><Input name="code" label="Ledger" list={accounts.map(a=>[a.code,a.name])} value={code}/>
 <Input name="activity" list={actions} value={q.activity}/>
 {tab==='Banking'&&<Input name="pending" label="Clearance" list={[['yes','Unreconciled']]} value={q.pending}/>}</>}
 </>}
 <Button type="submit">Apply filters</Button></div>
 {party&&<small>Profiles show lifetime activity through the selected date. Statements show each party’s running balance including advances and reversals. Amount and status filters apply to invoice and allocation reports.</small>}
 </form>}
 {tab==='Capital'?<Capital {...{data,setup,go,write}}/>:invoice?<Plan {...{invoice,setup,write,...props}} history={data.rows} back={()=>change({invoice:null})}/>:party?<>
 <div className="bk-line"><Button onClick={()=>change({report:'Profiles',party:''})}>{supplier?'Supplier':'Customer'} profiles</Button>
 <Button onClick={()=>change({report:'Outstanding'})}>Outstanding</Button>
 <Button onClick={()=>change({report:'Plans'})}>{supplier?'Payment planning':'Collection register'}</Button>
 <Button onClick={()=>change({report:'Advances'})}>Unallocated funds</Button>
 <Button onClick={()=>go('Capital')}>Check liquidity</Button></div>
 {!['Profiles','Statement','Advances'].includes(report)&&<Metrics items={Object.fromEntries(ages.map((k,i)=>[k,money(data.ageing?.[i]||'0')]))}/>}
 <Report {...props} name={tab+' · '+report+' · '+q.to} data={data.rows?.map(r=>({...r,bucket:ages[r.bucket],days:r.days}))}
 fields={report==='Profiles'?'name party billed paid outstanding overdue not_due unallocated last_payment average_days terms limit available use_pct':
 report==='Ageing'?'name party branch bucket balance':report==='Statement'?'dated number reference kind name branch total change balance':
 report==='Advances'?'number name dated total advance branch':'number reference name branch dated due total paid adjusted balance days late bucket payment status expected priority follow employee note'}
 render={r=>!r.id?<><Button onClick={()=>change({report:'Statement',party:r.party})}>Statement</Button>
 <Button onClick={()=>change({report:'Outstanding',party:r.party})}>Invoices</Button></>:<>
 <Button onClick={()=>transaction({id:r.id})}>Details</Button>
 {report!=='Statement'&&paise(r.balance)>0n&&<>
 <Button onClick={()=>change({invoice:r})}>{supplier?'Plan':'Follow up'}</Button>
 <Button onClick={()=>draft(supplier?'Payment':'Receipt',{cash:'1111',branch:r.branch,party:r.party,amount:r.balance,allocations:[{invoice:r.id,amount:r.balance}]})}>{supplier?'Pay':'Collect'}</Button></>}
 {report!=='Statement'&&paise(r.balance)<0n&&<Button onClick={()=>draft(supplier?'Payment':'Receipt',{cash:'1111',branch:r.branch,party:r.party,original:r.id,amount:r.balance.slice(1),funding:'Refund credit'})}>Refund credit</Button>}
 {report!=='Statement'&&paise(r.advance)>0n&&['Apply advance','Refund advance'].map(funding=><Button key={funding} onClick={()=>draft(r.kind,{cash:'1111',branch:r.branch,party:r.party,original:r.id,amount:r.advance,funding})}>{funding}</Button>)}
 </>}/>
 </>:recon&&code?q.sheet?<Reconcile {...{data,q,change,setup,write,transaction,open,exportCsv}}/>:<>
 <div className="bk-line"><Button onClick={()=>go('Reconcile')}>All banks</Button><h3>{code} · Statement periods</h3></div>
 <Import {...{code,write,fail}}/>
 <Report {...props} name="Reconciliations" fields="starts ends opening closing book maker reviewer finished" data={data.rows} render={r=><Button onClick={()=>change({sheet:r.id,lineOffset:0,historyOffset:0,bookOffset:0})}>Compare</Button>}/>
 </>:<>
 <small>Use Accounting to add a posting ledger below {tab==='Cash'?'1110 for each till':'1120 for each bank'}. Balances include all branches. Closing statement figures require final approval.</small>
 <Report name={tab+' position · '+q.to} offset={q.accountOffset||0} page={accountOffset=>change({accountOffset})} data={accounts.slice(q.accountOffset||0).map(w=>({...w,last4:w.last4?'•••• '+w.last4:''}))} exportCsv={exportCsv}
 fields={'code name location balance '+(tab!=='Cash'?'institution category last4 closing ends pending ':'')+'opening incoming outgoing transfers opened original active ceiling'}
 render={w=><Button onClick={()=>recon?switchView({...initial(w.configured?'Reconcile':'Banking'),code:w.code}):change({code:w.code})}>{recon&&w.configured?'Statements':'Open'}</Button>}/>
 {a&&<>
 <div className="bk-line"><h3>{a.name} · {money(a.balance)} book balance</h3>
 {['Receipt','Payment','Contra','Adjustment'].map(k=><Button key={k} onClick={()=>draft(k,['Contra','Adjustment'].includes(k)?{credit:code}:{})}>{k}</Button>)}
 {a.bank&&a.configured&&<Button onClick={()=>switchView({...initial('Reconcile'),code})}>Statements</Button>}</div>
 {setup.admin&&<Wallet {...{a,write}}/>}
 <Report {...props} name={a.name+' · '+q.to} data={data.rows} fields="dated valued number reference activity mode memo branch amount status" render={open}/>
 </>}
 </>}
 </fieldset>}
 </section>
}

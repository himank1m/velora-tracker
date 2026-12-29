import React,{useState,useEffect,useMemo,useRef} from 'react';
import {ArrowLeft,Plus,RefreshCw,Download} from 'lucide-react';
import Button from './Button';
import { FinanceTable as Table } from './FinanceTable';
import {supabase} from '../supabaseClient';
import {money,balance,paise,tree,totals,csv,groupBalances} from '../services/books.mjs';
import './accounting.css';

const today=()=>new Date().toLocaleDateString('sv-SE');
const next=date=>new Date(Date.parse(date)+86400000).toISOString().slice(0,10);
const voucher=j=>'JV/'+j.fy.slice(0,4)+'/'+String(j.number).padStart(5,'0');
const stamp=at=>new Date(at).toLocaleString();
const fields=form=>Object.fromEntries(new FormData(form));
const bookTabs=['Trial balance','General ledger','Journals','Chart of accounts','Financial years','Audit log'];
const blank=()=>({code:'',debit:'',credit:''});
const flat=rows=>rows.map(({id,...r})=>r);
const accountLabel=a=>a.code+' · '+a.name;
const selectAccounts=accounts=>accounts.map(a=><option key={a.code} value={a.code}>{accountLabel(a)}</option>);
function YearForm({last,send}){
  const now=today();
  const suggested=last?next(last):String(Number(now.slice(0,4))-(now.slice(5,7)<'04'?1:0))+'-04-01';
  return <form className="bk-panel" key={suggested} onSubmit={e=>{e.preventDefault();send('year',fields(e.currentTarget))}}>
    <h3>{last?'Add next financial year':'Open company books'}</h3>
    <p>{last?'Balances carry forward from posted entries. Year-end adjustments require journals.':'Choose the first day carefully. This creates a 12-month INR year and a starter chart with zero balances. Earlier years cannot be inserted.'}</p>
    <div className="bk-line"><label>First day<input type="date" required name="starts" readOnly={!!last} defaultValue={suggested}/></label>
    <Button variant="primary" type="submit">Create financial year</Button></div>
  </form>;
}
function Settings({home,send}){
  const {years,admin,people}=home;
  return <>
    <article className="bk-panel"><h3>Financial years</h3>
      {years.map(y=><div className="bk-line" key={y.starts}><strong>{y.starts} — {y.ends}</strong><span>{y.locked?'Locked':'Open'}</span>
        {admin&&<form className="bk-line" onSubmit={e=>{e.preventDefault();send(y.locked?'reopen':'lock',{fy:y.starts,...fields(e.currentTarget)})}}>
          <input aria-label={'Reason for '+y.starts} name="reason" placeholder="Reason for change" maxLength={240} required/>
          <Button type="submit">{y.locked?'Reopen year':'Lock year'}</Button></form>}</div>)}
    </article>
    {admin&&<>
      <YearForm last={years[0].ends} send={send}/>
      <article className="bk-panel"><h3>Posting controls</h3>
        <p>{home.approval?'Independent approval required':'Direct posting enabled'} · A separate company administrator must approve when required. Existing drafts retain their original approval requirement.</p>
        <Button onClick={()=>send('approval',{enabled:!home.approval})}>{home.approval?'Allow direct posting':'Require independent approval'}</Button>
        <h3>Accounting access</h3>
        <p>Operators can read the books, prepare journals and post eligible drafts. Company administrators manage approvals, accounts, access and year locks.</p>
        {!people.length&&<small>No other eligible operators in this company.</small>}
        {people.map(p=><div key={p.id} className="bk-line"><span>{p.name||p.id} · {p.role}</span>
          <Button onClick={()=>send('access',{person:p.id,enabled:!p.enabled},p.name||p.id)}>{p.enabled?'Revoke access':'Grant access'}</Button></div>)}
      </article>
    </>}
  </>;
}
function Chart({accounts,admin,send,ledger}){
  const [search,setSearch]=useState('');
  const rows=accounts.filter(a=>[a.code,a.path,a.class,a.description].join(' ').toLowerCase().includes(search.toLowerCase()));
  return <>
    {admin&&<form className="bk-panel" onSubmit={async e=>{
      e.preventDefault();const form=e.currentTarget;const q=fields(form);
      if(await send('account',{...q,grouping:q.grouping==='group'}))form.reset();
    }}>
      <h3>Create an account or group</h3>
      <div className="bk-fields">
        <label>Account code<input name="code" required maxLength={24} pattern="[A-Za-z0-9][A-Za-z0-9._\-]*"/></label>
        <label>Account name<input name="name" required maxLength={100}/></label>
        <label>Parent group<select name="parent" required><option value="">Select a group</option>{accounts.filter(a=>a.grouping).map(a=><option key={a.code} value={a.code}>{a.code} · {a.path}</option>)}</select></label>
        <label>Type<select name="grouping"><option value="account">Posting account</option><option value="group">Group</option></select></label>
        <label>Description<input name="description" maxLength={400}/></label>
        <Button type="submit" variant="primary">Create account</Button>
      </div>
      <small>The parent determines classification. Only posting accounts accept entries. Saved codes and parents are permanent.</small>
    </form>}
    <input type="search" aria-label="Search accounts" placeholder="Find by code, name or group" value={search} onChange={e=>setSearch(e.target.value)}/>
    <Table headers={['Code','Account','Class','Parent','Description']}>{rows.map(a=><tr key={a.code}><td>{a.code}</td>
      <td>{a.grouping?<strong>{a.name}</strong>:<Button size="sm" onClick={()=>ledger(a.code)}>{a.name}</Button>}</td>
      <td>{a.class}</td><td>{a.parent||'Root'}</td><td>{a.description}</td></tr>)}</Table>
  </>;
}

function Entry({initial,accounts,year,first,records,send,close}){
  const [lines,setLines]=useState([blank(),blank()]);
  const [opening,setOpening]=useState(initial==='Opening'&&first===year.starts);
  const [date,setDate]=useState(today()>=year.starts&&today()<=year.ends?today():year.starts);
  const eligible=accounts.filter(a=>!opening||['Asset','Liability','Equity'].includes(a.class));
  const patch=(i,data)=>setLines(lines.map((l,n)=>n===i?{...l,...data}:l));
  let dr=0n,cr=0n,valid=true;
  try{
    for(const line of lines){
      const debit=paise(line.debit||'0'),credit=paise(line.credit||'0');
      dr+=debit;cr+=credit;
      if(!line.code||((debit===0n)===(credit===0n))||debit<0n||credit<0n)valid=false;
    }
  }catch{valid=false}
  const ok=valid&&dr===cr&&dr>0n;
  return <form className="bk-panel" onSubmit={e=>{
    e.preventDefault();if(!ok)return;
    send('draft',{...fields(e.currentTarget),kind:opening?'Opening':'Journal',dated:opening?first:date,
      lines:lines.map(l=>({...l,debit:l.debit||'0',credit:l.credit||'0'}))});
  }}>
    <div className="bk-line"><h3>New journal</h3><Button type="button" onClick={close}>Discard</Button></div>
    <div className="bk-fields">
      <label>Entry type<select value={opening?'Opening':'Journal'} onChange={e=>{setOpening(e.target.value==='Opening');setLines([blank(),blank()])}}>
        <option>Journal</option>{year.starts===first&&<option>Opening</option>}</select></label>
      <label>Transaction date<input type="date" min={year.starts} max={year.ends} value={opening?first:date} required readOnly={opening} onChange={e=>setDate(e.target.value)}/></label>
      <label>Reference<input required name="reference" maxLength={80} placeholder="Unique in this year"/></label>
      <label>Source record<select name="source"><option value="">Manual · use reference</option>{records.map(r=><option key={r.id} value={r.id}>
        {r.transaction?.type||'Sale summary'} · {r.orderId||r.id} · {r.transaction?.currency||'INR'} {r.transaction?.amount??r.totalSaleAmount} · {r.id}</option>)}</select></label>
    </div>
    <label>Narration<input name="memo" required maxLength={500} placeholder="What happened and which document supports it?"/></label>
    {opening&&<p>Use balance sheet accounts for the initial balances. Later years carry posted balances forward.</p>}
    {lines.map((line,i)=><div className="bk-entry" key={i}>
      <label>Account {i+1}<select required value={line.code} onChange={e=>patch(i,{code:e.target.value})}><option value="">Select account</option>{selectAccounts(eligible)}</select></label>
      {['debit','credit'].map(side=><label key={side}>{side==='debit'?'Debit':'Credit'} {i+1}
        <input inputMode="decimal" maxLength={21} placeholder="0.00" value={line[side]} onChange={e=>patch(i,{[side]:e.target.value})}/></label>)}
      <Button type="button" disabled={lines.length<=2} onClick={()=>setLines(lines.filter((_,n)=>n!==i))}>Remove</Button>
    </div>)}
    <div className="bk-line"><Button type="button" disabled={lines.length>=100} onClick={()=>setLines([...lines,blank()])}><Plus/>Add line</Button>
      <span>Debit {money(dr)} · Credit {money(cr)}</span>
      <strong role="status">{ok?'Balanced':dr!==cr?'Difference '+money(dr-cr):'Choose accounts and one positive amount per line'}</strong>
      <Button type="submit" variant="primary" disabled={!ok}>Save draft</Button>
    </div>
    <small>A saved draft has no effect on balances. To correct a saved draft, cancel it and create a replacement.</small>
  </form>;
}
function Detail({transaction,j,home,send,open,source,accounts}){
  const posted=j.state==='Posted',pending=j.state==='Draft'||j.state==='Approved';
  const approval=j.needs_approval||home.approval;
  const y=home.years.find(y=>!y.locked&&y.ends>=j.dated);
  return <article className="bk-panel">
    <div className="bk-line"><h3>{voucher(j)} · {j.state}</h3><span>{j.kind} · {j.dated} · {j.reference}</span></div>
    <p>{j.memo}</p>
    {j.source&&<div className="bk-line"><Button onClick={()=>source(j.source)}>Finance record · {j.source}</Button>
      <span>At draft · {Object.values(j.snapshot).filter(Boolean).join(' · ')}</span></div>}
    {j.original&&<Button onClick={()=>open(j.original)}>View original journal</Button>}
    {j.reversal&&<Button onClick={()=>open(j.reversal)}>View reversal</Button>}
    <Table headers={['Account','Debit','Credit']}>{j.lines.map((r,i)=><tr key={i}><td>{accountLabel(accounts.get(r.code))}</td>
      <td className="numeric">{money(r.debit)}</td><td className="numeric">{money(r.credit)}</td></tr>)}</Table>
    {pending&&<>
      {approval&&j.state==='Draft'&&<p>Independent approval required before posting.</p>}
      <div className="bk-line">
        {home.admin&&j.maker!==home.user&&j.state==='Draft'&&<Button onClick={()=>send('approve',{id:j.id},voucher(j))}>Approve journal</Button>}
        {(!approval||j.state==='Approved')&&<Button variant="primary" onClick={()=>send('post',{id:j.id},voucher(j)+' · '+j.reference+' · '+money(j.lines.reduce((a,l)=>a+paise(l.debit),0n)))}>Post journal</Button>}
        {(home.admin||home.user===j.maker)&&<form className="bk-line" onSubmit={e=>{e.preventDefault();send('cancel',{id:j.id,...fields(e.currentTarget)},voucher(j))}}>
          <input name="reason" aria-label="Cancellation reason" placeholder="Cancellation reason" maxLength={240} required/>
          <Button type="submit" variant="destructive">Cancel draft</Button></form>}
      </div>
    </>}
    {posted&&/^TX-[a-f0-9-]{36}$/.test(j.reference)?<Button onClick={()=>transaction(j.reference.slice(3))}>Open source voucher</Button>:posted&&!j.original&&!j.reversal&&<details><summary>Reverse journal</summary>
      {y?<form className="bk-fields" onSubmit={e=>{e.preventDefault();send('reverse',{id:j.id,...fields(e.currentTarget)},voucher(j))}}>
        <label>Reversal date<input type="date" name="dated" min={j.dated} required defaultValue={[y.starts,j.dated].sort().at(-1)}/></label>
        <label>Reversal reference<input name="reference" required maxLength={80}/></label>
        <label>Reversal reason<input name="memo" required maxLength={500}/></label>
        <Button type="submit">Create reversal draft</Button>
      </form>:<p>Open a financial year for the reversal first.</p>}
    </details>}
    <h3>Journal history</h3>
    {j.history.map((e,i)=><small key={i}>{stamp(e.at)} · {e.action} · {e.actor}{e.reason?' · '+e.reason:''}</small>)}
  </article>;
}

function Trial({rows,accounts,ledger}){
  const t=totals(rows);
  const [groups,showGroups]=useState(false);
  const summaries=groupBalances(rows,accounts);
  const details=new Map(rows.map(r=>[r.code,r]));
  const display=[...accounts.keys()].map(code=>details.get(code)||(groups&&summaries.get(code))).filter(Boolean);
  return <>
    <div className="bk-fields">
      <article className="bk-panel"><small>Closing debits</small><h3>{money(t.closingDr)}</h3></article>
      <article className="bk-panel"><small>Closing credits</small><h3>{money(t.closingCr)}</h3></article>
      <article className="bk-panel"><small>Difference</small><h3>{money(t.closingDr-t.closingCr)}</h3></article>
    </div>
    <small>Posted INR journals only. Opening includes initial balances and all earlier postings. Select an account to inspect its ledger.</small>
    {!!rows.length&&<div className="bk-line"><Button aria-pressed={groups} onClick={()=>showGroups(!groups)}>{groups?'Hide group subtotals':'Show group subtotals'}</Button>
      {groups&&<small>Group rows include descendants. Totals and CSV count posting accounts once.</small>}</div>}
    {!!rows.length&&<Table headers={['Account','Opening','Debits','Credits','Closing']}>
      {display.map(r=><tr key={r.code}><td>{accounts.get(r.code)?.grouping?<strong>{accountLabel(accounts.get(r.code))}</strong>:<Button size="sm" onClick={()=>ledger(r.code)}>{accountLabel(accounts.get(r.code))}</Button>}</td>
        <td className="numeric">{balance(r.opening)}</td><td className="numeric">{money(r.debit)}</td><td className="numeric">{money(r.credit)}</td><td className="numeric">{balance(r.closing)}</td></tr>)}
      <tr><th>Total</th><td className="numeric">{balance(t.opening)}</td><td className="numeric">{money(t.debit)}</td><td className="numeric">{money(t.credit)}</td><td className="numeric">{balance(t.closingDr-t.closingCr)}</td></tr>
    </Table>}
  </>;
}

const prompts={year:'Create financial year',post:'Post journal permanently',approve:'Approve journal',lock:'Lock financial year',reopen:'Reopen financial year',approval:'Change approval policy',cancel:'Cancel draft',access:'Change accounting access',reverse:'Create reversal draft'};
export default function Accounting({entry={},transaction,company,guest,records,confirm,exportCsv,source}){
  const [home,setHome]=useState(null),[tab,setTab]=useState('Trial balance'),[fy,setFy]=useState('');
  const [dates,setDates]=useState({}),[code,setCode]=useState(''),[state,setState]=useState(''),[page,setPage]=useState(0);
  const [detail,setDetail]=useState(entry.id||''),[draft,setDraft]=useState(!!entry.kind),[error,setError]=useState('');
  const [rev,refresh]=useState(0),[result,setResult]=useState(null),[busy,setBusy]=useState(false);
  const lock=useRef(false),retry=useRef(null);
  const accounts=useMemo(()=>tree(home?.accounts||[]),[home]);
  const map=useMemo(()=>new Map(accounts.map(a=>[a.code,a])),[accounts]);
  const leaves=accounts.filter(a=>!a.grouping);
  const year=(draft&&entry.kind==='Opening'?home?.years.at(-1):null)||home?.years.find(y=>y.starts===fy)||home?.years.find(y=>today()>=y.starts&&today()<=y.ends)||home?.years[0];
  const from=dates.from??year?.starts,to=dates.to??year?.ends,selected=code||leaves[0]?.code;
  const op=detail?'detail':({'Trial balance':'trial','Journals':'register','General ledger':'ledger','Audit log':'audit'})[tab];
  const range=['trial','register','ledger'].includes(op);
  const request=JSON.stringify({op,id:detail,from,to,code:selected,state,offset:page*50});
  async function rpc(command){
    const {data,error}=await supabase.rpc('finance_books',{company,command});
    if(error)throw error;
    return data;
  }
  function fail(e){
    const message=e.code==='23505'?'Duplicate account, source, reference or reversal. Check the register.':
      e.code==='23514'?'Check the code, required fields and line amounts.':
      e.code==='42501'?'Accounting access denied.':e.message||'Unable to refresh the books.';
    if(/access denied/i.test(message)){setHome(null);setResult(null)}
    setError(message);window.scrollTo(0,0);
  }
  useEffect(()=>{
    if(guest||!company)return;
    let stale=false;
    rpc({op:'home'}).then(h=>{if(!stale)setHome(h)}).catch(e=>{if(!stale)fail(e)});
    return ()=>{stale=true};
  },[company,rev,guest]);
  useEffect(()=>{
    if(!year||!op||draft)return;
    let stale=false;
    if(range&&(!from||!to||from>to||from<year.starts||to>year.ends)){setError('Choose dates within the selected financial year.');return}
    setResult(null);setError('');
    rpc(JSON.parse(request)).then(data=>{if(!stale)setResult({request,data})}).catch(e=>{if(!stale)fail(e)});
    return ()=>{stale=true};
  },[home,request,draft,rev]);
  function reset(){setError('');setPage(0);setResult(null);setDraft(false);setDetail('')}
  function visit(name){reset();setTab(name)}
  function ledger(account){visit('General ledger');setCode(account)}
  function open(id){setError('');setDetail(id);setResult(null)}
  async function send(action,body,label=''){
    if(lock.current)return false;
    lock.current=true;setBusy(true);
    try{
      if(prompts[action]&&!await confirm({title:prompts[action]+'?',message:[label,body.starts,body.fy,body.reason,body.dated,body.memo,body.enabled===undefined?'':body.enabled?'Enable':'Disable'].filter(Boolean).join(' · '),confirmLabel:'Confirm'}))return false;
      const signature=JSON.stringify([action,body]);
      if(retry.current?.signature!==signature)retry.current={signature,token:crypto.randomUUID()};
      const response=await rpc({...body,op:action,token:retry.current.token});
      retry.current=null;
      reset();
      if(response.id){setDetail(response.id);setTab('Journals');setState('')}
      if(action==='year'){setFy(body.starts);setDates({});setTab('Chart of accounts')}
      refresh(n=>n+1);
      return true;
    }catch(e){fail(e);return false}finally{setBusy(false);lock.current=false}
  }
  if(guest)return <article className="bk-panel"><h3>Company books</h3><p>Sign in with accounting access to open a ledger or post journals. Guest records stay in this browser.</p></article>;
  if(!company)return <p>Waiting for company access…</p>;
  const data=result?.request===request?result.data:null;
  const unknownAccount=data&&(detail?data.lines:op==='trial'?data.rows:[])?.some(r=>!map.has(r.code));
  const rows=op==='trial'?data?.rows:data?.rows?.slice(0,50);
  const more=op!=='trial'&&data?.rows?.length>50;
  return <section className="bk">
    <div className="bk-line"><div><p className="eyebrow">Finance / Accounting · INR</p><h2>{detail?'Journal details':draft?'Prepare a journal':year?tab:'Company books'}</h2></div>
      <Button aria-label="Refresh books" disabled={busy} onClick={()=>{setError('');setResult(null);refresh(n=>n+1)}}><RefreshCw/>Refresh</Button>
    </div>
    {error&&<p className="app-message error" role="alert">{error} Check the register before retrying a transaction.</p>}
    {!home&&!error&&<p role="status">Loading accounts…</p>}
    {home&&<fieldset disabled={busy}>
      {!year?(home.admin?<YearForm send={send}/>:<p>Ask the company administrator to open the first year.</p>):<>
        {!draft&&!detail&&<>
          <nav className="bk-line bk-tabs" aria-label="Accounting views">{bookTabs.map(name=><Button key={name} aria-pressed={name===tab} variant={name===tab?'primary':'secondary'} onClick={()=>visit(name)}>{name}</Button>)}</nav>
          {range&&<div className="bk-fields">
            <label>Financial year<select value={year.starts} onChange={e=>{reset();setFy(e.target.value);setDates({})}}>{home.years.map(y=><option key={y.starts} value={y.starts}>{y.starts} — {y.ends}{y.locked?' · Locked':''}</option>)}</select></label>
            {['from','to'].map(k=><label key={k}>{k==='from'?'From':'Through'}<input type="date" min={year.starts} max={year.ends} value={k==='from'?from:to} onChange={e=>{setPage(0);setDates({...dates,[k]:e.target.value})}}/></label>)}
            {op==='ledger'&&<label>Ledger account<select value={selected} onChange={e=>ledger(e.target.value)}>{selectAccounts(leaves)}</select></label>}
            {op==='register'&&<label>Posting status<select value={state} onChange={e=>{setState(e.target.value);setPage(0)}}><option value="">All journals</option>{['Draft','Approved','Posted','Cancelled'].map(x=><option key={x}>{x}</option>)}</select></label>}
            <Button variant="primary" disabled={year.locked} onClick={()=>{reset();setDraft(true)}}><Plus/>New journal</Button>
          </div>}
        </>}
        {unknownAccount?<p role="alert">The chart changed. Refresh books to load the new accounts.</p>:draft&&year.locked?<div className="bk-line">The selected financial year is locked.<Button onClick={reset}>Back to accounting</Button></div>:draft?<Entry initial={entry.kind} accounts={leaves} year={year} first={home.years.at(-1).starts} records={records} send={send} close={reset}/>:
         detail?<><div><Button onClick={()=>{setDetail('');setError('')}}><ArrowLeft/>Back to {tab.toLowerCase()}</Button></div>
           {data&&<Detail transaction={transaction} j={data} {...{home,send,open,source}} accounts={map}/>}</>:
         tab==='Chart of accounts'?<Chart accounts={accounts} admin={home.admin} send={send} ledger={ledger}/>:
         tab==='Financial years'?<Settings home={home} send={send}/>:
         rows&&<>
           {op==='trial'&&<Trial rows={rows} accounts={map} ledger={ledger}/>}
           {op==='ledger'&&<div className="bk-line"><strong>Opening {balance(data.opening)}</strong><strong>Closing {balance(data.closing)}</strong><small>Posted activity · opening entries are in the opening balance.</small></div>}
           {rows.length===0?<p>No {range&&op!=='register'?'posted ':''}entries in this view.</p>:
            op==='audit'?rows.map(e=><article key={e.token} className="bk-panel"><strong>{e.decision.op} · {stamp(e.recorded)}</strong>
              <small>Actor {e.actor} · Request {e.token}</small><span>{Object.entries(e.decision).filter(([k])=>k!=='op').map(([k,v])=>k+' '+String(v)).join(' · ')}</span>
              {e.entry&&<Button onClick={()=>open(e.entry)}>View journal</Button>}</article>):
            op!=='trial'&&<Table headers={['Date','Journal','Reference','Narration',...(op==='ledger'?['Debit','Credit','Balance']:['Status','Amount'])]}>
              {rows.map((r,i)=><tr key={i}><td>{r.dated}</td><td><Button size="sm" onClick={()=>open(r.id)}>{voucher(r)}</Button><small>{r.kind}</small></td><td>{r.reference}</td><td>{r.memo}</td>
                {op==='ledger'?<><td className="numeric">{money(r.debit)}</td><td className="numeric">{money(r.credit)}</td><td className="numeric">{balance(r.balance)}</td></>:<><td>{r.state}</td><td className="numeric">{money(r.total)}</td></>}</tr>)}
            </Table>}
           <div className="bk-line">
             {op!=='trial'&&<><Button disabled={!page} onClick={()=>setPage(page-1)}>Previous</Button><span>Page {page+1}</span><Button disabled={!more} onClick={()=>setPage(page+1)}>Next</Button></>}
             {op!=='audit'&&<Button disabled={!rows.length} onClick={()=>csv(op+'-'+from+'-'+to,op==='trial'?rows.map(r=>({...r,name:map.get(r.code).name})):flat(rows),exportCsv)}><Download/>{op==='trial'?'Export CSV':'Export page CSV'}</Button>}
           </div>
         </>}
        {op&&!draft&&!data&&!error&&<p role="status">Loading entries…</p>}
      </>}
    </fieldset>}
  </section>;
}

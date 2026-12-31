import React,{createContext,useContext,useEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Bell,X,ArrowRight,RefreshCw} from 'lucide-react';
import {supabase} from '../supabaseClient';
import {guestPatch} from '../services/synchronyGuest.mjs';
import {actionSet,reconcile,priorities} from '../../supabase/functions/_shared/actions.mjs';
import Button from './Button';
import './actionNotifications.css';

const Inbox=createContext(null);
export const useInbox=()=>useContext(Inbox);
export const requestDelivery=()=>window.dispatchEvent(new Event('velora:activity'));
const empty={items:[],recommendations:true};
const when=at=>new Date(at).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'});
const storage=(key,initial)=>{try{return JSON.parse(localStorage.getItem(key))||initial}catch{return initial}};
const priority=n=>priorities.indexOf(n.severity);
const optional=n=>n.action_info?.strength==='Recommended'&&priority(n)>1;
const active=n=>!n.dismissed_at&&!n.resolved_at;
const sort=(a,b)=>priority(a)-priority(b)||Number(!!a.read_at)-Number(!!b.read_at)||Date.parse(b.changed_at)-Date.parse(a.changed_at);
export function guestEvents(records,company){
  const events=guestPatch(records).synchrony;
  const atlas=storage('velora.atlas.guest.'+company,[]).filter(e=>['move','stage','asset','edit','verify','correct','custody','deleteAsset','restoreAsset'].includes(e.data.kind));
  return [...events,...atlas.map(e=>({...e,kind:['move','stage'].includes(e.data.kind)?'transfers':'units',ref:e.data.id,data:{...e.data,operation:e.data.kind}}))]
    .sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)).map((x,i)=>({...x,seq:i+1}));
}
function personal(items,cmd){
  return items.map(n=>{
    if(n.id!==cmd.id||n.edition!==cmd.edition||n.resolved_at)return n;
    if(cmd.mode==='dismiss'&&!optional(n))return n;
    return {...n,edition:crypto.randomUUID(),read_at:cmd.mode==='unread'?null:new Date().toISOString(),
      dismissed_at:cmd.mode==='dismiss'?new Date().toISOString():cmd.mode==='restore'?null:n.dismissed_at};
  });
}
function legacyRows(feed,permissions){
  // Retain distinct alerts and health events. Status reminders already have workflow actions.
  return feed.filter(x=>x.id.startsWith('system-')||x.id.startsWith('alert-')&&!/^alert-(overdue-)/.test(x.id))
    .filter(x=>permissions.canViewPage(x.action)&&(!/^alert-(freight-|negative-margin-|low-margin-|proc-cost-|payment-)/.test(x.id)||permissions.canViewFinancials()))
    .map(x=>({key:x.id,record:x.record,module:x.action,severity:x.severity,title:x.title,message:x.message,
      info:{department:x.action,strength:'Recommended',state:'Advisory',role:permissions.role}}));
}
export function NotificationProvider({company,permissions,user,guest,loadGuest,feed,updated,navigate,children}){
  const [data,setData]=useState(empty),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [legacy,setLegacy]=useState([]);
  const key='velora.inbox.v2.'+company+'.'+user+'.'+permissions.role;
  const pending=useRef(Promise.resolve()),mounted=useRef(false);
  const items=useMemo(()=>[...data.items,...legacy].sort(sort),[data,legacy]);
  useEffect(()=>{
    const rows=legacyRows(feed,permissions);
    const next=reconcile(storage(key+'.alerts',[]),{rows,closed:{}}).slice(0,rows.length+100);
    try{localStorage.setItem(key+'.alerts',JSON.stringify(next))}catch{setError('Browser storage unavailable.')}setLegacy(next);
  },[feed,key,permissions]);
  async function rpc(command=null){
    const {data,error}=await supabase.rpc('synchrony_inbox',{company,command});
    if(error)throw error;
    return data;
  }
  function update(cmd=null){
    if(!company||!guest&&!supabase)return;
    if(cmd?.legacy){
      const next=personal(storage(key+'.alerts',[]),cmd);
      try{localStorage.setItem(key+'.alerts',JSON.stringify(next))}catch{setError('Browser storage unavailable.')}setLegacy(next);return;
    }
    const run=async()=>{
      if(!mounted.current)return;
      setBusy(true);
      try{
        let result;
        if(guest){
          const state=storage(key,empty);
          const events=guestEvents(loadGuest(),company);
          const batch=actionSet(events,[{id:user,role:permissions.role}],new Date().toISOString().slice(0,10));
          const current=reconcile(state.items,batch);
          result={...state,items:cmd?personal(current,cmd):current};
          if(cmd?.mode==='preference')result.recommendations=cmd.recommendations;
          localStorage.setItem(key,JSON.stringify(result));
        }else{
          result=await rpc(cmd);
          if(result.dirty){
            const {error}=await supabase.functions.invoke('synchrony-deliver',{body:{company}});
            if(error)throw error;
            result=await rpc();
            if(result.dirty)throw Error('Retry');
          }
        }
        if(!Array.isArray(result?.items))throw Error('Invalid inbox');
        if(mounted.current){setData(result);setError('')}
      }catch{
        if(mounted.current){
          setError('Notifications changed or could not sync. Refresh to retry.');
          setData(empty);
        }
      }finally{if(mounted.current)setBusy(false)}
    };
    pending.current=pending.current.then(run,run);
    return pending.current;
  }
  useEffect(()=>{
    mounted.current=true;
    const poll=()=>{if(!document.hidden)update()};
    const timer=setInterval(poll,30000);
    window.addEventListener('focus',poll);
    window.addEventListener('velora:activity',poll);
    document.addEventListener('visibilitychange',poll);
    return ()=>{mounted.current=false;clearInterval(timer);window.removeEventListener('focus',poll);
      window.removeEventListener('velora:activity',poll);document.removeEventListener('visibilitychange',poll)};
  },[company,key]);
  useEffect(()=>{update()},[company,key,updated]);
  function mark(item,mode){
    return update({id:item.id,edition:item.edition,mode,legacy:!item.action_info?.journey&&item.notification_type==='Synchrony'});
  }
  const current=items.filter(n=>active(n)&&(data.recommendations||!optional(n)));
  return <Inbox.Provider value={{items,current,update,mark,error,busy,navigate,permissions,staff:data.staff,employee:data.employee,
    recommendations:data.recommendations,unread:current.filter(n=>!n.read_at).length}}>{children}</Inbox.Provider>;
}
function Notice({item,close}){
  const {mark,navigate,permissions}=useInbox();
  const a=item.action_info||{},required=a.strength==='Required';
  const source=item.linked_module;
  function go(journey){
    if(!item.read_at&&!item.resolved_at)mark(item,'read');
    close?.();
    if(journey)navigate('Synchrony',a.journey,{task:item.action_key});
    else if(a.treasury)navigate('Finance','',{transaction:{treasury:a.treasury,code:a.code,sheet:a.sheet,party:a.party}});
    else if(a.voucher)navigate('Finance','',{transaction:{id:a.voucher}});
    else if(a.taxonomy)navigate('Taxonomy',item.linked_record_id||'',{taxonomy:{kind:a.taxonomy,market:a.market,branch:a.branch}});
    else navigate(source,item.linked_record_id||'',source==='ATLAS'?{kind:a.kind}:null);
  }
  return <article className="notice" data-priority={item.severity} data-unread={!item.read_at&&!item.resolved_at}>
    <div className="notice-line"><strong>{item.severity} · {a.department||source}</strong>
      <span>{item.resolved_at?'Resolved':item.dismissed_at?'Dismissed':item.read_at?'Read':'Unread'}</span></div>
    <h3>{item.title}</h3>
    <p>{item.message}</p>
    <small>{a.state}{a.assigned?' · '+a.assigned:''}{a.deadline?' · Due '+a.deadline:''} · {when(item.changed_at)}</small>
    {a.impact&&!item.resolved_at&&<small>{required?'Action required':'Recommendation'} · {a.impact}</small>}
    <div className="notice-line">
      {a.journey&&<Button size="sm" variant="primary" onClick={()=>go(true)}>{item.resolved_at?'Journey':'Review action'}<ArrowRight/></Button>}
      {source&&permissions.canViewPage(source)&&a.kind!=='procurement_orders'&&<Button size="sm" onClick={()=>go(false)}>{a.voucher?'Review voucher':source+' '+(item.linked_record_id||'')}</Button>}
      {!item.resolved_at&&item.action_key&&<>
        {!item.dismissed_at&&<Button size="sm" onClick={()=>mark(item,item.read_at?'unread':'read')}>{item.read_at?'Mark unread':'Mark read'}</Button>}
        {optional(item)&&<Button size="sm" onClick={()=>mark(item,item.dismissed_at?'restore':'dismiss')}>{item.dismissed_at?'Restore':'Dismiss'}</Button>}
      </>}
    </div>
  </article>
}
export function NotificationList({close}){
  const {items,current,update,error,busy,recommendations}=useInbox();
  const [tab,setTab]=useState('Active'),[dep,setDep]=useState(''),[urgency,setUrgency]=useState('');
  const source=tab==='Active'?current:tab==='Unread'?current.filter(n=>!n.read_at):tab==='Required'?current.filter(n=>n.action_info?.strength==='Required'):items;
  const matches=source.filter(n=>(!dep||n.action_info?.department===dep)&&(!urgency||n.severity===urgency));
  const groups=new Map();
  for(const item of matches){
    const key=item.action_info?.journey||item.linked_module||'System';
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(item);
  }
  return <div className="notice-stack">
    <div className="notice-line">
      <select aria-label="Notification status" value={tab} onChange={e=>setTab(e.target.value)}>{['Active','Unread','Required','History'].map(x=><option key={x}>{x}</option>)}</select>
      <select aria-label="Notification department" value={dep} onChange={e=>setDep(e.target.value)}><option value="">All departments</option>{[...new Set(items.map(n=>n.action_info?.department).filter(Boolean))].map(d=><option key={d}>{d}</option>)}</select>
      <select aria-label="Notification priority" value={urgency} onChange={e=>setUrgency(e.target.value)}><option value="">Any priority</option>{priorities.map(x=><option key={x}>{x}</option>)}</select>
      <Button variant="icon" aria-label="Refresh notifications" disabled={busy} onClick={()=>update()}><RefreshCw/></Button>
    </div>
    <label><input type="checkbox" checked={recommendations} onChange={e=>update({mode:'preference',recommendations:e.target.checked})}/> Include nonurgent recommendations</label>
    {error&&<p role="alert">{error}</p>}
    {!matches.length&&!error&&<p role="status">{busy?'Updating notifications…':'No notifications match this view.'}</p>}
    {[...groups].map(([key,rows])=><section key={key}><p className="eyebrow">{key} · {rows.length}</p>
      {rows.map(item=><Notice key={item.id} item={item} close={close}/>)}</section>)}
  </div>;
}
export function NotificationBell(){
  const {unread,update,navigate,error}=useInbox();
  const dialog=useRef(null);
  const [open,setOpen]=useState(false);
  const close=()=>dialog.current?.close();
  return <><button className="notice-bell" aria-label="Notifications" aria-description={unread+' unread notifications'} title={unread+' unread notifications'} aria-haspopup="dialog" onClick={()=>{
    setOpen(true);dialog.current.showModal();update();
  }}><Bell size={18}/>{(error||unread>0)&&<span>{error?'!':unread>99?'99+':unread}</span>}</button>
    {createPortal(<dialog ref={dialog} aria-label="Notifications" className="notice-drawer" onClose={()=>setOpen(false)}>
      <div className="notice-line"><h2>Notifications · {unread} unread</h2>
        <Button size="sm" onClick={()=>{close();navigate('Notifications')}}>View all</Button>
        <Button variant="icon" aria-label="Close notifications" onClick={close}><X/></Button></div>
      {open&&<NotificationList close={close}/>}
    </dialog>,document.body)}
  </>;
}

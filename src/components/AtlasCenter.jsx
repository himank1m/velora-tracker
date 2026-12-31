import { journeyUrl, scannedAsset } from '../services/atlasLinks.mjs';
import AtlasMap from './AtlasMap';
import AtlasAssetImport from './AtlasAssetImport';
import AtlasPages from './AtlasPages';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ArrowRightLeft, Check, Download, MapPin, Network, Plus, RefreshCw, ScanLine } from 'lucide-react';
import Button from './Button';
import { DeleteAction } from './DeleteAll';
import { atlasDeleteCommands } from '../services/atlas.mjs';
import { supabase } from '../supabaseClient';
import { project, validate, exceptions, nextStages, identifier, label, openMove, overdue, duration, pathFor, guestAtlasKey } from '../services/atlas.mjs';
import '../atlas.css';

const time = t => t ? new Date(t).toLocaleString() : '—';
const values = Object.values;
const current=records=>values(records).filter(row=>!row.deleted);
const actions = {asset:'Register asset',edit:'Edit asset',place:'Save location',category:'Save category',move:'Create movement',stage:'Record stage',correct:'Correct location',verify:'Verify location',custody:'Transfer custody',ack:'Acknowledge custody',issue:'Report exception',resolve:'Update exception',audit:'Start audit',check:'Verify assets',close:'Close audit',policy:'Save workflow'};
const evidence = ['reference:Reference','notes:Notes','documents:Document Vault IDs or evidence URLs'];
const assetFields = ['type:Asset type','brand:Brand','model:Model','serial:Serial number','vin:VIN or chassis','registration:Registration','image:Image URL','description:Description','purchaseDate:Purchase date:date','price:Purchase price:number','supplier:Supplier','po:Purchase order','ownership:Ownership status','department:Department','employee:Responsible employee','warranty:Warranty',...evidence];
const placeFields = ['address:Address','city:City','state:State','country:Country','lat:Latitude:number','lng:Longitude:number','contact:Contact','department:Department','manager:Location manager','capacity:Capacity:number','maxDays:Stay limit in days:number','description:Description','image:Image URL','metadata:Additional information'];
const tabs=['Overview','Assets','Locations','Movements','Audits','Exceptions','Reports','Deleted'];
const names={deleteAsset:'Asset deleted',restoreAsset:'Asset restored',deletePlace:'Location deleted',restorePlace:'Location restored',asset:'Registered',edit:'Profile updated',correct:'Location corrected',move:'Movement created',check:'Audit observation',verify:'Location observed',custody:'Custody transferred',ack:'Custody acknowledged',issue:'Exception reported',resolve:'Exception reviewed'};
const csvSafe = x => /^[\s]*[=+@-]/.test(String(x)) ? "'"+x : x;
const titleCase = k => k.replace(/([A-Z])/g,' $1').replace(/^./,x=>x.toUpperCase());
function Details({data}) {
  return <dl className="atlas-facts">{Object.entries(data).filter(([k,v])=>v!=='' && v!=null && !['kind','confirmed'].includes(k)).map(([k,v])=>
    <div key={k}><dt>{titleCase(k)}</dt><dd>{Array.isArray(v)?v.join(', '):String(v)}</dd></div>)}</dl>;
}
function Fields({list,initial={}}) {
  return list.map(field=>{
    const [key,text,type='text']=field.split(':');
    return <label key={key}>{text}<input name={key} type={type} step={['lat','lng','price'].includes(key)?'any':undefined}
      min={['capacity','maxDays'].includes(key)?1:key==='price'?0:undefined} max={key==='maxDays'?36500:undefined} defaultValue={initial[key]??''} /></label>;
  });
}
function Select({name,label:caption,options,optional=false,...props}) {
  return <label>{caption}<select name={name} required={!optional} {...props}>
    {optional && <option value="">—</option>}
    {options.map(opt=>typeof opt==='string'?<option key={opt}>{opt}</option>:<option key={opt.id} value={opt.id}>{label(opt)}</option>)}
  </select></label>;
}
function Evidence({vault,guest,record,kind}) {
  const [message,setMessage]=useState('');
  const [saving,setSaving]=useState(false);
  if(!vault)return <small>Document Vault unavailable.</small>;
  const moduleName='ATLAS '+kind;
  const linked=vault.documents.filter(d=>d.linkedModule===moduleName && d.linkedRecordId===record);
  async function attach(event) {
    event.preventDefault();
    const form=event.currentTarget;
    setSaving(true);setMessage('');
    try {
      await vault.upload({file:form.elements.file.files[0],category:'Other',linkedModule:moduleName,linkedRecordId:record,notes:''});
      form.reset();setMessage(guest?'Guest metadata saved. No file uploaded.':'Saved in Document Vault.');
    } catch(e){setMessage(e.message)}
    finally{setSaving(false)}
  }
  return <details className="atlas-evidence"><summary>Document Vault · {linked.length} attachments</summary>
    <small>{guest?'Guest mode records file names only.':'Shared under existing company Document Vault permissions. PDF, PNG, JPG, CSV or DOCX, up to 10 MB.'}</small>
    {linked.map(d=><div key={d.id}>{guest?d.fileName:<Button onClick={()=>vault.openDocument(d).catch(e=>setMessage(e.message))}>{d.fileName}</Button>}</div>)}
    {vault.upload && <form className="atlas-actions" onSubmit={attach}>
      <label>Supporting file<input type="file" name="file" required accept=".pdf,.png,.jpg,.jpeg,.csv,.docx"/></label>
      <Button type="submit" loading={saving}>Attach file</Button>
    </form>}
    <small role="status">{message}</small>
  </details>;
}

function CodeLabel({id,labelScope,guest}) {
  const href=journeyUrl(window.location.origin,labelScope,id);
  const qr=useRef(),bar=useRef();
  const [error,setError]=useState(false);
  useEffect(()=>{
    let active=true;
    import('@bwip-js/browser').then(({qrcode,code128})=>{
      if(!active)return;
      qrcode(qr.current,{bcid:'qrcode',text:href,scale:4,padding:8,backgroundcolor:'FFFFFF'});
      code128(bar.current,{bcid:'code128',text:id,scale:2,height:12,padding:4,backgroundcolor:'FFFFFF'});
    }).catch(()=>setError(true));
    return ()=>{active=false};
  },[id,href]);
  return <div className="atlas-code">{error?'Label unavailable':<><canvas ref={qr} aria-label="QR code"/><canvas ref={bar} aria-label="Code 128"/></>}<strong>{id}</strong>
    <a href={href} style={{color:'#174785'}}>Open full history</a>
    {guest && <small>Guest history is only available in this browser.</small>}
    {['localhost','127.0.0.1'].includes(window.location.hostname) && <small>Local preview · Generate labels on the hosted site for phone access.</small>}
    </div>;
}
function Scan({onCode}) {
  const video=useRef(null);
  const [camera,setCamera]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{
    if(!camera)return;
    let stream, stopped=false, timer;
    async function start() {
      try {
        const detector=new window.BarcodeDetector({formats:['qr_code','code_128']});
        stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}}});
        if(stopped){stream.getTracks().forEach(t=>t.stop());return}
        video.current.srcObject=stream;
        await video.current.play();
        while(!stopped){
          const hits=await detector.detect(video.current);
          if(stopped)return;
          if(hits.length){setCamera(false);onCode(hits[0].rawValue);return}
          await new Promise(resolve=>{timer=setTimeout(resolve,300)});
        }
      } catch {if(!stopped){setCamera(false);setError('Camera unavailable. Enter or scan the ID with a keyboard scanner.')}}
    }
    start();
    return ()=>{stopped=true;clearTimeout(timer);stream?.getTracks().forEach(t=>t.stop())};
  },[camera]);
  return <div className="atlas-scan">
    <input aria-label="Scan asset ID" placeholder="Scan ID + Enter" onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();onCode(e.target.value);e.target.value=''}}}/>
    {'BarcodeDetector' in window && <Button type="button" onClick={()=>setCamera(!camera)}><ScanLine/>{camera?'Stop':'Camera'}</Button>}
    {camera && <video muted playsInline ref={video}/>}{error && <small>{error}</small>}
  </div>;
}

function Bars({title,items,group,onPick}) {
  const counts=new Map();
  for(const item of items) {const k=group(item);counts.set(k,(counts.get(k)||0)+1)}
  const rows=[...counts].sort((a,b)=>b[1]-a[1]);
  return <article className="atlas-box"><h3>{title}</h3>{!rows.length && <small>No records yet</small>}
    {rows.map(([key,n])=><button className="atlas-bar" key={key} onClick={()=>onPick(key)}>
      <span>{key}</span><progress value={n} max={rows[0][1]}/><b>{n}</b>
    </button>)}</article>;
}

function AssetRecord({model,id,children}) {
  const asset=model.assets[id];
  const history=useRef(null);
  const details=useRef(null);
  const place=key=>pathFor(model.places,key).map(site=>site.name).join(' / ')||key;
  const move=asset.active;
  const jump=ref=>ref.current?.scrollIntoView({block:'start'});
  return <section className="atlas page-stack atlas-reader">
    <article className="atlas-box">
      <p className="eyebrow">ATLAS / {asset.profile.category} / Read only</p>
      <h2>{asset.profile.name} · {id}</h2>
      {asset.deleted&&<p role="status">Deleted {time(asset.deleted.at)} · Historical record</p>}
      <p><MapPin size={16}/> {place(asset.location)}</p>
      <Details data={{status:asset.profile.status,custodian:asset.custodian||'Unassigned',hereSince:time(asset.since),
        lastVerifiedHere:time(asset.verified?.at),lastObservation:asset.observed && place(asset.observed.location)+' · '+time(asset.observed.at),
        movement:move?.status,nextDestination:move && place(move.destination),expectedArrival:move?.eta && time(move.eta)}}/>
      <div className="atlas-actions">
        <Button onClick={()=>jump(details)}>Asset details</Button>
        <Button variant="primary" onClick={()=>jump(history)}>History · {asset.events.length}</Button>
        {children}
      </div>
    </article>
    <article ref={details} className="atlas-box">
      <h2>Asset details</h2>
      <Details data={{...asset.profile,location:place(asset.location),custodian:asset.custodian||'Unassigned'}}/>
      {asset.profile.image && /^https:\/\//i.test(asset.profile.image) && <a href={asset.profile.image} target="_blank" rel="noreferrer">View asset image</a>}
    </article>
    <article ref={history} className="atlas-box">
      <h2>Asset journey</h2>
      <small>{asset.events.length} events · Newest first</small>
      <ol className="atlas-timeline">{asset.events.slice().reverse().map(({seq,at,actor,data,location})=>{
        const movement=['move','stage'].includes(data.kind) && model.moves[data.id];
        const observed=location||data.location;
        return <li key={seq}><details open>
          <summary><strong>{data.kind==='stage'?data.status:names[data.kind]||titleCase(data.kind)}</strong>
            <small>{time(at)}</small></summary>
          {movement && <p>{place(movement.origin)} → {place(movement.destination)}</p>}
          {observed && <p>{place(observed)}</p>}
          <small>Recorded by {actor}</small>
          <Details data={data}/>
        </details></li>;
      })}</ol>
    </article>
  </section>;
}

export function EmployeeJourney({company,id,close,openAtlas}) {
  const [result,setResult]=useState(null);
  const [attempt,retry]=useState(0);
  useEffect(()=>{
    let cancelled=false;
    async function load() {
      try {
        const {data,error}=await supabase.rpc('atlas_employee_journey',{company,asset_id:id});
        if(error)throw error;
        const model=project(data);
        if(!cancelled)setResult(model.assets[id]?model:false);
      } catch {
        if(!cancelled)setResult(false);
      }
    }
    load();
    return ()=>{cancelled=true};
  },[company,id,attempt]);
  if(result===null)return <p role="status">Loading asset history…</p>;
  if(!result)return <div className="app-message" role="alert">
    Asset history unavailable. Check the label and sign in with your verified employee account.
    <Button onClick={()=>{setResult(null);retry(x=>x+1)}}>Retry</Button><Button onClick={close}>Close</Button>
  </div>;
  return <AssetRecord model={result} id={id}>{openAtlas && <Button onClick={openAtlas}>Open in ATLAS</Button>}<Button onClick={close}>Close</Button></AssetRecord>;
}

export default function AtlasCenter({journeyId,clearJourney,labelScope,company,companyName,ready,guest,role,vehicles,shipments,exportCsv,confirm,searchRequest,vault}) {
  const [events,setEvents]=useState([]);
  const [loaded,setLoaded]=useState(false);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [screen,setScreen]=useState({tab:'Overview'});
  const [filters,setFilters]=useState({});
  const [positions,setPositions]=useState({});
  const [gpsError,setGpsError]=useState(false);
  const [now,setNow]=useState(Date.now);
  const lock=useRef(false);
  const key=guestAtlasKey(company);
  const {tab,id,form}=screen;
  const manager=['CEO','Company Manager'].includes(role);
  const manage=manager || role==='Inventory Manager';
  const model=useMemo(()=>project(events),[events]);
  const {assets,places,moves,audits,categories,policy}=model;
  const list=current(assets), sites=current(places), transfers=values(moves).reverse(), active=transfers.filter(openMove);
  const alerts=exceptions(model,now);
  const pending=alerts.filter(x=>x.status!=='Resolved');
  const site=places[id],asset=assets[id],movement=moves[id],audit=audits[id];
  const go=(tab,id='',options={})=>{if(journeyId)clearJourney();setError('');setScreen({tab,id,...options});setFilters(options.filters||{});window.scrollTo(0,0)};
  const edit=(kind,initial={})=>{setScreen({...screen,form:{kind,initial}});setError('');window.scrollTo(0,0)};
  const fromGuest=()=>JSON.parse(localStorage.getItem(key)||'[]');
  async function importAssets(entries,revision) {
    if(!manage || (!guest&&(!ready||!company)))throw Error('Active inventory access required.');
    if(lock.current)throw Error('Wait for ATLAS to finish syncing.');
    if(revision!==(events.at(-1)?.seq||0))throw Error('ATLAS changed. Choose the file again.');
    lock.current=true;
    setBusy(true);
    setError('');
    try {
      let delta;
      if(guest){
        const journal=fromGuest();
        if(JSON.stringify(journal)!==JSON.stringify(events))throw Error('Workspace changed. Refresh ATLAS and choose the file again.');
        const at=new Date().toISOString();
        delta=entries.map((data,i)=>({seq:revision+i+1,actor:'Guest',at,data}));
        localStorage.setItem(key,JSON.stringify(journal.concat(delta)));
      }else{
        const {data,error}=await supabase.rpc('atlas_import_assets',{p_company:company,p_since:revision,p_assets:entries});
        if(error)throw error;
        delta=data;
      }
      setEvents(events.concat(delta));
      setFilters({});
      setNow(Date.now());
      window.dispatchEvent(new Event('velora:activity'));
    }finally{
      lock.current=false;
      setBusy(false);
    }
  }
  async function clearAtlas(kind, snapshot = null) {
    if (!manager || (!guest && (!ready || !company))) throw Error('Active company manager access required.');
    if (lock.current) throw Error('Wait for ATLAS to finish syncing.');
    lock.current = true;
    try {
      let journal = guest ? fromGuest() : events;
      if (!guest && snapshot === null) {
        const {data,error} = await supabase.rpc('atlas_sync',{company,since:journal.at(-1)?.seq || 0,command:null});
        if (error) throw error;
        journal = journal.concat(data);
      }
      const since = journal.at(-1)?.seq || 0;
      const commands = atlasDeleteCommands(journal,kind,role);
      const ids = commands.map(command => command.id);
      const stamp = JSON.stringify([company,kind,since,ids]);
      if (snapshot === null) {
        setEvents(journal);
        return {count:ids.length,snapshot:stamp};
      }
      if (!ids.length || stamp !== snapshot) throw Error('ATLAS changed. Review the list again.');
      let delta;
      if (guest) {
        const at = new Date().toISOString();
        delta = commands.map((data,i) => ({seq:since+i+1, actor:'Guest', at, data}));
        localStorage.setItem(key,JSON.stringify(journal.concat(delta)));
      } else {
        const {data,error} = await supabase.rpc('atlas_delete_batch',{
          p_company:company,p_since:since,p_kind:kind,p_ids:ids,
        });
        if (error) throw error;
        delta = data;
      }
      setEvents(journal.concat(delta));
      setError('');
      go(tab);
      window.dispatchEvent(new Event('velora:activity'));
      return {deleted:ids.length};
    } finally {
      lock.current = false;
    }
  }
  const clearButton = kind => manager && <DeleteAction reversible register={kind}
    label={kind === 'deletePlace' ? 'locations' : 'assets'}
    scope={{companyName,guest,disabled:busy || (!guest && !ready),run:clearAtlas}} />;
  async function sync(command=null,after) {
    if(lock.current || (!guest&&!ready))return;
    lock.current=true;setBusy(true);setError('');
    try {
      if(command)validate(model,command,role);
      let next;
      if(guest) {
        next=fromGuest();
        if(command){
          if(next.length!==events.length) throw Error('Workspace changed. Refresh before retrying.');
          next.push({seq:next.length+1,actor:'Guest',at:new Date().toISOString(),data:command});
          localStorage.setItem(key,JSON.stringify(next));
        }
      } else {
        const {data,error}=await supabase.rpc('atlas_sync',{company,since:events.at(-1)?.seq||0,command});
        if(error) throw error;
        next=events.concat(data);
      }
      setEvents(next);setLoaded(true);setNow(Date.now());
      if(command)window.dispatchEvent(new Event('velora:activity'));
      if(after)after();
    } catch(e){setError(e.message || 'Unable to sync ATLAS.')}
    finally {lock.current=false;setBusy(false)}
  }
  useEffect(()=>{if(guest||ready)sync()},[ready,guest]);
  useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),60000);return ()=>clearInterval(timer)},[]);
  function deletionButton(unit,row){
    if(!manager)return null;
    const restore=!!row.deleted;
    const label=(restore?'Restore ':'Delete ')+(unit?'asset':'location');
    const command={kind:(restore?'restore':'delete')+(unit?'Asset':'Place'),id:row.id,confirmed:true};
    async function change(){
      try{validate(model,command,role)}catch(e){setError(e.message);window.scrollTo(0,0);return}
      const name=unit?row.profile.name:row.name;
      const message=name+' ('+row.id+') · '+(restore?'Return this record to ATLAS with its previous details?':
        'Remove from active ATLAS views? History and IDs are preserved. You can restore it from Deleted.'+(unit?' Inventory quantities will stay unchanged.':''));
      if(await confirm({title:label+'?',message,confirmLabel:label})){
        await sync(command,()=>go(unit?'Assets':'Locations',restore?row.id:''));
      }
    }
    return <Button variant={restore?'secondary':'destructive'} disabled={busy} onClick={change}>{label}</Button>;
  }
  async function submit(p) {
    const {kind,id}=p;
    if(kind==='correct' || (kind==='stage' && p.status==='Completed')){
      const m=moves[id];
      const message=kind==='correct'?id+' · '+p.origin+' → '+p.location:m.ids.join(', ')+' · '+m.origin+' → '+m.destination;
      if(!await confirm({title:'Update recorded location?',message,confirmLabel:'Confirm location'}))return;
      p.confirmed=true;
    }
    await sync(p,()=>{
      if(['place','asset','edit','move','audit','stage','check','close'].includes(kind)){
        const target={place:'Locations',asset:'Assets',edit:'Assets',move:'Movements',stage:'Movements',audit:'Audits',check:'Audits',close:'Audits'};
        go(target[kind],id);
      }else go(tab,screen.id);
    });
  }

  useEffect(()=>{
    if(!loaded || !journeyId)return;
    if(!assets[journeyId]){setError('Asset not found in this workspace. Check the QR label.');return}
    setScreen({tab:'Assets',id:journeyId,historyFirst:true});
    window.scrollTo(0,0);
  },[loaded,journeyId]);
  useEffect(()=>{
    if (!searchRequest) return;
    if(searchRequest.movementId)go('Movements',searchRequest.movementId);
    else if(searchRequest.assetId)go('Assets',searchRequest.assetId);
    else go('Assets','',{filters:{q:searchRequest.query}});
  },[searchRequest]);
  useEffect(()=>{
    if (guest || !ready || !loaded || !['Locations','Assets'].includes(tab)) return;
    let stopped=false;
    async function refresh(){
      if (document.hidden) return;
      const {data,error}=await supabase.rpc('atlas_positions',{company});
      if(stopped)return;
      setGpsError(Boolean(error));setPositions(data||{});
    }
    refresh();
    const timer=setInterval(refresh,60000);
    return ()=>{stopped=true;clearInterval(timer)};
  },[guest,ready,company,loaded,tab]);
  const setFilter=(key,value)=>setFilters(old=>({...old,[key]:value}));
  const find=(key,value)=>go('Assets','',{filters:{[key]:value}});
  const atSite=location=>list.filter(a=>a.location===location);
  const route=m=>m.origin+' → '+m.destination;
  const link=(tab,id,text=id)=><button type="button" className="atlas-link" onClick={()=>go(tab,id)}>{text}</button>;
  const matches=a=>{
    const f=filters;
    const fields={...a.profile,location:a.location,custodian:a.custodian,stage:a.last?.status || 'Stationary'};
    if(['location','category','status','department','employee','stage'].some(k=>f[k] && fields[k]!==f[k]))return false;
    if(f.due && !alerts.some(x=>x.id===a.id && x.title==='Verification due'))return false;
    if((f.from||f.until)&&!a.events.some(e=>inRange(e.at)))return false;
    return !f.q || [...values(fields),places[a.location]?.name,...a.events.flatMap(e=>{
      const m=moves[e.data.id];return [e.data.id,e.data.location,places[e.data.location]?.name,m?.origin,m?.destination,places[m?.origin]?.name,places[m?.destination]?.name];
    })].join(' ').toLowerCase().includes(f.q.toLowerCase());
  };
  function inRange(at) {
    const d=new Date(at);
    const day=new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,10);
    return (!filters.from||day>=filters.from)&&(!filters.until||day<=filters.until);
  }
  const filtered=list.filter(matches);
  const movementRows=transfers.filter(m=>!filters.stage || ({
    active:openMove(m),late:overdue(m,now),transit:!!m.dispatched&&!m.arrived,
    receipt:!!m.dispatched&&!m.events.some(e=>e.data.status==='Received'),
    dispatch:['Approved','Ready for dispatch'].includes(m.status),approval:['Requested','Awaiting approval'].includes(m.status)&&m.approval,
  }[filters.stage] ?? m.status===filters.stage));
  const dates=<><label>From<input type="date" value={filters.from||''} onChange={e=>setFilter('from',e.target.value)}/></label>
    <label>Through<input type="date" value={filters.until||''} onChange={e=>setFilter('until',e.target.value)}/></label></>;
  function assetTable(rows) {
    return rows.length?<div className="table-shell"><table><thead><tr>{['Asset','Recorded location','Status','Latest movement','Last verified here','Custodian'].map(x=><th key={x}>{x}</th>)}</tr></thead>
      <tbody>{rows.map(a=><tr key={a.id}><td>{link('Assets',a.id,a.profile.name)}<small>{a.id} · {a.profile.category}</small></td>
        <td>{link('Locations',a.location,places[a.location].name)}</td><td>{a.deleted?'Deleted':a.profile.status}</td>
        <td>{a.last?link('Movements',a.last.id,a.last.status+' · '+a.last.id):'—'}</td><td>{time(a.verified?.at)}</td><td>{a.custodian||'—'}</td></tr>)}</tbody></table></div>
      :<p className="atlas-note">No matching assets.</p>;
  }
  function moveList(rows) {
    return rows.length?rows.map(m=><button className="atlas-row" key={m.id} onClick={()=>go('Movements',m.id)}>
      <span><b>{route(m)}</b><small>{m.id} · {m.ids.length} assets</small></span>
      <span>{m.status}<small>{overdue(m,now)?'Overdue · ':''}ETA {time(m.eta)}</small></span><ArrowRight/></button>):<small>No movements.</small>;
  }
  function timeline(rows) {
    return <ol className="atlas-timeline">{rows.slice().reverse().map(({seq,actor,at,data:p,location})=>{
      const m=['move','stage'].includes(p.kind)?moves[p.id]:null;
      return <li key={seq}><details><summary><span>{p.kind==='stage'?p.status:names[p.kind]||titleCase(p.kind)}
        {m?' · '+route(m):p.location||location?' · '+(p.location||location):''}</span><small>{time(at)}</small></summary>
        <p>Recorded by {actor}</p>
        {m && <div className="atlas-actions">{link('Movements',m.id)}{link('Locations',m.origin)}<ArrowRight/>{link('Locations',m.destination)}<small>{duration(m.dispatched,m.arrived)}</small></div>}
        <Details data={p}/></details></li>;
    })}</ol>;
  }
  function tree(parent='') {
    return sites.filter(p=>(p.parent||'')===parent).map(p=><div key={p.id}>
      <button className="atlas-row" aria-pressed={p.id===id} onClick={()=>go('Locations',p.id)}><MapPin/><span>{p.name}<small>{p.type} · {p.status}</small></span><b>{atSite(p.id).length}</b></button>
      {sites.some(x=>x.parent===p.id)&&<details open><summary>Sub-locations</summary>{tree(p.id)}</details>}
    </div>);
  }
  const finished=transfers.filter(m=>m.completed);
  const metrics=[
    ['Registered assets',list.length,()=>go('Assets')],['Locations',sites.length,()=>go('Locations')],
    ['In transit',active.filter(m=>m.dispatched&&!m.arrived).reduce((n,m)=>n+m.ids.length,0),()=>moveFilter('transit')],
    ['Open exceptions',pending.length,()=>go('Exceptions')],['Movements',transfers.length,()=>go('Movements')],
    ['Completed',finished.length,()=>moveFilter('Completed')],['Active',active.length,()=>moveFilter('active')],
    ['Overdue',active.filter(m=>overdue(m,now)).length,()=>moveFilter('late')],
    ['Awaiting approval',active.filter(m=>['Requested','Awaiting approval'].includes(m.status)&&m.approval).length,()=>moveFilter('approval')],
    ['Awaiting dispatch',active.filter(m=>['Approved','Ready for dispatch'].includes(m.status)).reduce((n,m)=>n+m.ids.length,0),()=>moveFilter('dispatch')],
    ['Awaiting receipt',active.filter(m=>m.dispatched&&m.status!=='Received').reduce((n,m)=>n+m.ids.length,0),()=>moveFilter('receipt')],
    ['Verification due',alerts.filter(x=>x.title==='Verification due').length,()=>find('due',true)],
  ];
  function moveFilter(stage){go('Movements','',{filters:{stage}})}
  const historyPanel=asset && <article className="atlas-box"><h2>Asset journey</h2><p>Newest event first · Expand a stop for evidence and personnel.</p>{timeline(asset.events)}</article>;
  const decode=raw=>scannedAsset(raw,window.location.origin,labelScope);
  const scan=code=>{const key=decode(code);if(key && assets[key])go('Assets',key,{historyFirst:true});else setError('Unknown asset ID')};
  if(journeyId && asset && id===journeyId && screen.historyFirst && !form){
    return <AssetRecord model={model} id={id}>
      <Button onClick={()=>go('Assets',id)}>Open in ATLAS</Button>
    </AssetRecord>;
  }
  return <section className="atlas page-stack">
    <header className="section-heading"><div><p className="eyebrow">Inventory / ATLAS</p>
      <h1>Asset command centre</h1><p>{guest?'Guest records · This browser only':'Company records · Revision '+(events.at(-1)?.seq||0)} · Recorded locations, no live GPS</p></div>
      <div className="atlas-actions"><Button variant="icon" aria-label="Refresh ATLAS" disabled={busy} onClick={()=>sync()}><RefreshCw/></Button>
        {loaded && manage && <Button onClick={()=>edit('place')}><MapPin/>New location</Button>}
        {loaded && manage && <Button variant="primary" disabled={!sites.length} onClick={()=>edit('asset')}><Plus/>Register asset</Button>}
        {loaded && <Button disabled={!list.length} onClick={()=>edit('move')}><ArrowRightLeft/>New movement</Button>}</div>
    </header>
    {!guest&&!ready && <p role="status">Waiting for an active company workspace.</p>}
    {gpsError && <p role="status">Tracker observations unavailable. Showing recorded sites only.</p>}
    {busy && <p role="status">Syncing ATLAS…</p>}
    {error && <p className="app-message error" role="alert">{error}</p>}
    {loaded && <>
      <nav className="atlas-tabs" aria-label="ATLAS views">{tabs.map(t=><button key={t} aria-current={t===tab?'page':undefined} onClick={()=>go(t)}>{t}{t==='Exceptions'?' · '+pending.length:''}</button>)}</nav>
      {form ? <Editor decode={decode} key={JSON.stringify([form.kind,form.initial.id])} {...form} model={model} submit={submit} busy={busy} vehicles={vehicles} shipments={shipments} cancel={()=>go(tab,id)}/> : <>
      {tab==='Deleted' && <article className="atlas-box">
        <h2>Deleted records</h2>
        <p>History and IDs are preserved. Restore parent locations before their sub-locations and assets.</p>
        {[[true,assets],[false,places]].map(([unit,records])=>{
          const rows=values(records).filter(x=>x.deleted).sort((a,b)=>b.deleted.seq-a.deleted.seq);
          return <React.Fragment key={String(unit)}><h3>{unit?'Assets':'Locations'} · {rows.length}</h3>
            {rows.map(row=><div key={row.id} className="atlas-row">
              <span>{link(unit?'Assets':'Locations',row.id,unit?row.profile.name:row.name)}<small>{row.id} · {time(row.deleted.at)}</small></span>
              <span>{unit?'Last location · '+row.location:row.parent?'Parent · '+row.parent:'Top level'}</span>
              {deletionButton(unit,row)}
            </div>)}
          </React.Fragment>
        })}
      </article>}
      {tab==='Overview' && <>
        {!sites.length && <article className="atlas-box"><Network/><h2>Start your location network</h2><p>{manage?'Create a site, register each physical item, then dispatch your first movement.':'Ask an inventory manager to create the first location.'}</p></article>}
        <div className="atlas-metrics">{metrics.map(([text,count,click])=><button key={text} onClick={click}><small>{text}</small><strong>{count}</strong></button>)}</div>
        <div className="atlas-columns">
          <Bars title="Assets by site" items={list} group={a=>a.location} onPick={k=>go('Locations',k)}/>
          <Bars title="Categories" items={list} group={a=>a.profile.category} onPick={k=>find('category',k)}/>
          <Bars title="Movement stages" items={transfers} group={m=>m.status} onPick={moveFilter}/>
          <Bars title="Movements created · UTC month" items={transfers} group={m=>m.created.slice(0,7)} onPick={month=>go('Movements','',{filters:{month}})}/>
        </div>
        <article className="atlas-box"><h3>Movement workflow</h3><p>{policy.approval?'Manager approval required':'Direct dispatch permitted'} · Verify every {policy.days} days</p>
          {manager && <Button onClick={()=>edit('policy',policy)}>Configure workflow</Button>}</article>
      </>}
      {tab==='Assets' && (asset ? <>
        {screen.historyFirst && <><h2>{asset.profile.name} · {asset.id}</h2>
          <p>Recorded location · {pathFor(places,asset.location).map(x=>x.name).join(' / ')}</p>{historyPanel}</>}
        <article className="atlas-box">
          <div className="atlas-actions"><Button onClick={()=>go('Assets')}>All assets</Button>
            {asset.deleted?<p>Deleted {time(asset.deleted.at)} · Historical record</p>:<>
            {manage && <Button onClick={()=>edit('edit',asset.profile)}>Edit asset</Button>}
            <Button onClick={()=>edit('verify',{id,location:asset.location})}>Verify location</Button>
            <Button disabled={!!asset.active} onClick={()=>edit('move',{origin:asset.location,ids:[id]})}>Transfer</Button>
            {manager && <Button disabled={!!asset.active} onClick={()=>edit('correct',{id,origin:asset.location})}>Correct location</Button>}
            {manage && <Button onClick={()=>edit('custody',{id})}>Transfer custody</Button>}
            {asset.custodian && <Button onClick={()=>submit({kind:'ack',id,name:asset.custodian})}>Acknowledge custody</Button>}
            <Button onClick={()=>edit('issue',{id})}>Report exception</Button></>}
            {deletionButton(true,asset)}
          </div>
          <div className="atlas-columns"><div><p className="eyebrow">{asset.id} / {asset.profile.category}</p><h2>{asset.profile.name}</h2>
            <h3><MapPin/>{link('Locations',asset.location,pathFor(places,asset.location).map(x=>x.name).join(' / '))}</h3>
            <Details data={{status:asset.profile.status,custodian:asset.custodian||'Unassigned',since:time(asset.since),timeHere:duration(asset.since,new Date(now).toISOString()),verifiedHere:time(asset.verified?.at),lastObservation:asset.observed?asset.observed.location+' · '+asset.observed.method+' · '+time(asset.observed.at):'None'}}/>
            {positions[id] && <div><h3>Last known GPS observation</h3>
              <Details data={{source:positions[id].source, coordinates:positions[id].lat+', '+positions[id].lng,observed:time(positions[id].observed),accuracy:positions[id].accuracy_m==null?'Not supplied':positions[id].accuracy_m+' m'}}/></div>}
            {asset.active && <p>Expected destination {link('Locations',asset.active.destination)} · {link('Movements',asset.active.id,asset.active.status)} · ETA {time(asset.active.eta)}</p>}</div>
            <CodeLabel id={id} labelScope={labelScope} guest={guest}/></div>
          {asset.profile.image && /^https:\/\//i.test(asset.profile.image) && <a href={asset.profile.image} target="_blank" rel="noreferrer">View asset image</a>}
          {!asset.deleted&&<Evidence key={id} vault={vault} guest={guest} kind="asset" record={id}/>}
          <details><summary>Identity and business details</summary><Details data={{...asset.profile,custodian:asset.custodian,location:asset.location}}/></details>
        </article>
        {!screen.historyFirst && historyPanel}
      </> : <>
        <div className="atlas-actions"><input type="search" aria-label="Search ATLAS" placeholder="ID, VIN, supplier, location or movement" value={filters.q||''} onChange={e=>setFilter('q',e.target.value)}/>
          <Scan onCode={scan}/>{manage && <Button onClick={()=>edit('category')}>New category</Button>}
          <Button onClick={()=>setFilters({})}>Clear filters</Button>{clearButton('deleteAsset')}</div>
        {manage&&<AtlasAssetImport {...{model,vehicles,role,exportCsv,importAssets}} revision={events.at(-1)?.seq||0} disabled={busy||(!guest&&!ready)}/>}
        <details className="atlas-box"><summary>Filters · {filtered.length} assets</summary>
          <div className="atlas-fields">{['location','category','status','stage','department','employee'].map(k=>
            <Select key={k} optional label={titleCase(k)} options={k==='location'?sites:[...new Set(list.map(a=>k==='stage'?a.last?.status||'Stationary':a.profile[k]).filter(Boolean))]} value={filters[k]||''} onChange={e=>setFilter(k,e.target.value)}/>)}{dates}</div></details>
        <AtlasPages rows={filtered} label="Asset register" key={JSON.stringify(filters)}>{assetTable}</AtlasPages>
      </>)}
      {tab==='Locations' && <>
        <div className="atlas-actions">{clearButton('deletePlace')}</div>
        <article className="atlas-box"><h2>Spatial command centre</h2>
          <AtlasMap places={sites} assets={list} positions={positions} moves={active} now={now} select={k=>go('Locations',k)} openAsset={k=>go('Assets',k)} openMovement={k=>go('Movements',k)} selected={id}/></article>
        <div className="atlas-split"><article className="atlas-box atlas-tree"><h3>Network · {sites.length} locations</h3>{tree()}</article>
          <article className="atlas-box">{site ? <>
            <p className="eyebrow">{pathFor(places,id).map(p=>p.name).join(' / ')}</p><h2>{site.name}</h2>
            <div className="atlas-actions">{site.deleted?<p>Deleted {time(site.deleted.at)} · Historical record</p>:<>
              {manage && <Button onClick={()=>edit('place',site)}>Edit location</Button>}
              {manage && <Button onClick={()=>edit('place',{parent:id})}>Add sub-location</Button>}
              <Button disabled={site.status!=='Active'} onClick={()=>edit('audit',{location:id})}>Start audit</Button></>}{deletionButton(false,site)}</div>
            {site.image && /^https:\/\//i.test(site.image) && <a href={site.image} target="_blank" rel="noreferrer">View site image</a>}
            <Details data={site}/>
            <h3>On site · {atSite(id).length}{site.capacity?' / '+site.capacity+' ('+Math.round(100*atSite(id).length/site.capacity)+'%)':''}</h3>
            <p>{[...new Set(atSite(id).map(a=>a.profile.category))].join(' · ')}</p>
            <AtlasPages rows={atSite(id)} label="On-site assets" key={id}>{assetTable}</AtlasPages>
            <h3>Incoming</h3>{moveList(active.filter(m=>m.destination===id))}
            <h3>Outgoing</h3>{moveList(active.filter(m=>m.origin===id))}
            <h3>Open exceptions</h3>{pending.filter(x=>x.location===id).map(x=><p key={x.key}>{link('Assets',x.id)} · {x.title}</p>)}
            <h3>Recent activity</h3>{timeline(events.filter(e=>['place','deletePlace','restorePlace'].includes(e.data.kind)&&e.data.id===id||[e.data.location,e.data.origin,e.data.destination,moves[e.data.id]?.destination,moves[e.data.id]?.origin].includes(id)).slice(-6))}
          </>:<p>Select a location to see assets, capacity and movement activity.</p>}</article></div>
      </>}
      {tab==='Movements' && <article className="atlas-box">{movement ? <>
        <p className="eyebrow">{id} · {movement.status}</p><h2>{link('Locations',movement.origin)} → {link('Locations',movement.destination)}</h2>
        <p>Recorded at origin until completion · Arrival uses the first arrival or receipt confirmation.</p>
        <Details data={{...movement,events:null,ids:null,elapsed:duration(movement.dispatched,movement.arrived)}}/>
        {movement.shipment && <p>{shipments.find(x=>x.shipmentId===movement.shipment)?.status || 'Shipment status unavailable'}</p>}
        {assetTable(movement.ids.map(k=>assets[k]))}
        <div className="atlas-actions">{nextStages(movement,manager).map(s=><Button key={s} disabled={busy} variant={s==='Completed'?'primary':'secondary'} onClick={()=>edit('stage',{id,status:s})}>{s}</Button>)}</div>
        <Evidence key={id} vault={vault} guest={guest} kind="movement" record={id}/>
        {timeline(movement.events)}
      </>:<>
        <h2>Movement register · {filters.stage||filters.month||'All'}</h2>
        <p>Mean dispatch to arrival · {finished.length?Math.round(finished.reduce((sum,m)=>sum+Date.parse(m.arrived)-Date.parse(m.dispatched),0)/finished.length/60000)+' min':'—'}</p>
        {moveList(movementRows.filter(m=>!filters.month||m.created.startsWith(filters.month)))}
      </>}</article>}
      {tab==='Audits' && <article className="atlas-box">
        <div className="atlas-actions"><h2>Location audits</h2><Button disabled={!sites.length} onClick={()=>edit('audit')}>Start audit</Button></div>
        {audit && <>
          <h3>{audit.id} · {link('Locations',audit.location)}</h3>
          <p>Expected {audit.expected.length} · Verified {audit.expected.filter(k=>audit.checks[k]).length} · Unexpected {Object.keys(audit.checks).filter(k=>!audit.expected.includes(k)).length}</p>
          {!audit.closed && <div className="atlas-actions"><Button onClick={()=>edit('check',{id})}>Verify assets</Button>
            <Scan onCode={code=>{const key=decode(code);if(key)submit({kind:'check',id,ids:[key],method:'Scan'});else setError('Invalid label for this workspace.')}}/>
            <Button onClick={()=>edit('close',{id})}>Close audit</Button></div>}
          {[...new Set([...audit.expected,...Object.keys(audit.checks)])].map(k=><p key={k}>{link('Assets',k)} · {!audit.expected.includes(k)?'Unexpected':audit.checks[k]?'Verified':'Missing verification'} · {time(audit.checks[k]?.at)} {audit.checks[k]?.actor}</p>)}
        </>}
        {values(audits).reverse().map(x=><button className="atlas-row" key={x.id} onClick={()=>go('Audits',x.id)}>{x.location} · {x.id}<small>{x.closed?'Closed':'Open'} · {time(x.at)}</small></button>)}
      </article>}
      {tab==='Exceptions' && <article className="atlas-box"><h2>Exceptions · {pending.length} open</h2>
        {!alerts.length && <p>No current issues detected.</p>}
        {alerts.map(x=><div key={x.key} className="atlas-row"><span>{x.severity} · {x.title}<small>{time(x.at)} · {x.status} · {x.resolution?.reason}</small></span>
          <span>{link('Assets',x.id)} · {link('Locations',x.location)}<small>{assets[x.id]?.custodian||assets[x.id]?.profile.employee||'Unassigned'}</small></span>
          <Button onClick={()=>edit('resolve',{id:x.id,issue:x.key})}>Review</Button></div>)}</article>}
      {tab==='Reports' && <Reports {...{events,model,alerts,dates,filters,setFilter,inRange,exportCsv,now}}/>}
      </>}
    </>}
  </section>;
}
function Editor({decode,kind,initial,model,submit,busy,vehicles,shipments,cancel}) {
  const {assets,places,categories,moves,policy}=model;
  const [origin,setOrigin]=useState(initial.origin||current(places)[0]?.id||'');
  const [chosen,setChosen]=useState(initial.ids||[]);
  const [category,setCategory]=useState(initial.category||'');
  const [code]=useState(()=>initial.id||identifier(kind[0].toUpperCase()));
  const [scanError,setScanError]=useState('');
  const [stock,setStock]=useState(null);
  const active=current(places).filter(p=>p.status==='Active');
  const eligible=current(assets).filter(a=>kind==='check'||(a.location===origin && !a.active));
  const categoryDef=values(categories).find(c=>c.name===category);
  const forAsset=['asset','edit'].includes(kind);
  const fields={...initial,...(stock?{brand:stock.brand,model:stock.model,price:stock.purchasePrice,vin:stock.vin}: {})};
  const movement=kind==='stage'?moves[initial.id]:null;
  function save(e) {
    e.preventDefault();
    const form=Object.fromEntries([...new FormData(e.currentTarget)].map(([k,v])=>[k,v.trim()]));
    const p={...initial,...form,kind,id:(form.id||code).toUpperCase()};
    if(kind==='place')delete p.deleted;
    if(kind==='place' && !initial.id && places[p.id]){e.currentTarget.elements.id.setCustomValidity('Location ID already exists');e.currentTarget.reportValidity();return}
    if(kind==='policy'){p.approval=form.approval==='on';p.id='RULES'}
    if(kind==='move'){p.approval=policy.approval;if(p.eta)p.eta=new Date(p.eta).toISOString()}
    if(kind==='move'||kind==='check')p.ids=chosen;
    if(kind==='edit'){delete p.location;delete p.custodian}
    submit(p);
  }
  return <form className="atlas-box" onSubmit={save}>
    <div className="atlas-actions"><h2>{movement?initial.status:actions[kind]}</h2><small>{code}</small></div>
    {movement && <p>{movement.origin} → {movement.destination} · {movement.ids.join(', ')} · Your identity and the current time will be recorded.</p>}
    {kind==='close' && <p>Freeze this audit and flag any missing verifications. No assets will be relocated.</p>}
    <div className="atlas-fields">
      {['place','asset','edit','category'].includes(kind)&&<>
        <label>Record ID<input name="id" onChange={e=>e.target.setCustomValidity('')} required maxLength={64} pattern="[A-Za-z0-9_\-]+" readOnly={!!initial.id} defaultValue={code}/></label>
        <label>Name<input name="name" required defaultValue={initial.name}/></label>
      </>}
      {kind==='place' && <>
        <label>Location type<input name="type" list="atlas-types" required defaultValue={initial.type}/></label>
        <datalist id="atlas-types">{[...new Set(current(places).map(x=>x.type))].map(t=><option key={t}>{t}</option>)}</datalist>
        <Select optional name="parent" label="Parent location" defaultValue={initial.parent} options={current(places).filter(x=>x.id!==initial.id)}/>
        <Select name="status" label="Operating status" defaultValue={initial.status} options={['Active','Inactive','Archived']}/>
        <Fields list={placeFields} initial={initial}/>
      </>}
      {kind==='category' && <label>Attribute names, comma separated<input name="fields" placeholder="Powertrain, Engine number"/></label>}
      {forAsset && <>
        <label>Category<input name="category" required list="atlas-categories" value={category} onChange={e=>setCategory(e.target.value)}/></label>
        <datalist id="atlas-categories">{values(categories).map(c=><option key={c.id}>{c.name}</option>)}</datalist>
        <label>Asset status<input name="status" defaultValue={initial.status||'Available'} required/></label>
        <label>Inventory stock reference<select name="stock" defaultValue={initial.stock} onChange={e=>setStock(vehicles.find(v=>v.id===e.target.value))}>
          <option value="">Independent asset</option>{vehicles.map(v=><option key={v.id} value={v.id}>{v.id} · {v.brand} {v.model}</option>)}</select></label>
        {kind==='asset' && <label>Custodian<input name="custodian"/></label>}
        {categoryDef?.fields.split(',').map(k=>k.trim()).filter(Boolean).map(k=><label key={k}>{k}<input name={'attribute · '+k} defaultValue={initial['attribute · '+k]}/></label>)}
        <Fields key={stock?.id} list={assetFields} initial={fields}/>
      </>}
      {['asset','verify','audit','correct'].includes(kind)&&<Select name="location" label="Location" options={active} defaultValue={initial.location}/>}
      {kind==='move' && <>
        <Select name="origin" label="Origin" options={current(places)} value={origin} onChange={e=>{setOrigin(e.target.value);setChosen([])}}/>
        <Select name="destination" label="Destination" options={active.filter(p=>p.id!==origin)}/>
        <Select name="status" label="Initial stage" options={['Requested','Draft','Awaiting approval']}/>
        <label>Expected arrival<input name="eta" type="datetime-local"/></label>
        <label>Shipment reference<input name="shipment" list="atlas-shipments"/></label>
        <datalist id="atlas-shipments">{shipments.map(s=><option key={s.shipmentId}>{s.shipmentId}</option>)}</datalist>
        <Fields list={['category:Movement category','department:Department']}/>
      </>}
      {kind==='policy' && <>
        <label>Verification interval (days)<input required name="days" type="number" min="1" max="36500" defaultValue={initial.days}/></label>
        <label><input type="checkbox" name="approval" defaultChecked={initial.approval}/>Require approval for new transfers</label>
      </>}
      {kind==='custody' && <label>New custodian<input required name="name"/></label>}
      {kind==='issue' && <Select name="severity" label="Severity" options={['Medium','High','Low']}/>}
      {kind==='resolve' && <Select name="status" label="Resolution status" options={['Acknowledged','Investigating','Resolved']}/>}
      {['check','verify','correct'].includes(kind)&&<Select name="method" label="Method" options={['Manual','Barcode','QR','Document review']}/>}
      {['verify','move','issue','resolve','correct','custody'].includes(kind)&&<label>Reason<input required name="reason"/></label>}
      {['move','stage','issue','correct','verify','check','custody','resolve','close'].includes(kind)&&<Fields list={evidence}/>}
    </div>
    {['move','check'].includes(kind)&&<>
      <div className="atlas-actions"><h3>{chosen.length} selected</h3>
        <Button type="button" onClick={()=>setChosen(eligible.map(a=>a.id))}>Select all</Button><Button type="button" onClick={()=>setChosen([])}>Clear</Button>
        <Scan onCode={raw=>{
          const k=decode(raw);
          if(!eligible.some(a=>a.id===k)){setScanError('Not eligible here');return}
          setChosen(old=>[...new Set([...old,k])]);setScanError('');
        }}/></div>
      {scanError && <p role="alert">{scanError}</p>}
      {!eligible.length && <p>No eligible assets at this origin. Assets in open transfers are reserved.</p>}
      <div className="atlas-selection">{eligible.map(a=><label key={a.id}>
        <input type="checkbox" checked={chosen.includes(a.id)} onChange={e=>setChosen(e.target.checked?[...chosen,a.id]:chosen.filter(k=>k!==a.id))}/>
        {label(a.profile)} · {a.location}</label>)}</div>
    </>}
    <div className="atlas-actions"><Button type="submit" variant="primary" loading={busy}><Check/>{actions[kind]}</Button>
      <Button type="button" onClick={cancel} disabled={busy}>Cancel</Button></div>
  </form>;
}

function Reports({events,model,alerts,dates,filters,setFilter,inRange,exportCsv,now}) {
  const modes=['Asset register','Location inventory','Movement history','Movement duration','Delayed transfers','Verification','Discrepancies','Custody history','Asset journey','Asset activity','Audit results'];
  const mode=filters.mode||modes[0];
  let rows;
  const assets=current(model.assets), moves=values(model.moves);
  if(mode==='Asset register')rows=assets.map(a=>({id:a.id,name:a.profile.name,category:a.profile.category,location:a.location,since:a.since,status:a.profile.status,custodian:a.custodian}));
  else if(mode==='Location inventory')rows=current(model.places).map(p=>{
    const n=assets.filter(a=>a.location===p.id).length;
    return {site:p.name,id:p.id,assets:n,capacity:p.capacity,utilization:p.capacity?Math.round(n*100/p.capacity)+'%':'—',incoming:moves.filter(m=>openMove(m)&&m.destination===p.id).length,outgoing:moves.filter(m=>openMove(m)&&m.origin===p.id).length,issues:alerts.filter(x=>x.location===p.id&&x.status!=='Resolved').length};
  });
  else if(mode==='Audit results')rows=values(model.audits).filter(x=>inRange(x.at)).flatMap(x=>
    [...new Set([...x.expected,...Object.keys(x.checks)])].map(id=>({audit:x.id,location:x.location,asset:id,started:x.at,closed:x.closed,
      result:!x.expected.includes(id)?'Unexpected':x.checks[id]?'Verified':'Missing verification',actor:x.checks[id]?.actor,method:x.checks[id]?.method,verified:x.checks[id]?.at})));
  else if(mode==='Discrepancies')rows=alerts.filter(x=>inRange(x.at)).map(({resolution,...x})=>({...x,reason:resolution?.reason}));
  else if(mode==='Asset activity')rows=assets.map(a=>({asset:a.id,movements:a.events.filter(e=>e.data.status==='Completed'&&e.data.kind==='stage'&&inRange(e.at)).length,since:a.since,location:a.location}));
  else if(['Movement duration','Delayed transfers'].includes(mode))rows=moves.filter(m=>inRange(m.created)&&(mode!=='Delayed transfers'||overdue(m,now)||Date.parse(m.arrived)>Date.parse(m.eta))).map(m=>({id:m.id,origin:m.origin,destination:m.destination,status:m.status,dispatch:m.dispatched,eta:m.eta,arrival:m.arrived,duration:duration(m.dispatched,m.arrived)}));
  else {
    const kinds={'Verification':['audit','check','close','verify'],'Custody history':['custody','ack'],'Movement history':['move','stage']}[mode];
    const selected=mode==='Asset journey'?model.assets[filters.asset||assets[0]?.id]?.events||[]:events;
    rows=selected.filter(e=>inRange(e.at)&&(!kinds||kinds.includes(e.data.kind))).map(({at,actor,data:p})=>({at,actor,action:p.kind,id:p.id,stage:p.status,location:p.location||p.origin,destination:p.destination,assets:p.ids?.join(', '),detail:p.reason||p.name||p.notes}));
  }
  const columns=Object.keys(rows[0]||{}).map(key=>({key,label:titleCase(key)}));
  return <article className="atlas-box">
    <div className="atlas-actions"><Select label="Report" options={modes} value={mode} onChange={e=>setFilter('mode',e.target.value)}/>
      {mode==='Asset journey'&&<Select label="Asset" options={assets.map(a=>a.profile)} onChange={e=>setFilter('asset',e.target.value)} value={filters.asset}/>}
      {!modes.slice(0,2).includes(mode)&&dates}
      <Button disabled={!rows.length} onClick={()=>exportCsv({slug:'atlas-'+mode,columns,rows:rows.map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k,csvSafe(v)])))})}><Download/>Export CSV</Button>
    </div>
    {!rows.length?<p>No matching records.</p>:<div className="table-shell"><table><thead><tr>{columns.map(c=><th key={c.key}>{c.label}</th>)}</tr></thead>
      <tbody>{rows.map((row,i)=><tr key={i}>{columns.map(c=><td key={c.key}>{row[c.key]??'—'}</td>)}</tr>)}</tbody></table></div>}
  </article>;
}

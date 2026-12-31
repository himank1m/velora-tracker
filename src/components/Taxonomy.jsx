import React,{useEffect,useState} from 'react';
import {marketForCountry,markets} from '../services/taxWorkbench.mjs';
import {authorities,countries,regions,day,framework,fields,exportRows,importRows,categories,sourceUrl} from '../services/taxonomy.mjs';
import {useTax,Field,Act,titles} from './TaxLines';
import {PageHeader} from './WorkspacePrimitives';

const labels={overview:'Coverage',code:'Classification registry',item:'Products & services',profile:'Assignments',rule:'Tax rules',fx:'Exchange rates',config:'Regional configuration',issue:'Exceptions',audit:'History'};
const statuses=['Pending','Verified','Approved','Rejected'];
const kinds=Object.keys(fields);
const missing='No records match these filters.';
const fmt=x=>Array.isArray(x)?x.map(v=>typeof v==='string'?v:v.name+' '+v.rate+'% '+(v.basis||'Net')).join(', '):String(x??'');
const blank=(kind,market,type='Goods')=>{
 const currency=markets[market].currency;
 return {kind,market,from:day(),...({
  code:{type,framework:framework(market,type)[0],level:'1'},
  item:{type,markets:[market],category:categories[type][0]},
  profile:{},rule:{flow:'Domestic',side:'Sale',seller:'Registered',buyer:'Unregistered',sourcing:'Place of supply',mode:'Taxable',components:[]},
  fx:{base:currency},config:{framework:framework(market,'Goods')[0],status:'Registered',currency,base:currency,display:currency,precision:'2',rounding:'Nearest',dateFormat:'YYYY-MM-DD',numberFormat:'en-US',policy:'Optional'}
 })[kind]};
};
function download(filename,text){
 const url=URL.createObjectURL(new Blob([text],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');
 a.href=url;a.download=filename+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
}

function Sources({market}){
 return <div className="toolbar"><small>Official references</small>{authorities(market).map(o=>
  <a key={o.url} href={o.url} target="_blank" rel="noreferrer">{o.authority}</a>)}
  {market==='GB'&&<a href={sourceUrl}>UK tariff report CSV</a>}
  <small>Review applicability and dates with the issuing authority.</small></div>
}

function Changes({body,previous={}}){
 return <div className="txm-facts">{Object.entries(body).filter(([k,v])=>fmt(v)&&!['itemId','codeId','kind'].includes(k)).map(([k,v])=>
  <div key={k}><small>{titles[k]||k}</small>{fmt(previous[k])&&fmt(previous[k])!==fmt(v)&&<del>{fmt(previous[k])}</del>}<span>{fmt(v)}</span></div>)}</div>
}

function Editor({initial,market,branch,save,cancel,assign,busy}){
 const {call}=useTax();
 const [data,edit]=useState(initial),[previous,before]=useState({}),[results,suggest]=useState([]),[notice,note]=useState('');
 const {kind,type}=data;
 const patch=x=>{edit({...data,...x});suggest([]);note('')};
 useEffect(()=>{before(initial.previous?initial:{});edit(initial);suggest([]);note('')},[initial]);
 async function match(){
  try{
   const hits=await call({op:'suggest',market,branch,type,description:[data.description,data.category,data.brand,data.model,data.attributes,data.function].filter(Boolean).join(' ')});
   suggest(hits);note(hits.length?'Confidence is keyword overlap. Confirm the official text before assigning.':'No matching codes. Import or review this market’s registry.');
  }catch(e){note(e.message)}
 }
 return <section className="txm-box">
  <div className="toolbar"><h3>{data.previous?'Propose a new version':'New record'}</h3><span>{labels[kind]} · {market}</span></div>
  <div className="txm-fields">
  {[...new Set([...fields[kind],'from','until','notes'])].filter(n=>!['markets','components'].includes(n)).map(n=>{
   const options=n==='category'?categories[type]:n==='framework'?(kind==='code'?framework(market,type):kind==='config'?framework(market,'Goods'):regions[market].slice(0,2).flat()):undefined;
   return <Field key={n} name={n} value={data[n]} {...(options?{options}:{})} optional={kind==='rule'&&n==='framework'||kind==='code'&&n==='category'}
     set={v=>patch(n==='type'?{type:v,category:categories[v][0],...(kind==='code'?{framework:framework(market,v)[0]}:{})}:
      {[n]:['key','sku','code'].includes(n)?v.toUpperCase():v})}/>;
  })}
  </div>
  {kind==='code'&&<small>Use the official description. Service labels outside statutory frameworks are internal taxability references. Parent codes must already be approved.</small>}
  {kind==='config'&&<small>MAIN is the company default. Required blocks new orders and procurement imports without classified lines. Branches require their own registrations and confirmation. Finance posts INR base amounts only.</small>}
  {kind==='fx'&&<small>Enter the approved manual conversion. Effective from is the rate date. Record its source and validity.</small>}
  {kind==='item'&&<>
    <div className="toolbar"><strong>Applicable markets</strong>{countries.map(m=><label key={m}>
     <input type="checkbox" checked={data.markets.includes(m)} onChange={e=>patch({markets:e.target.checked?[...data.markets,m]:data.markets.filter(z=>z!==m)})}/>{markets[m].name}</label>)}</div>
    <Act onClick={match}>Suggest classifications for {market}</Act>
    <small>{notice}</small>
    {results.map(r=><div key={r.id} className="txm-box">
     <strong>{r.ref} · {r.state} · {r.confidence}% match</strong><span>{r.body.description}</span>
     <span>Matched {r.matches.join(', ')}</span>
     {assign&&r.state==='Approved'&&<Act onClick={()=>assign({sku:data.sku,framework:r.body.framework,code:r.body.code})}>Review assignment</Act>}
    </div>)}
    <small>After approval, choose Classify from the item register for each market.</small>
  </>}
  {kind==='rule'&&<>
    <h4>Components in calculation order</h4>
    <small>Net uses the discounted amount. Compound includes earlier components. Leave empty for exempt or zero-rated treatments. Jurisdiction, sourcing, party status, treatment and regime must match.</small>
    {data.components.map((v,i)=>{
      const change=p=>patch({components:data.components.map((l,n)=>n===i?{...l,...p}:l)});
      return <div className="txm-fields" key={i}>
       <Field name="name" label="Tax type" value={v.name} options={regions[market][2]} set={name=>change({name})}/>
       <Field name="rate" label="Rate (%)" value={v.rate} set={rate=>change({rate})}/>
       <Field name="basis" value={v.basis} options={['Net','Compound']} set={basis=>change({basis})}/>
       <Act onClick={()=>patch({components:data.components.filter((_,n)=>n!==i)})}>Remove</Act>
      </div>
    })}
    <Act onClick={()=>patch({components:[...data.components,{basis:'Net',rate:'',name:''}]})}>Add component</Act>
  </>}
  {data.previous&&<details><summary>Compare versions</summary><Changes body={data} previous={previous}/></details>}
  <div className="toolbar"><Act variant="primary" loading={busy} onClick={()=>save(data)}>Submit for verification</Act><Act onClick={cancel}>Cancel</Act></div>
 </section>
}

function Bulk({kind,market,branch,selection,clear,done,allowApproval}){
 const {call}=useTax();
 const [prefix,limit]=useState(''),[pending,stage]=useState(null),[busy,wait]=useState(false),[error,fail]=useState('');
 const [file,upload]=useState(null);
 async function run(action,rows,commit){
  wait(true);fail('');
  try{
   const input=rows||importRows(kind,market,await file.text(),prefix);
   const r=await call({op:'batch',branch,action,rows:input,commit:commit?'yes':'no',preview:commit?pending.result.preview:null});
   if(r.applied){clear();stage(null);done(input.length+' records applied.')}
   else stage({action,rows:input,result:r});
  }catch(e){fail(e.message);stage(null)}finally{wait(false)}
 }
 return <details className="txm-box"><summary>Bulk import, assignment and review</summary>
  <div className="toolbar">
   <Act onClick={()=>download('taxonomy-'+kind,exportRows(kind))}>CSV template</Act>
   {kind==='code'&&market==='GB'&&<Field name="prefix" label="UK report prefix" placeholder="Chapter 87, at least four digits" value={prefix} set={v=>{limit(v);stage(null)}}/>}
   <input type="file" accept=".csv" aria-label="Taxonomy CSV" onChange={e=>{upload(e.target.files[0]);stage(null)}}/>
   <Act disabled={!file||busy} onClick={()=>run('submit')}>Validate CSV</Act>
   {['verify',...(allowApproval?['approve']:[])].map(action=>
     <Act key={action} disabled={!selection.length||busy} onClick={()=>run(action,selection.map(id=>({id})))}>Preview {action} ({selection.length})</Act>)}
  </div>
  <small>Up to 250 rows. Use the template for the current market. Use JSON arrays for markets and components. Assign multiple products and services in Assignments. Imported sources require verification.</small>
  {error&&<p role="alert">{error}</p>}
  {pending&&<div className="txm-box">
   <strong>{pending.rows.length} changes · {pending.result.errors} errors</strong>
   <div className="txm-preview">{pending.result.rows.map((r,i)=><details key={i}><summary>{i+1}. {r.error||r.ref+' · '+r.state}</summary><Changes body={pending.rows[i]}/></details>)}</div>
   <Act disabled={busy||pending.result.errors>0} onClick={()=>run(pending.action,pending.rows,true)}>Confirm all changes</Act>
   {!!pending.result.errors&&<Act onClick={()=>download('taxonomy-errors','row,error\n'+pending.result.rows.filter(r=>r.error).map(r=>r.row+',"'+r.error.replaceAll('"','""')+'"').join('\n'))}>Error report</Act>}
  </div>}
 </details>
}

function Coverage({data,view}){
 const eligible=data.goods+data.services;
 const pct=eligible?Math.round(100*data.classified/eligible):null;
 return <>
  <article className="txm-box">
   <div className="toolbar"><strong>Classification coverage</strong><span>{eligible?data.classified+' of '+eligible+' approved items · '+pct+'%':'No eligible items'}</span></div>
   {eligible>0&&<progress max={eligible} value={data.classified} aria-label="Classification coverage"/>}
   <small>{data.active?'Operating region '+data.active+' · Registration recorded':'No active registration. Review Regional configuration.'}</small>
  </article>
  <div className="txm-fields">
   {Object.entries({goods:'Products',services:'Services',classified:'Classified',missing:'Missing or stale profiles',verified:'Verified codes',pending:'Awaiting review',conflicts:'Open reviews',missingRules:'Missing rule coverage',review:'Rules to review'}).map(([key,label])=>
    <div key={key} className="txm-box"><small>{label}</small><strong>{data[key]}</strong></div>)}
  </div>
  <section className="txm-box"><h3>Recently changed codes</h3>
    {data.recent.map(r=><div className="toolbar" key={r.ref+r.version}><strong>{r.ref}</strong><span>v{r.version} · {r.state} · {r.changed.slice(0,10)}</span></div>)}
    {!data.recent.length&&<p>Start with an official classification source. Imported entries remain pending until reviewed.</p>}
    <div className="toolbar"><Act onClick={()=>view('code')}>Browse registry</Act><Act onClick={()=>view('issue')}>Review exceptions</Act></div>
  </section>
 </>
}

export default function Taxonomy({configuration=false,destination}){
 const {guest,company,country,call}=useTax();
 const alert=destination?.draft?.taxonomy;
 const region=marketForCountry(country);
 const [market,choose]=useState(countries.includes(alert?.market)?alert.market:countries.includes(region)?region:'IN');
 const [branch,setBranch]=useState(alert?.branch&&alert.branch!=='*'?alert.branch:'MAIN');
 const [kind,setKind]=useState(configuration?'config':alert?.kind||'overview');
 const [filter,filterBy]=useState(alert&&alert.kind!=='issue'?{query:destination.target}:{}),[page,move]=useState(0);
 const [data,set]=useState(null),[rows,list]=useState([]),[draft,edit]=useState(null),[revision,bump]=useState(0);
 const [busy,wait]=useState(false),[error,fail]=useState(''),[notice,note]=useState(''),[checked,mark]=useState([]);
 const [impact,preview]=useState(null),[exceptions,report]=useState(null),[recommend,match]=useState(null),[decision,ask]=useState(null);
 const isAdmin=['CEO','Company Manager'].includes(data?.role),canVerify=isAdmin||data?.role==='Finance Manager';
 const canWrite=isAdmin||canVerify&&kind!=='config'||data?.role==='Inventory Manager'&&['item','profile','code'].includes(kind);
 const filterKey=JSON.stringify(filter);
 const statsCache=React.useRef(null);
 const reset=()=>{move(0);mark([]);preview(null);edit(null);match(null);ask(null);list([]);report(null);note('');fail('')};
 const view=k=>{reset();filterBy({});setKind(k)};
 const filterOn=p=>{filterBy({...filter,...p});mark([]);move(0)};
 const done=msg=>{reset();note(msg);bump(v=>v+1);window.dispatchEvent(new Event('velora:activity'))};
 useEffect(()=>{
  if(guest||!company||!branch)return;
  let active=true;
  const timer=setTimeout(async()=>{
   try{
    const req={branch,market};
    // Reuse counts across keystrokes. Every write, branch, category or account
    // change invalidates the entry, as does leaving this view for 20 seconds.
    const cacheKey=JSON.stringify([company,branch,market,revision,filter.category]);
    const cached=statsCache.current;
    const stats=cached?.key===cacheKey&&cached.until>Date.now()?cached.value:
      await call({...req,op:'dashboard',category:filter.category});
    if(!active)return;
    if(cached?.value!==stats)statsCache.current={key:cacheKey,value:stats,until:Date.now()+20000};
    set(stats);
    if(kind==='overview')return;
    const result=await call({...req,market:kind==='config'?'':market,kind,...filter,offset:page*50,op:kind==='audit'?'history':kind==='issue'?'exceptions':'list'});
    if(active){if(kind==='issue')report(result);else list(result)}
   }catch(e){if(active){fail(e.message);set(null);list([])}}
  },200);
  return ()=>{clearTimeout(timer);active=false};
 },[guest,company,call,market,branch,kind,filterKey,page,revision]);
 async function request(command,after){
  if(busy)return;
  wait(true);fail('');note('');
  try{const res=await call({branch,...command});after?after(res):done('Saved to the review history.')}
  catch(e){fail(e.message)}finally{wait(false)}
 }
 const submit=record=>request({op:'submit',record},()=>done('Submitted. Verification and approval are required before use.'));
 const change=(op,r,extra={})=>request({op,record:{id:r.id,...extra}});
 const assign=fields=>{view('profile');edit({...blank('profile',market),...fields})};
 const goTo=(k,query)=>{view(k);filterBy({query})};
 const example=kind==='config'?'Regional & Tax Configuration':labels[kind];
 const show=rows.slice(0,50);
 const props={kind,market,branch};
 return <section className="txm" aria-label="Taxonomy workspace">
  <PageHeader eyebrow="Taxonomy" title={configuration?'Regional & Tax Configuration':'Classification & tax'} description="Classify goods and services once. Review jurisdiction, evidence and effective dates before billing."/>
  <div className="toolbar">
   <Field name="market" label="Market" options={countries.map(value=>({value,label:markets[value].name}))} value={market} set={m=>{choose(m);view(kind);set(null)}}/>
   {!guest&&<Field name="branch" label="Branch code" value={branch} list="txm-branches" set={v=>{setBranch(v.toUpperCase());set(null);view(kind)}}/>}
   <datalist id="txm-branches">{data?.branches?.map(b=><option key={b}>{b}</option>)}</datalist>
   <span>{markets[market].system} · {markets[market].currency}</span>
  </div>
  <Sources market={market}/>
  {guest||!company?<article className="txm-box"><h3>Regional reference</h3>
    <p>Goods · {regions[market][0].join(' / ')}</p><p>Services · {regions[market][1].join(' / ')}</p>
    <p>Components available for review · {regions[market][2].join(', ')}</p>
    <strong>Sign in to a company to manage the registry and calculate verified charges.</strong></article>:<>
  {!configuration&&<nav className="toolbar" aria-label="Taxonomy views">{Object.entries(labels).map(([k,label])=>
   <Act key={k} variant={k===kind?'primary':'secondary'} aria-pressed={kind===k} onClick={()=>view(k)}>{label}</Act>)}</nav>}
  {error&&<p className="form-error" role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
  {data&&<>
   <div className="toolbar"><h3>{example}</h3>
    {kinds.includes(kind)&&canWrite&&<Act variant="primary" onClick={()=>{edit(blank(kind,market,filter.type||'Goods'));match(null)}}>New {kind==='config'?'configuration':kind}</Act>}
    <Act disabled={busy} onClick={()=>bump(x=>x+1)}>Refresh</Act>
    {['overview','item','code','issue'].includes(kind)&&<Field name="category" label="Category filter" optional value={filter.category} options={Object.values(categories).flat()} set={category=>filterOn({category})}/>}
   </div>
   {kind==='overview'&&<Coverage data={data} view={view}/>}
   {kind==='issue'&&exceptions&&<div className="txm-box">
    {(!data.active||data.active!==market)&&<strong>Missing active configuration for {market} in {branch}. Review registration and operating country.</strong>}
    {exceptions.issues.map(i=><div className="toolbar" key={i.id}><strong>{i.ref}</strong><span>{i.reason}</span>
     {canVerify&&<Act onClick={()=>ask({...i,op:'resolve'})}>Record decision</Act>}</div>)}
    {exceptions.products.slice(0,50).map(i=><div key={i.sku} className="toolbar"><strong>{i.sku} · {i.product}</strong>{i.problem}
     <Act onClick={()=>goTo(i.problem==='Missing approved tax rule'?'rule':'profile',i.treatment&&i.problem==='Missing approved tax rule'?i.treatment:i.sku)}>Review</Act></div>)}
    {exceptions.expiring.map((i,n)=><div key={n} className="toolbar"><span>{i.kind} · {i.ref} · {i.state} {i.ends}</span><Act onClick={()=>goTo(i.kind,i.ref)}>Inspect</Act></div>)}
    {!exceptions.products.length&&!exceptions.issues.length&&!exceptions.expiring.length&&<small>No open record exceptions.</small>}
   </div>}
   {decision&&<div className="txm-box"><strong>{decision.op==='resolve'?'Review and keep the approved Velora code':'Reject proposal'} · {decision.ref}</strong>
    <Field name="reason" label="Decision and evidence" value={decision.note} set={note=>ask({...decision,note})}/>
    <Act disabled={!decision.note||busy} onClick={()=>decision.op==='resolve'?request({op:'resolve',id:decision.id,reason:decision.note}):change('reject',decision,{reason:decision.note})}>Confirm decision</Act></div>}
   {draft&&<Editor initial={draft} market={market} branch={branch} save={submit} busy={busy} cancel={()=>edit(null)}/>}
   {recommend&&<section className="txm-box"><strong>{recommend.item.sku} · {recommend.item.description}</strong>
    {recommend.hits.map(h=><div className="txm-box" key={h.id}>
     <span>{h.ref} · {h.state} · {h.confidence}% keyword overlap</span><span>{h.body.description} · Matched {h.matches.join(', ')}</span>
     {h.state==='Approved'&&<Act onClick={()=>assign({sku:recommend.item.sku,framework:h.body.framework,code:h.body.code})}>Use for review</Act>}
    </div>)}
    <Act onClick={()=>assign({sku:recommend.item.sku})}>Enter a reviewed code</Act></section>}
   {impact&&<article className="txm-box"><h3>Regional change · {impact.info.active||'Unconfigured'} to {impact.row.market}</h3>
    <Changes body={impact.row.body} previous={data.settings||{}}/>
    <span>As of {impact.info.asOf} · {impact.info.goods} products · {impact.info.services} services · {impact.info.missing} missing profiles · {impact.info.missingRules} missing rules · {impact.info.incompatible} rules outside this regime</span>
    {impact.info.affected.map(i=><span key={i.sku}>{i.sku} / {i.problem}</span>)}
    <p>Confirm registration and regime for Orders, Procurement, Inventory and Finance. Existing postings keep their original currency. Orders and Finance need a direct INR reporting rate for foreign sales. Vehicle receipts require INR prices.</p>
    <Act variant="primary" disabled={busy} onClick={()=>change('approve',impact.row,{confirm:'ACTIVATE',preview:impact.info})}>Confirm regional activation</Act>
    <Act onClick={()=>preview(null)}>Keep current settings</Act></article>}
   {kind!=='overview'&&kind!=='issue'&&<>
    <div className="toolbar">
     <Field name="query" label="Search" value={filter.query} placeholder="Code, SKU or keywords" set={query=>filterOn({query})}/>
     {kind!=='audit'&&<>
      <Field name="state" label="Verification" value={filter.state} options={statuses} optional set={state=>filterOn({state})}/>
      <Field name="date" label="Valid on" value={filter.date} set={date=>filterOn({date})}/>
      {['code','item'].includes(kind)&&<Field name="type" value={filter.type} set={type=>filterOn({type})} optional/>}
      {kind==='code'&&<><Field name="framework" value={filter.framework} options={regions[market].slice(0,2).flat()} optional set={framework=>filterOn({framework})}/>
       <label><input type="checkbox" checked={!!filter.exact} onChange={e=>filterOn({exact:e.target.checked})}/> Exact code</label></>}
      {kind!=='config'&&<Act disabled={!show.length} onClick={()=>download(kind+'-page-'+(page+1),exportRows(kind,show.map(r=>({...r.body,previous:r.id,until:r.ends}))))}>Export page</Act>}
     </>}
     <Act onClick={()=>view(kind)}>Clear filters</Act>
    </div>
    {kind!=='audit'&&kind!=='config'&&canWrite&&<Bulk key={[kind,market,branch,filterKey,page,revision].join('-')} {...props} selection={checked} clear={()=>mark([])} done={done} allowApproval={isAdmin}/>}
    {!rows.length&&<p>{missing}</p>}
    {kind==='audit'?show.map(e=><div className="txm-box" key={e.id}><strong>{e.action} · {e.detail?.ref||e.target}</strong>
     <small>{e.at} · {e.actor} · {e.branch}</small><span>{e.detail?.reason}</span></div>):
    show.map(r=><article key={r.id} className="txm-box">
     <div className="toolbar">
      {canWrite&&['Pending','Verified'].includes(r.state)&&kind!=='config'&&<input type="checkbox" aria-label={'Select '+r.ref} checked={checked.includes(r.id)}
       onChange={e=>mark(e.target.checked?[...checked,r.id]:checked.filter(x=>x!==r.id))}/>}
      <strong>{r.ref} · v{r.version}</strong><span>{r.market} / {r.branch}</span><strong>{r.state}</strong>
      <small>{r.starts} – {r.ends||'Open'} {r.verified_on&&' · Verified '+r.verified_on}</small>
     </div>
     <details><summary>{r.body.description||r.body.treatment||'Review details and evidence'}</summary>
      <Changes body={r.body} previous={rows.find(z=>z.ref===r.ref&&z.version===r.version-1)?.body}/>
     </details>
     <div className="toolbar">
     {kind==='code'&&<Act onClick={()=>{filterBy({parent:r.body.code,framework:r.body.framework});mark([]);move(0)}}>Children</Act>}
     {canWrite&&kind==='item'&&r.state==='Approved'&&<Act onClick={()=>request({op:'suggest',market,type:r.body.type,description:[r.body.description,r.body.category,r.body.brand,r.body.model,r.body.function,r.body.attributes].filter(Boolean).join(' ')},hits=>match({item:r.body,hits}))}>Classify for {market}</Act>}
     {canVerify&&canWrite&&r.state==='Pending'&&<Act disabled={busy} onClick={()=>change('verify',r)}>Verify evidence</Act>}
     {isAdmin&&r.state==='Verified'&&<Act variant="primary" disabled={busy} onClick={()=>kind==='config'?request({op:'impact',id:r.id,market:r.market},info=>preview({info,row:r})):change('approve',r)}>{kind==='config'?'Preview activation':'Approve'}</Act>}
     {isAdmin&&['Pending','Verified'].includes(r.state)&&<Act onClick={()=>ask({...r,op:'reject'})}>Reject</Act>}
     {canWrite&&['Approved','Rejected'].includes(r.state)&&<Act onClick={()=>edit({
       ...(kind==='config'&&r.market!==market?blank(kind,market):r.body),market:kind==='item'?'*':market,from:day(),until:'',previous:r.id
     })}>{kind==='config'&&r.market!==market?'Switch to '+market:'New version'}</Act>}
     </div>
    </article>)}
   </>}
   {kind!=='overview'&&<div className="toolbar"><Act disabled={!page} onClick={()=>{move(page-1);mark([])}}>Previous</Act>Page {page+1}
    <Act disabled={(kind==='issue'?exceptions?.products?.length||0:rows.length)<=50} onClick={()=>{move(page+1);mark([])}}>Next</Act></div>}
  </>}
  </>}
 </section>
}

import React,{createContext,useContext,useEffect,useMemo,useState} from 'react';
import {supabase} from '../supabaseClient';
import {currencies,day,freshLine,specFields} from '../services/taxonomy.mjs';
import Button from './Button';
import './taxonomy.css';

const Scope=createContext({});
export function TaxProvider({company,guest,country,children}){
 const scope=useMemo(()=>({company,guest,country,call:async command=>{
   if(guest||!company)throw Error('Sign in and select a company to use verified classifications.');
   const {data,error}=await supabase.rpc('taxonomy',{company,command});
   if(error)throw Error(error.message);
   return data;
 }}),[company,guest,country]);
 return <Scope.Provider value={scope}>{children}</Scope.Provider>;
}
export const useTax=()=>useContext(Scope);
export const titles={
 policy:'MAIN classification policy',invoiceNote:'Regional invoice note',
 code:'Classification code',type:'Product type',sku:'SKU',key:'Rule ID',markets:'Applicable markets',authority:'Source authority',
 source:'Source reference',from:'Effective from',until:'Effective until',framework:'Framework',level:'Hierarchy level',parent:'Parent code',
 registration:'Tax registration',jurisdiction:'Tax jurisdiction',status:'Company tax status',regime:'Tax regime',
 base:'Base currency',currency:'Transaction currency',display:'Display currency',precision:'Tax decimal places',numberFormat:'Number format',
 dateFormat:'Date format',price:'Unit price',side:'Transaction',mode:'Tax treatment',buyer:'Buyer status',seller:'Seller status',
 sourcing:'Sourcing method',place:'Place of supply',location:'Counterparty location',evidence:'Registration or exemption reference',
 counterparty:'Counterparty status',special:'Special treatment key',treatment:'Tax treatment key',discount:'Document discount',
 function:'Intended function',attributes:'Technical attributes',rate:'Base units per currency unit',levelLabel:'Level'
};
export const choices={
 policy:['Optional','Required'],
 type:['Goods','Service'],side:['Sale','Purchase'],buyer:['Registered','Unregistered','Exempt'],seller:['Registered','Unregistered'],
 flow:['Domestic','Import','Export'],mode:['Taxable','Reduced','Zero-rated','Exempt','Reverse charge','Outside scope'],
 sourcing:['Origin','Destination','Place of supply'],pricing:['Exclusive','Inclusive'],counterparty:['Registered','Unregistered','Exempt'],
 status:['Registered','Unregistered'],base:currencies,display:currencies,currency:currencies,precision:['2','1','0'],rounding:['Nearest','Down','Up'],
 numberFormat:['en-IN','en-US','pt-BR','en-GB','ar-AE'],dateFormat:['YYYY-MM-DD','DD/MM/YYYY','MM/DD/YYYY']
};
export function Field({name,label,value,options=choices[name],set,optional=false,type,...props}){
 const shared={value:value??'',onChange:e=>set(e.target.value),...props};
 return <label className="field"><span>{label||titles[name]||name[0].toUpperCase()+name.slice(1)}</span>
  {options?<select {...shared}>{(optional||!value)&&<option value="">{optional?'Any / none':'Choose'}</option>}{options.map(o=>
   <option key={o.value??o} value={o.value??o}>{o.label??o}</option>)}</select>:
  <input type={type||(['date','from','until'].includes(name)?'date':'text')} {...shared}/>}</label>
}
export function Act(props){return <Button size="sm" type="button" {...props}/>}
export function Snapshot({doc}){
 if(!doc)return null;
 const s=doc.context;
 const [year,month,date]=s.date.split('-');
 const shownDate=doc.dateFormat==='MM/DD/YYYY'?[month,date,year].join('/'):doc.dateFormat==='DD/MM/YYYY'?[date,month,year].join('/'):s.date;
 const locale=['en-IN','en-US','pt-BR','en-GB','ar-AE'].includes(doc.numberFormat)?doc.numberFormat:'en-US';
 return <div className="txm txm-box">
  <div className="toolbar"><strong>{doc.market} · {doc.branch} · {s.jurisdiction}</strong><span>{doc.regime} / {shownDate}</span>
    {doc.registration&&<span>Registration {doc.registration}</span>}<span>Place of supply {s.place}</span></div>
  {doc.invoiceNote&&<p>{doc.invoiceNote}</p>}
  {doc.lines.map((l,i)=><details key={i}>
   <summary>{l.description} × {l.qty} · {l.framework} {l.code} · {doc.currency} {l.total}</summary>
   <p>{l.official} · Verified {l.verified} · {l.mode} · Rule v{l.version}</p>
   <p>Unit {l.price} · Discount {l.discount} · Taxable {l.net} · Tax {l.tax} · Rounding {l.rounding}</p>
   {l.components.map(x=><span key={x.name}>{x.name} {x.rate}% ({x.basis||'Net'}) = {x.amount}　</span>)}
   {l.supplierCode&&<p>Supplier {l.supplierCode} / Approved {l.code}</p>}
  </details>)}
  <div className="toolbar"><span>Net {doc.net}</span><span>Tax {doc.tax}</span><strong>{doc.currency} {doc.total}</strong>
   {doc.reverse>0&&<span>Reverse charge {doc.reverse} · separate accounting review required</span>}
   {doc.currency!==doc.base&&<span>{doc.base} {doc.baseTotal} at {doc.rate} · {doc.rateDate} · {doc.rateSource} · Rounding {doc.fxRounding}</span>}
   {doc.base!=='INR'&&<span>{doc.ledgerTotal==null?'Missing direct INR reporting rate':
     'Finance · INR '+doc.ledgerTotal+' at '+doc.ledgerRate+' · '+(doc.ledgerDate||s.date)+' · Rounding '+doc.ledgerRounding}</span>}
   {doc.display!==doc.currency&&<small>{doc.displayTotal==null?'Display conversion unavailable for this date':
     'Display '+new Intl.NumberFormat(locale,{style:'currency',currency:doc.display,currencyDisplay:'code'}).format(doc.displayTotal)}</small>}
  </div>
 </div>
}
export function Proof({link}){
 const {call}=useTax();
 const [open,toggle]=useState(false),[doc,set]=useState(null),[error,fail]=useState('');
 useEffect(()=>{let active=true;if(open&&link?.id)call({op:'document',...link}).then(d=>{if(active)set(d)}).catch(e=>{if(active)fail(e.message)});
   return ()=>{active=false}},[open,link?.id,call]);
 if(!link?.id)return null;
 return <div className="txm"><Act onClick={()=>toggle(!open)}>{open?'Hide tax':link.market+' · Tax details'}</Act>
 {open&&(error?<small role="alert">{error}</small>:doc?<Snapshot doc={doc}/>:<small>Loading tax details…</small>)}</div>
}

function Pick({branch,market,date,line,set,side,party,issue,number,remove}){
 const {call}=useTax();
 const [query,search]=useState(''),[hits,show]=useState([]),[profile,select]=useState(null),[error,fail]=useState('');
 useEffect(()=>{
  let current=true;
  const timer=setTimeout(()=>call({op:'list',branch,kind:'item',state:'Approved',market,query,date}).then(data=>{if(current)show(data)}).catch(e=>{if(current)fail(e.message)}),300);
  return ()=>{clearTimeout(timer);current=false};
 },[call,query,branch,market,date]);
 useEffect(()=>{
  let current=true;select(null);
  if(line.sku&&market)call({op:'profile',branch,market,sku:line.sku,date}).then(data=>{if(current)select(data)}).catch(e=>{if(current)fail(e.message)});
  return ()=>{current=false};
 },[line.sku,date,branch,market,call]);
 const conflict=profile&&line.supplierCode&&line.supplierCode.toUpperCase().trim()!==profile.body.code;
 return <div className="txm-box">
  <div className="txm-fields">
    <Field name="query" label={'Find item '+number} value={query} set={search} placeholder="SKU or description"/>
    <Field name="sku" label={'Product or service '+number} value={line.sku} set={sku=>set({sku})}
      options={[...new Set([line.sku,...hits.map(h=>h.ref)].filter(Boolean))].map(value=>({value,label:(hits.find(h=>h.ref===value)?.body.description||'Selected')+' · '+value}))}/>
    {['qty','price','discount',...(side==='Purchase'?['supplierCode']:[])].map(name=>
      <Field key={name} name={name} label={({qty:'Quantity',price:'Unit price',discount:'Line discount',supplierCode:'Supplier code'})[name]+' '+number}
       value={line[name]} set={v=>set({[name]:v})}/>)}
  </div>
  <div className="toolbar">{remove&&<Act onClick={remove}>Remove line</Act>}
  {error||(!line.sku?'Choose an approved item':profile?'Verified · '+profile.body.framework+' '+profile.body.code+' · '+profile.body.treatment:'No current approved profile')}
  {conflict&&<><strong>Supplier {line.supplierCode} differs from Velora {profile.body.code}</strong>
    <Act disabled={!party} onClick={()=>issue([party,profile.id,line.supplierCode].join('/'),'Supplier '+line.supplierCode+' vs '+profile.body.framework+' '+profile.body.code+' for '+line.sku)}>Request supplier review</Act></>}
  </div>
 </div>
}

export function Trade({value,onChange,customers=[],side='Sale',suppliers=[]}){
 const {guest,call,company}=useTax();
 const sale=side==='Sale', [error,fail]=useState(''),[busy,wait]=useState(false);
 const draft=value.taxDraft, branch=draft?.branch||'MAIN';
 const [config,configure]=useState(null);
 const latest=React.useRef(value);
 latest.current=value;
 const list=sale?customers:suppliers;
 const name=o=>sale?o.name:o.supplierName;
 const party=sale?draft?.party:value.supplierId;
 const date=value.orderDate||'';
 useEffect(()=>{
   if(!draft||!date)return;
   let active=true;const timer=setTimeout(()=>call({op:'context',branch,date}).then(data=>{if(active)configure(data)}).catch(e=>{if(active)fail(e.message)}),200);
   return ()=>{active=false;clearTimeout(timer)};
 },[branch,date,call,!!draft]);
 if(guest||!company)return null;
 if(value.taxData?.id)return <div className="txm txm-span"><Proof link={value.taxData}/><small>Confirmed tax details are locked. Use an authorised correction for changes.</small></div>;
 const patch=(change,extra={})=>{fail('');onChange({...value,...extra,taxDraft:{...draft,...change},taxData:null,taxPreview:null})};
 function enable(){
  const match=list.filter(o=>name(o)===(sale?value.customerName:value.supplierName));
  patch({branch:'MAIN',date,side,party:match.length===1?match[0].id:'',pricing:'Exclusive',flow:'Domestic',counterparty:'Unregistered',
    currency:value.currency||'',discount:'0',sourcing:'Place of supply',lines:[{...freshLine(),qty:String(value.quantity||1),price:sale?'':String(value.unitBuyPrice||'')}]},
    {orderDate:date||day()});
 }
 if(!draft)return <div className="txm txm-span"><Act onClick={enable}>Add classified {sale?'order lines':'purchase item'}</Act></div>;
 const spec={...draft,date,party,currency:draft.currency||config?.currency};delete spec.branch;
 async function issue(ref,reason){
  try{await call({op:'issue',branch,ref,reason});fail('Review requested in Taxonomy.')}catch(e){fail(e.message)}
 }
 async function preview(){
  wait(true);fail('');
  try{
   const doc=await call({op:'preview',branch,spec});
   if(latest.current!==value)return;
   if(sale&&doc.ledgerTotal==null)throw Error('Approve a direct '+doc.currency+' to INR exchange rate for order reporting.');
   const extra=sale?{customerName:doc.partyName,vehicle:doc.lines.map(l=>l.description).join(', '),sellingPrice:doc.ledgerTotal}:
    {unitBuyPrice:doc.lines[0].price,estimatedPurchaseCost:doc.lines[0].price,currency:doc.currency,supplierName:doc.partyName,
     vehicleBrand:value.vehicleBrand||doc.lines[0].brand||'',vehicleModel:value.vehicleModel||doc.lines[0].model||doc.lines[0].description,
     category:value.category||doc.lines[0].category||''};
   onChange({...value,...extra,quantity:doc.lines.reduce((sum,l)=>sum+l.qty,0),taxPreview:doc,taxData:{branch,spec,review:doc.review}});
  }catch(e){fail(e.message)}finally{wait(false)}
 }
 return <section className="txm txm-box txm-span">
   <div className="toolbar"><strong>Classification & tax</strong>
    <span>{config?config.market+' · '+config.regime:'Select a configured branch and order date'}</span>
    <Act onClick={()=>onChange({...value,taxDraft:null,taxData:null,taxPreview:null})}>Discard classified lines</Act></div>
   <div className="txm-fields">
    <Field name="branch" value={branch} set={v=>{configure(null);patch({branch:v.toUpperCase()})}}/>
    <Field name="date" label="Tax date (order date)" value={date} set={v=>patch({date:v},{orderDate:v})}/>
    <Field name="party" label={sale?'Registered customer':'Registered supplier'} value={party} options={list.map(o=>({value:o.id,label:name(o)+' · '+o.id}))}
     set={id=>{const o=list.find(x=>x.id===id);if(o)patch({party:id},sale?{customerName:name(o)}:{supplierId:id,supplierName:name(o),supplierCountry:o.country})}}/>
    {specFields.map(name=><Field key={name} name={name} value={spec[name]} set={v=>patch({[name]:v})}/>)}
   </div>
   {spec.lines.map((line,i)=><Pick key={i} {...{branch,date,line,side,party,issue}} market={config?.market} number={i+1}
     set={p=>patch({lines:spec.lines.map((l,n)=>i===n?{...l,...p}:l)})}
     remove={spec.lines.length>1?()=>patch({lines:spec.lines.filter((_,n)=>i!==n)}):null}/>)}
   <div className="toolbar">
    {sale&&<Act disabled={spec.lines.length>=40} onClick={()=>patch({lines:[...spec.lines,freshLine()]})}>Add line</Act>}
    <Act variant="primary" loading={busy} disabled={!config} onClick={preview}>Review server calculation</Act>
    <Act onClick={()=>issue(value.orderNumber||value.procurementId,error||'Review classification for '+spec.lines.map(l=>l.sku).join(', '))}>Request correction</Act>
   </div>
   {error&&<p role="alert">{error}</p>}
   {value.taxPreview&&<Snapshot doc={value.taxPreview}/>}
   <small>Use the order date for determination. Review again after changes. Saving locks the confirmed source and taxes.</small>
 </section>
}

import { markets } from './taxWorkbench.mjs';
import { customsMarkets } from './customsWorkbench.mjs';

export const regions = {
 IN:[['HSN'],['SAC'],['CGST','SGST','UTGST','IGST','Cess']],
 BR:[['NCM'],['NBS','Local service'],['ICMS','IPI','ISS','PIS','COFINS','IBS','CBS','IS']],
 AE:[['HS','UAE tariff'],['UAE service'],['VAT','Duty']],
 GB:[['UK commodity'],['UK service'],['VAT','Duty']],
 US:[['HTSUS','HS','US taxability'],['US taxability'],['State','Local','District','Use','Duty']],
};
export const countries=Object.keys(regions);
export const currencies=countries.map(k=>markets[k].currency);
const guidance={
 IN:{authority:'GST HSN / SAC lookup',url:'https://tutorial.gst.gov.in/userguide/taxpayersdashboard/Search_HSN_SAC_Tax_Rates_manual.htm'},
 BR:{authority:'MDIC service classifications',url:'https://www.gov.br/mdic/pt-br/assuntos/sdic/comercio-e-servicos/nbs-nomenclatura-brasileira-de-servicos/nbs-capa/'},
 US:{authority:'USITC downloads',url:'https://hts.usitc.gov/download'}
};
export const authorities=market=>[customsMarkets[market],markets[market],guidance[market]].filter(Boolean);
export const categories={
 Goods:['Passenger vehicles','Commercial vehicles','Electric vehicles','Hybrid vehicles','Motorcycles','Engines','Transmission','Batteries','Tyres','Wheels','Brakes','Suspension','Electrical components','Accessories','Lubricants and fluids','Other parts'],
 Service:['Maintenance','Mechanical repair','Electrical repair','Diagnostics','Bodywork','Painting','Inspection','Installation','Other services']
};
export const framework=(market,type)=>regions[market][type==='Service'?1:0];
export const day=()=>{const d=new Date();return new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,10)};
export const sourceUrl='https://data.api.trade.gov.uk/v1/datasets/uk-tariff-2021-01-01/versions/latest/tables/commodities-report/data?format=csv&download';
export const specFields=['jurisdiction','location','place','sourcing','flow','counterparty','evidence','special','currency','pricing','discount'];
export const freshLine=()=>({sku:'',qty:'1',price:'',discount:'0',supplierCode:''});
export const fields={
 code:['type','framework','code','description','category','keywords','parent','level','authority','source'],
 item:['sku','type','description','category','brand','model','attributes','function','markets'],
 profile:['sku','framework','code','treatment','notes'],
 rule:['key','treatment','jurisdiction','regime','side','flow','sourcing','seller','buyer','place','location','special','framework','mode','components','authority','source'],
 fx:['currency','base','rate','authority','source'],
 config:['jurisdiction','status','registration','regime','framework','base','currency','display','precision','rounding','dateFormat','numberFormat','policy','invoiceNote']
};
export const columns=k=>[...new Set(['kind','market',...fields[k],'from','until','notes','previous'])];
const escapeCsv=v=>{
 const s=Array.isArray(v)?JSON.stringify(v):String(v??'');
 return '"'+(/^[\s]*[=+@-]/.test(s)?"'":'')+s.replaceAll('"','""')+'"';
};
export function exportRows(kind,rows=[]){
 const keys=columns(kind);
 return [keys.join(','),...rows.map(row=>keys.map(k=>escapeCsv(row[k])).join(','))].join('\r\n');
}
export function parseTable(text){
 const rows=[];let quoted=false,s='',row=[];
 text=text.replace(/^\uFEFF/,'');
 if(text.length>12000000)throw Error('Use a file under 12 MB.');
 for(let i=0;i<=text.length;i++){
  const ch=text[i]??'\n';
  if(ch==='"'){
   if(quoted&&text[i+1]==='"'){s+='"';i++}else quoted=!quoted;
  }else if(!quoted&&(ch===','||ch==='\n')){
   row.push(s.trim());s='';
   if(ch==='\n'){if(row.some(Boolean))rows.push(row);row=[]}
  }else s+=ch;
 }
 if(quoted||rows.length<2)throw Error('Supply a complete CSV with a header and data.');
 const headers=rows.shift();
 if(new Set(headers).size!==headers.length||headers.includes(''))throw Error('Duplicate or empty columns.');
 return rows.map((cells,i)=>{
  if(cells.length!==headers.length)throw Error('Column count mismatch on row '+(i+2));
  return Object.fromEntries(headers.map((key,n)=>[key,cells[n]]));
 });
}
export function importRows(kind,market,text,prefix=''){
 let data=parseTable(text);
 if(data[0].commodity__code){
  if(kind!=='code'||market!=='GB'||!/^87\d{2,8}$/.test(prefix))throw Error('Choose UK codes and a chapter 87 prefix with at least four digits.');
  const byId=new Map(data.map(x=>[x.commodity__sid,x]));
  data=data.filter(x=>x.commodity__suffix==='80'&&x.commodity__code.startsWith(prefix)).map(x=>{
   let parent=byId.get(x.parent__sid),level=1;
   while(parent&&level<=32){parent=byId.get(parent.parent__sid);level++}
   return {kind,market,type:'Goods',framework:'UK commodity',code:x.commodity__code,description:x.commodity__description,
    from:x.commodity__validity_start,until:x.commodity__validity_end==='#NA'?'':x.commodity__validity_end,
    level,authority:'UK Department for Business and Trade',source:sourceUrl,notes:'DBT SID '+x.commodity__sid+' / upstream parent '+x.parent__code};
  });
 }else data=data.map((x,i)=>{
  if(x.kind!==kind||kind!=='item'&&x.market!==market||Object.keys(x).some(k=>!columns(kind).includes(k)))throw Error('Check template, kind and market on row '+(i+2));
  for(const key of ['components','markets'])if(key in x)x[key]=JSON.parse(x[key]);
  return x;
 });
 if(data.length<1||data.length>250)throw Error('Select 1–250 entries. Narrow the prefix or split the file.');
 return data;
}

export function invoiceItems(snapshot){
 return snapshot.lines.map(l=>({name:l.description,unit:'Unit',qty:String(l.qty),price:String(l.price),discount:'0',rate:'0',stock:''}));
}
export function taxPdf(doc){
 const context=doc.context;
 return [
  {title:'Classification and tax',columns:['Item','Code','Qty','Net','Tax','Total'],numeric:[2,3,4,5],
    rows:doc.lines.map(l=>[l.description,l.framework+' '+l.code,String(l.qty),String(l.net),String(l.tax),String(l.total)])},
  {title:'Tax components',columns:['SKU','Treatment','Rule','Amount'],rows:doc.lines.map(l=>[l.sku,l.mode,'v'+l.version,
    l.components.map(x=>x.name+' '+x.rate+'% = '+x.amount).join(', ')||l.mode])},
  {columns:['Context','Value'],rows:[['Registration',doc.registration],['Tax date',context.date],['Place of supply',context.place],
   ['Market',doc.market+' / '+context.jurisdiction],['Regime',doc.regime],['Total',doc.currency+' '+doc.total],
   ['Base equivalent',doc.base+' '+doc.baseTotal],['Exchange rate',String(doc.rate)+' '+(doc.rateDate||'')],['Reverse charge',String(doc.reverse)],
   ['Buyer status',doc.buyerStatus||''],['Seller status',doc.sellerStatus||''],['Evidence',context.evidence||''],['Invoice note',doc.invoiceNote||'']]}
 ];
}

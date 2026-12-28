import {paise} from './books.mjs';
export const columns=['dated','valued','details','ref','debit','credit','balance'];
export function parseStatement(text){
 if(text.length>512000||text.includes('\0'))throw Error('Use UTF-8 CSV under 500 KB');
 const rows=[];
 let row=[],field='',quote=false,closed=false;
 text=text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n')+'\n';
 for(let i=0;i<text.length;i++){
  const ch=text[i];
  if(quote){
   if(ch!=='"')field+=ch;
   else if(text[i+1]==='"'){field+='"';i++}
   else {quote=false;closed=true}
  }else if(ch===','||ch==='\n'){
   row.push(field.trim());field='';closed=false;
   if(row.length>50)throw Error('Too many columns');
   if(ch==='\n'){if(row.some(Boolean))rows.push(row);row=[]}
  }else if(closed||ch==='"'&&field)throw Error('Invalid quoted field');
  else if(ch==='"')quote=true;
  else field+=ch;
 }
 if(quote||rows.length<2||rows.length>301)throw Error('Check quotes and use 1–300 statement lines');
 const [headers,...data]=rows;
 if(data.some(r=>r.length!==headers.length)||headers.some(x=>!x)||new Set(headers).size!==headers.length)throw Error('Use consistent rows and unique column names');
 const names=[/^date$|transaction date|txn date|^dated$/i,/value date|^valued$/i,/description|details|narration/i,/ref|cheque/i,/debit|withdrawal/i,/credit|deposit/i,/balance/i];
 const mapping=Object.fromEntries(columns.map((x,i)=>[x,headers.find(y=>names[i].test(y))||'']));
 return {headers,data,mapping};
}
export function preview({headers,data},mapping,{opening,closing,starts,to}){
 const keys=Object.values(mapping).filter(Boolean);
 if(new Set(keys).size!==keys.length||!mapping.dated||!mapping.debit||!mapping.credit)throw Error('Map distinct date, debit and credit columns');
 let last=starts,running=paise(opening);
 const valid=s=>/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().startsWith(s);
 if(!valid(starts)||!valid(to)||to<starts)throw Error('Check statement period');
 const rows=data.map((r,i)=>{
  const x=Object.fromEntries(columns.map(k=>[k,r[headers.indexOf(mapping[k])]||'']));
  x.debit||='0';x.credit||='0';
  const a=paise(x.credit),b=paise(x.debit);
  running+=a-b;
  if(!valid(x.dated)||x.dated<last||x.dated>to||x.valued&&!valid(x.valued)||a<0n||b<0n||(a===0n)===(b===0n)||x.balance&&running!==paise(x.balance))
   throw Error('Check ISO dates, amount and balance at row '+(i+2));
  last=x.dated;
  return x;
 });
 if(running!==paise(closing))throw Error('Closing statement balance disagrees');
 return rows;
}

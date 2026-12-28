// Decimal strings cross the RPC boundary. Never convert a journal amount to a JS float.
export function paise(text){
  const match=/^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if(!match)throw Error('Enter an amount with at most two decimal places');
  return (match[1]?-1n:1n)*(BigInt(match[2])*100n+BigInt((match[3]||'').padEnd(2,'0')));
}
export function money(value){
  const cents=typeof value==='bigint'?value:paise(value);
  const abs=cents<0n?-cents:cents;
  return (cents<0n?'−':'')+'₹'+(abs/100n).toLocaleString('en-IN')+'.'+String(abs%100n).padStart(2,'0');
}
export function balance(value){
  const amount=typeof value==='bigint'?value:paise(value);
  return money(amount<0n?-amount:amount)+(amount<0n?' Cr':amount>0n?' Dr':'');
}
export function tree(accounts){
  const children=new Map();
  for(const a of accounts){
    if(!children.has(a.parent))children.set(a.parent,[]);
    children.get(a.parent).push(a);
  }
  const visit=(parent,path)=> (children.get(parent)||[]).flatMap(a=>[
    {...a,path:[...path,a.name].join(' / '),depth:path.length},...visit(a.code,[...path,a.name])
  ]);
  return visit(null,[]);
}
export function totals(rows){
  const result={opening:0n,debit:0n,credit:0n,closingDr:0n,closingCr:0n};
  for(const r of rows){
    for(const key of ['opening','debit','credit'])result[key]+=paise(r[key]);
    const end=paise(r.closing);
    if(end!==paise(r.opening)+paise(r.debit)-paise(r.credit))throw Error('Ledger totals disagree. Refresh before reporting.');
    if(end>0n)result.closingDr+=end;else result.closingCr-=end;
  }
  return result;
}
export function csv(report,rows,exportCsv){
  if(!rows.length)return;
  const columns=Object.keys(rows[0]).map(key=>({key,label:key}));
  const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]/.test(v)&&!/^-[0-9]+([.]\d+)?$/.test(v)?"'"+v:v;
  exportCsv({slug:'books-'+report,columns,rows:rows.map(r=>Object.fromEntries(Object.entries(r).map(([k,v])=>[k,safe(v)])))});
}

export function groupBalances(rows,accounts){
  const result=new Map();
  for(const row of rows){
    let parent=accounts.get(row.code)?.parent;
    while(parent){
      if(!result.has(parent))result.set(parent,{code:parent,opening:0n,debit:0n,credit:0n,closing:0n});
      const group=result.get(parent);
      for(const key of ['opening','debit','credit','closing'])group[key]+=paise(row[key]);
      parent=accounts.get(parent)?.parent;
    }
  }
  return result;
}

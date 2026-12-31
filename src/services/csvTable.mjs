export function parseTable(text,{maxRows=Infinity,maxColumns=Infinity}={}){
 const rows=[];let quoted=false,closed=false,s='',row=[];
 text=text.replace(/^\uFEFF/,'');
 if(text.length>12000000)throw Error('Use a file under 12 MB.');
 for(let i=0;i<=text.length;i++){
  const ch=text[i]??'\n';
  if(ch==='"'){
   if(quoted&&text[i+1]==='"'){s+='"';i++}
   else if(quoted){closed=true;quoted=false}
   else if(closed||s.trim())throw Error('Unexpected quote on row '+(rows.length+1));
   else quoted=true;
  }else if(!quoted&&(ch===','||ch==='\n'||ch==='\r')){
   row.push(s.trim());s='';closed=false;
   if(row.length>maxColumns)throw Error('Use at most '+maxColumns+' columns.');
   if(ch!==','){
    if(ch==='\r'&&text[i+1]==='\n')i++;
    if(row.some(Boolean))rows.push(row);
    if(rows.length>maxRows+1)throw Error('Use at most '+maxRows+' data rows per CSV.');
    row=[];
   }
  }else if(closed&&!/\s/.test(ch))throw Error('Unexpected text after quotes on row '+(rows.length+1));
  else s+=ch;
 }
 if(quoted||rows.length<2)throw Error('Supply a complete CSV with a header and data.');
 const headers=rows.shift();
 if(new Set(headers).size!==headers.length||headers.includes(''))throw Error('Duplicate or empty columns.');
 return rows.map((cells,i)=>{
  if(cells.length!==headers.length)throw Error('Column count mismatch on row '+(i+2));
  return Object.fromEntries(headers.map((key,n)=>[key,cells[n]]));
 });
}

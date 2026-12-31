import React,{useState} from 'react';
import Button from './Button';

const pageSize=100;

export default function AtlasPages({rows,label,children}) {
  const [requested,select]=useState(1);
  const count=Math.ceil(rows.length/pageSize);
  if(count<2)return children(rows);

  const page=Math.min(requested,count);
  const start=(page-1)*pageSize;
  const visible=rows.slice(start,start+pageSize);
  return <>
    <div className="table-footer" role="group" aria-label={label+' pagination'}>
      <span aria-live="polite">Showing {start+1}–{start+visible.length} of {rows.length}</span>
      <div className="pagination">
        <Button type="button" variant="ghost" size="sm" disabled={page===1} onClick={()=>select(page-1)}>Previous</Button>
        <select aria-label={label+' page'} value={page} onChange={e=>select(Number(e.target.value))}>
          {Array.from({length:count},(_,i)=><option key={i} value={i+1}>{i+1} of {count}</option>)}
        </select>
        <Button type="button" variant="ghost" size="sm" disabled={page===count} onClick={()=>select(page+1)}>Next</Button>
      </div>
    </div>
    <React.Fragment key={page}>{children(visible)}</React.Fragment>
  </>;
}

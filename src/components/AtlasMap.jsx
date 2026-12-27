import React, { useMemo, useState } from 'react';
import { MapPin, Radio } from 'lucide-react';
import Button from './Button';
import { overdue } from '../services/atlas.mjs';

// Plate carrée, matching the locally bundled Natural Earth land outline.
// Deliberately schematic transfer links. Never interpolate tracking observations.
export default function AtlasMap({places,assets,select,selected,positions,moves,now,openAsset,openMovement}) {
  const [world,setWorld]=useState(false);
  const [route,setRoute]=useState('');
  const [cluster,setCluster]=useState('');
  const points=useMemo(()=>{
    const counts=new Map();
    for(const asset of assets)counts.set(asset.location,(counts.get(asset.location)||0)+1);
    const sites=places.filter(p=>p.lat && p.lng).map(p=>({
      id:p.id,kind:'site',name:p.name,x:180+Number(p.lng),y:90-Number(p.lat),count:counts.get(p.id)||0
    }));
    const fixes=Object.values(positions).map(p=>({
      id:p.asset,kind:'fix',name:p.source,x:180+Number(p.lng),y:90-Number(p.lat)
    }));
    return [...sites,...fixes];
  },[places,assets,positions]);
  if(!points.length)return <p className="atlas-note">No coordinates recorded. Browse the location tree or add latitude and longitude to a site.</p>;
  const point=id=>points.find(p=>p.kind==='site'&&p.id===id);
  const routes=moves.filter(m=>point(m.origin)&&point(m.destination));
  const links=routes.filter(m=>!route||route===m.id);
  const extent=route && links.length?[point(links[0].origin),point(links[0].destination)]:points;
  const xs=extent.map(p=>p.x),ys=extent.map(p=>p.y);
  const minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);
  const span=world?360:Math.min(360,Math.max(2,(maxX-minX)*1.4,(maxY-minY)*2.8));
  const x0=Math.max(0,Math.min(360-span,(minX+maxX-span)/2));
  const y0=Math.max(0,Math.min(180-span/2,(minY+maxY-span/2)/2));
  const project=p=>({x:100*(p.x-x0)/span,y:200*(p.y-y0)/span});
  const groups=[];
  for(const p of points){
    const {x,y}=project(p);
    if(x<0||x>100||y<0||y>100)continue;
    const group=groups.find(g=>Math.abs(x-g.x)<9&&Math.abs(y-g.y)<13);
    if(group)group.items.push(p);
    else groups.push({x,y,key:p.kind+p.id,items:[p]});
  }
  const open=p=>p.kind==='site'?select(p.id):openAsset(p.id);
  const group=groups.find(g=>g.key===cluster);
  return <>
    <div className="atlas-actions">
      <Button size="sm" onClick={()=>setWorld(!world)}>{world?'Fit network':'World view'}</Button>
      <label>Active transfer<select value={route} onChange={e=>{setRoute(e.target.value);setWorld(false)}}>
        <option value="">All mapped transfers</option>
        {routes.map(m=><option key={m.id} value={m.id}>{m.id} · {m.origin} → {m.destination}</option>)}
      </select></label>
    </div>
    <div className="atlas-map">
      <div className="atlas-land" style={{width:36000/span+'%',height:36000/span+'%',left:-100*x0/span+'%',top:-200*y0/span+'%'}}/>
      <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
        {links.map(m=>{
          const a=project(point(m.origin)), b=project(point(m.destination));
          return <line key={m.id} x1={a.x} y1={a.y} x2={b.x} y2={b.y} vectorEffect="non-scaling-stroke" strokeWidth="2" strokeDasharray="6 5" stroke={overdue(m,now)?'var(--warning)':'var(--accent-ink)'}/>;
        })}
      </svg>
      {groups.map(g=>{
        const p=g.items[0],many=g.items.length>1;
        return <button key={g.key} title={g.items.map(i=>i.name).join(', ')} aria-pressed={g.items.some(i=>i.id===selected)}
          style={{left:Math.max(10,Math.min(g.x,90))+'%',top:Math.max(10,Math.min(g.y,90))+'%'}}
          onClick={()=>many?setCluster(g.key):open(p)}>
          {p.kind==='site'?<MapPin/>:<Radio/>}{many?g.items.length+' pins':p.id}{!many&&p.kind==='site'&&<b>{p.count}</b>}
        </button>;
      })}
    </div>
    {group && <div className="atlas-actions">{group.items.map(p=><Button key={p.kind+p.id} onClick={()=>open(p)}>{p.name} · {p.id}</Button>)}</div>}
    <small>North ↑ · Grouped pins · Dashed links show endpoints only, not travelled routes. Coastlines are approximate at site scale.</small>
    {links.map(m=><button className="atlas-row" key={m.id} onClick={()=>openMovement(m.id)}>
      <span>{m.origin} → {m.destination} · {m.status}<small>{m.ids.join(', ')} {m.shipment && ' · Shipment '+m.shipment}</small></span>
      <span>{overdue(m,now)?'Overdue':m.eta?new Date(m.eta).toLocaleString():'No ETA'}</span>
    </button>)}
  </>;
}

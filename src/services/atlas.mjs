export const openMove=m=>!['Completed','Rejected','Cancelled'].includes(m.status);
export const overdue=(m,now)=>openMove(m)&&!m.arrived&&Date.parse(m.eta)<now;
export const identifier=prefix=>prefix+'-'+crypto.randomUUID().slice(0,12).toUpperCase();
export const label=item=>item ? item.id+' · '+item.name : '—';
export const guestAtlasKey=company=>'velora.atlas.guest.'+company;

// Inventory can replay just the location changes without retaining asset history.
export function applyPlaceEvent(places,event) {
  const {data}=event;
  if(data.kind==='place') places[data.id]={...data,deleted:null};
  if(data.kind==='deletePlace' || data.kind==='restorePlace') {
    places[data.id]={...places[data.id],deleted:data.kind==='deletePlace'?event:null};
  }
}
export const duration=(start,end)=>start && end ? Math.floor((Date.parse(end)-Date.parse(start))/60000)+' min' : '—';
export function nextStages(m,manager) {
  if (!openMove(m)) return [];
  const choices = {
    Draft:['Requested'], Requested:['Awaiting approval'], Approved:['Ready for dispatch','Dispatched'],
    'Ready for dispatch':['Dispatched'], Dispatched:['In transit','Arrived','Received'],
    'In transit':['Arrived','Received'], Arrived:['Received'], Received:['Completed']
  }[m.status] || [];
  if(m.status==='Requested' && !m.approval) choices.unshift('Dispatched','Ready for dispatch');
  if(manager && ['Requested','Awaiting approval'].includes(m.status)) choices.push('Approved','Rejected');
  if(!m.dispatched) choices.push('Cancelled');
  return choices;
}
export function pathFor(places,id) {
  const path=[], seen=new Set();
  while(places[id] && !seen.has(id)) {
    seen.add(id); path.unshift(places[id]); id=places[id].parent;
  }
  return path;
}

// Simulate deletions on a private projection so every item passes the same
// checks as a single deletion before committing anything. Children go first.
export function atlasDeleteCommands(events, kind, role) {
  const model = project(events);
  const locations = kind === 'deletePlace';
  if (!locations && kind !== 'deleteAsset') throw Error('Unknown ATLAS list.');
  const rows = Object.values(locations ? model.places : model.assets).filter(row => !row.deleted);
  if (locations) {
    const depth = new Map(rows.map(row => [row.id,pathFor(model.places,row.id).length]));
    rows.sort((a,b) => depth.get(b.id) - depth.get(a.id));
  }
  return rows.map(row => {
    const command = { kind, id:row.id, confirmed:true };
    validate(model,command,role);
    row.deleted = true;
    return command;
  });
}

// Replay in server revision order. Only registration, correction and completion set location.
export function project(events) {
  const dict=()=>Object.create(null);
  const assets=dict(), places=dict(), moves=dict(), audits=dict(), categories=dict(), resolutions=dict();
  let policy={approval:true,days:30};
  const issues=[];
  for(const event of events) {
    const {at,actor,seq,data:p}=event;
    const {kind,id,location,status}=p;
    const a=assets[id];
    const observe=(item,site)=>{
      item.observed={location:site,at,method:p.method,actor};
      if(item.location===site) item.verified=item.observed;
      else issues.push({key:'mismatch-'+seq+'-'+item.id,id:item.id,location:site,at,title:'Unexpected location',severity:'High'});
    };
    switch(kind) {
      case 'policy': policy={approval:p.approval,days:Number(p.days)}; break;
      case 'category': categories[id]=p; break;
      case 'place': case 'deletePlace': case 'restorePlace':
        applyPlaceEvent(places,event); break;
      case 'deleteAsset': case 'restoreAsset':
        a.deleted=kind==='deleteAsset'?event:null; a.events.push(event); break;
      case 'asset':
        assets[id]={id,profile:p,location,since:at,custodian:p.custodian,events:[event],active:null};
        break;
      case 'edit': a.profile=p; a.events.push(event); break;
      case 'move': {
        const m=moves[id]={...p,created:at,events:[event],arrived:null,dispatched:null,completed:null};
        for(const key of p.ids) {
          assets[key].active=m; assets[key].last=m; assets[key].events.push(event);
        }
        break;
      }
      case 'stage': {
        const m=moves[id];
        m.status=status; m.events.push(event);
        if(status==='Dispatched') m.dispatched=at;
        if(['Arrived','Received'].includes(status)) m.arrived ||= at;
        if(status==='Completed') m.completed=at;
        for(const key of m.ids) {
          const item=assets[key];
          if (!openMove(m)) item.active=null;
          if(status==='Completed') {
            item.location=m.destination; item.since=at; item.verified=null;
          }
          if(status==='Rejected') issues.push({key:'reject-'+seq+'-'+key,id:key,location:m.origin,at,title:'Rejected '+id,severity:'Medium'});
          item.events.push(event);
        }
        break;
      }
      case 'correct': a.location=location; a.since=at; a.verified=null; a.events.push(event); break;
      case 'verify': observe(a,location); a.events.push(event); break;
      case 'custody': a.custodian=p.name; a.events.push(event); break;
      case 'ack': a.events.push(event); break;
      case 'issue': issues.push({key:'manual-'+seq,id,at,title:p.reason,location:a.location,severity:p.severity}); a.events.push(event); break;
      case 'resolve': resolutions[p.issue]={status,reason:p.reason,at,actor}; if(a) a.events.push(event); break;
      case 'audit': audits[id]={id,location,at,actor,expected:Object.values(assets).filter(x=>!x.deleted&&x.location===location).map(x=>x.id),checks:dict()}; break;
      case 'check': {
        const audit=audits[id];
        for(const key of p.ids) {
          audit.checks[key]={at,actor,method:p.method};
          observe(assets[key],audit.location); assets[key].events.push({...event,location:audit.location});
        }
        break;
      }
      case 'close': {
        const audit=audits[id]; audit.closed=at;
        for(const key of audit.expected.filter(x=>!audit.checks[x])) issues.push({key:'missing-'+id+'-'+key,id:key,location:audit.location,at,title:'Unverified in '+id,severity:'Medium'});
        break;
      }
    }
  }
  return {assets,places,moves,audits,categories,issues,resolutions,policy};
}

export function exceptions(model,now) {
  const list=model.issues.filter(x=>!model.assets[x.id]?.deleted);
  for(const a of Object.values(model.assets)) {
    if(a.deleted)continue;
    const {id,location,active:m}=a;
    function add(key,title,time,severity='Medium') {
      if(time<=now) list.push({id,location,key:key+'-'+id+'-'+time,title,at:new Date(time).toISOString(),severity});
    }
    if(m && overdue(m,now)) add(m.id,'Overdue · '+m.id,Date.parse(m.eta),'High');
    add('verify','Verification due',Date.parse(a.verified?.at || a.since)+model.policy.days*86400000);
    const limit=Number(model.places[location]?.maxDays);
    if(limit>0) add('stay','Stay limit exceeded',Date.parse(a.since)+limit*86400000);
  }
  return list.map(x=>({...x,resolution:model.resolutions[x.key],status:model.resolutions[x.key]?.status || 'Open'}));
}

// Index once per file. Include deleted units because their IDs remain reserved.
export function assetIdentityIndex(assets) {
  const index={serial:new Map(),vin:new Map()};
  for(const {id,profile} of Object.values(assets)) {
    for(const field of ['serial','vin']) {
      const value=profile[field]?.trim().toUpperCase();
      if(value)index[field].set(value,id);
    }
  }
  return index;
}

export function validate(model,p,role,identities) {
  const manager=['CEO','Company Manager'].includes(role);
  const {assets,places,moves,audits}=model;
  const {id,kind,location,origin,destination,ids,status}=p;
  function require(ok,message) {if(!ok) throw Error(message)}
  const active=key=>places[key]?.status==='Active'&&!places[key].deleted;
  require(manager || ['Inventory Manager','Logistics Manager'].includes(role),'ATLAS access denied');
  require(/^[A-Z0-9][A-Z0-9_-]{0,63}$/.test(id),'Use an ID with letters, numbers, dashes or underscores.');
  if(['deleteAsset','restoreAsset','deletePlace','restorePlace'].includes(kind)){
    require(manager,'Manager required');
    require(p.confirmed===true,'Confirmation required');
    const unit=kind.endsWith('Asset'),restore=kind.startsWith('restore');
    const row=unit?assets[id]:places[id];
    require(row&&!!row.deleted===restore,'Record missing or already changed');
    if(unit){
      require(!row.active,'Finish or cancel the active movement first');
      require(!places[row.location].deleted,'Restore the recorded location first');
      require(!Object.values(audits).some(a=>!a.closed&&(a.location===row.location||a.expected.includes(id)||a.checks[id])),'Close the related audit first');
    }else{
      require(!places[row.parent]?.deleted,'Restore the parent location first');
      require(!Object.values(places).some(x=>!x.deleted&&x.parent===id),'Move or delete sub-locations first');
      require(!Object.values(assets).some(x=>!x.deleted&&x.location===id),'Move or delete assets at this location first');
      require(!Object.values(audits).some(a=>!a.closed&&a.location===id),'Close the related audit first');
      require(!Object.values(moves).some(m=>openMove(m)&&[m.origin,m.destination].includes(id)),'Finish or cancel the active movement first');
    }
    return;
  }
  if(['edit','correct','verify','custody','issue','ack','resolve'].includes(kind))require(assets[id]&&!assets[id].deleted,'Restore this asset first');
  if(['correct','policy'].includes(kind)) require(manager,'Manager required');
  if(['asset','edit','place','category','custody'].includes(kind)) require(role!=='Logistics Manager','Inventory permission required');
  if(['asset','verify','correct','audit'].includes(kind)) require(active(location),'Select an active location');
  if(['place','asset','edit','category','custody'].includes(kind)) require(p.name?.trim(),'Name required');
  if(['move','correct','verify','custody','issue','resolve'].includes(kind)) require(p.reason?.trim(),'Reason required');
  if(kind==='place') {
    require(!places[id]?.deleted&&!places[p.parent]?.deleted,'Restore the deleted location first');
    require(!p.parent || (places[p.parent] && !pathFor(places,p.parent).some(x=>x.id===id)),'Circular hierarchy');
    require(Boolean(p.lat)===Boolean(p.lng) && (!p.lat || (Math.abs(+p.lat)<=90 && Math.abs(+p.lng)<=180)),'Enter valid latitude and longitude together');
  }
  if(kind==='asset') require(!assets[id],'Asset ID already exists');
  if(['asset','edit'].includes(kind) && (p.serial||p.vin)) {
    const index=identities||assetIdentityIndex(assets);
    for(const k of ['serial','vin']) {
      const owner=index[k].get(p[k]?.trim().toUpperCase());
      require(!owner||owner===id,'Duplicate '+k);
    }
  }
  if(['move','check'].includes(kind)) require(ids.length && ids.length===new Set(ids).size && ids.every(x=>assets[x]&&!assets[x].deleted),'Select unique registered assets');
  if(kind==='move') {
    require(!moves[id] && active(destination) && destination!==origin,'Choose a different active destination');
    require(ids.every(x=>assets[x].location===origin && !assets[x].active),'Origin mismatch or active transfer');
    require(['Requested','Draft','Awaiting approval'].includes(status),'Invalid initial stage');
  }
  if(kind==='stage') {
    const m=moves[id];
    require(m && nextStages(m,manager).includes(status),'Invalid or unauthorized transition');
    require(['Cancelled','Rejected'].includes(status)||active(m.destination),'Reactivate the destination first');
    if(status==='Completed') require(p.confirmed,'Confirm receipt');
  }
  if(kind==='correct') require(p.confirmed && assets[id].location===origin && origin!==location && !assets[id].active,'Invalid correction or open transfer');
  if(kind==='audit') require(!audits[id],'Duplicate audit');
  if(['check','close'].includes(kind)) require(audits[id] && !audits[id].closed,'Audit closed');
}

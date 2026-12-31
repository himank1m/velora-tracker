import React,{useState} from 'react';
import {ChevronRight,Download,Upload} from 'lucide-react';
import Button from './Button';
import AtlasPages from './AtlasPages';
import {assetColumns,assetImportLimits,assetPreview} from '../services/atlasImport.mjs';

export default function AtlasAssetImport({model,vehicles,role,revision,disabled,exportCsv,importAssets}) {
  const [preview,stage]=useState(null);
  const [working,wait]=useState(false);
  const [error,fail]=useState('');
  const [message,notify]=useState('');
  const busy=working||disabled;
  const active=Object.values(model.places).filter(p=>p.status==='Active'&&!p.deleted);
  const stale=preview && revision!==preview.revision;
  function reset(){
    stage(null);
    fail('');
    notify('');
  }
  async function read(event) {
    const file=event.target.files[0];
    event.target.value='';
    if(!file)return;
    reset();
    wait(true);
    try {
      if(file.size>assetImportLimits.fileMB*1000000)throw Error('Choose a UTF-8 CSV up to '+assetImportLimits.fileMB+' MB.');
      const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
      stage({...assetPreview(text,model,vehicles,role),filename:file.name,revision});
    }catch(e){fail(e.message||'Could not read asset CSV.')}
    finally{wait(false)}
  }
  async function commit() {
    if(busy||!preview||stale||preview.errors.length)return;
    wait(true);
    fail('');
    try {
      const {entries,filename}=preview;
      await importAssets(entries,preview.revision);
      stage(null);
      notify('Imported '+entries.length+' asset'+(entries.length===1?'':'s')+' from '+filename+'.');
    }catch(e){fail(e.name==='QuotaExceededError'?'Guest storage is full. No assets were imported.':e.message||'Refresh ATLAS to check the import before retrying.')}
    finally{wait(false)}
  }
  return <details className="import-disclosure">
    <summary><Upload size={16}/>Import assets<ChevronRight size={16}/></summary>
    <section className="atlas-box">
      <p>Use one row per physical asset. Enter a name, category and an active ATLAS location ID or unique name. Leave the ID blank to generate one.</p>
      <small>Up to {assetImportLimits.rows.toLocaleString('en-US')} rows · UTF-8 CSV · {assetImportLimits.fileMB} MB · Purchase dates use YYYY-MM-DD. Imports create new assets and leave stock quantities unchanged.</small>
      <div className="atlas-actions">
        <Button type="button" onClick={()=>exportCsv({slug:'atlas-assets-template',columns:assetColumns.map(key=>({key,label:key})),rows:[]})}><Download/>Download template</Button>
        <label className={'csv-upload'+(busy||!active.length?' disabled':'')}>
          <Upload size={16}/><span>{working?'Working…':'Upload CSV'}</span>
          <input type="file" aria-label="Upload asset CSV" accept=".csv,text/csv" disabled={busy||!active.length} onChange={read}/>
        </label>
      </div>
      {!active.length&&<p role="status">Create or activate an ATLAS location before importing.</p>}
      {message&&<p role="status">{message}</p>}
      {error&&<p className="app-message error" role="alert">{error}</p>}
      {preview&&<>
        <strong>{preview.filename} · {preview.entries.length} ready · {preview.errors.length} errors</strong>
        {preview.hasSince&&<small>The report’s Since column is ignored. New asset journeys start at import time.</small>}
        {stale&&<p role="alert">ATLAS changed. Upload the file again to recheck it.</p>}
        {preview.errors.length>0?<div role="alert">
          <p>Fix these rows and upload again. No assets have been saved.</p>
          <AtlasPages rows={preview.errors} label="Import errors">{errors=>
            <ul className="atlas-import-preview">{errors.map(e=><li key={e.row}>Row {e.row} — {e.error}</li>)}</ul>}
          </AtlasPages>
        </div>:<AtlasPages rows={preview.entries} label="Import preview">{entries=>
        <div className="table-shell atlas-import-preview" tabIndex={0}>
          <table aria-label="Asset import preview"><thead><tr>{['Asset ID','Name','Category','Location','Serial number','VIN'].map(k=><th key={k}>{k}</th>)}</tr></thead>
            <tbody>{entries.map(p=><tr key={p.id}><td>{p.id}</td><td>{p.name}</td><td>{p.category}</td>
              <td>{p.location} · {model.places[p.location]?.name}</td><td>{p.serial}</td><td>{p.vin}</td></tr>)}</tbody>
          </table>
        </div>}</AtlasPages>}
        <div className="atlas-actions">
          {!preview.errors.length&&<Button type="button" variant="primary" disabled={busy||stale} onClick={commit}>
            Import {preview.entries.length} asset{preview.entries.length===1?'':'s'}
          </Button>}
          <Button type="button" disabled={busy} onClick={reset}>Cancel</Button>
        </div>
      </>}
    </section>
  </details>;
}

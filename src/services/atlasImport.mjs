import { assetIdentityIndex, identifier, validate } from './atlas.mjs';
import { inventoryLocations } from './inventoryLocations.mjs';
import { parseTable } from './csvTable.mjs';

export const assetImportLimits={rows:5000,fileMB:5,encodedBytes:8800000};

export const assetColumns = [
  'id','name','category','location','status','custodian','stock','type','brand','model','serial','vin',
  'registration','image','description','purchase_date','price','supplier','po','ownership','department',
  'employee','warranty','reference','notes','documents'
];
const aliases = {
  asset_id:'id', record_id:'id', asset_name:'name', asset_type:'type', asset_status:'status',
  location_id:'location', location_name:'location', inventory_id:'stock', stock_id:'stock',
  inventory_stock_reference:'stock', serial_number:'serial', chassis_number:'vin', vin_or_chassis:'vin',
  registration_number:'registration', image_url:'image', purchasedate:'purchaseDate', purchase_date:'purchaseDate',
  purchase_price:'price', purchase_order:'po', ownership_status:'ownership', responsible_employee:'employee'
};
function column(header) {
  const attribute = /^attribute\s*[·:]\s*(.+)$/i.exec(header);
  if (attribute) return 'attribute · '+attribute[1].trim();
  const key = header.toLowerCase().replace(/[\s-]+/g,'_');
  if (Object.hasOwn(aliases,key)) return aliases[key];
  // Asset register reports include "Since". Registration time always comes from the journal.
  if (key==='since'||assetColumns.includes(key)) return key;
  throw Error('Unknown column “'+header+'”. Use the ATLAS template.');
}

export function assetPreview(text,model,vehicles,role) {
  if (text.includes('\0')) throw Error('Save the file as a UTF-8 CSV.');
  const rows=parseTable(text,{maxRows:assetImportLimits.rows,maxColumns:100});
  const keys=Object.keys(rows[0]).map(header=>[header,column(header)]);
  const columns=new Set(keys.map(([,key])=>key));
  if (columns.size!==keys.length) throw Error('Duplicate columns. Use each asset field once.');
  for (const key of ['name','category','location']) {
    if (!columns.has(key)) throw Error('Missing required column “'+key+'”.');
  }
  const sites=inventoryLocations(model.places);
  const identities=assetIdentityIndex(model.assets);
  const stocks=new Map(vehicles.map(v=>[v.id.toUpperCase(),v.id]));
  const categories=Object.values(model.categories);
  const entries=[],errors=[];
  const seen={id:new Map(),vin:new Map(),serial:new Map()};
  for (const [index,row] of rows.entries()) {
    const number=index+2;
    const item={kind:'asset'};
    try {
      for (const [header,key] of keys) {
        if (row[header] && key!=='since') item[key]=row[header];
      }
      item.id=item.id?.toUpperCase()||identifier('A');
      item.status ||= 'Available';
      if (!item.name || !item.category || !item.location) throw Error('Name, category and location are required.');
      const site=sites.byId.get(item.location.toUpperCase())||sites.resolve(item.location);
      if (site?.status!=='Active') throw Error('Use an active ATLAS location ID or a unique active name for “'+item.location+'”.');
      item.location=site.id;
      if (item.stock) {
        const stock=stocks.get(item.stock.toUpperCase());
        if (!stock) throw Error('Unknown inventory stock ID “'+item.stock+'”.');
        item.stock=stock;
      }
      if (item.price && (!/^\d+(\.\d+)?$/.test(item.price)||!Number.isFinite(Number(item.price)))) {
        throw Error('Use a nonnegative purchase price without currency symbols or separators.');
      }
      if (item.purchaseDate) {
        const d=new Date(item.purchaseDate+'T00:00:00Z');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(item.purchaseDate)||!d.getUTCFullYear()||d.toISOString().slice(0,10)!==item.purchaseDate)
          throw Error('Use a valid purchase date in YYYY-MM-DD format.');
      }
      for (const key of columns) if (key.startsWith('attribute · ') && item[key]) {
        const category=categories.find(c=>c.name===item.category);
        if (!category?.fields.split(',').some(field=>'attribute · '+field.trim()===key))
          throw Error('Unknown '+key+' for '+item.category+'. Check the category definition.');
      }
      for (const [key,map] of Object.entries(seen)) {
        const value=item[key]?.toUpperCase();
        if (value && map.has(value)) throw Error('Duplicate '+key.toUpperCase()+' from row '+map.get(value)+'.');
      }
      validate(model,item,role,identities);
      if (JSON.stringify(item).length>120000) throw Error('Reduce this asset’s text fields.');
      for (const [key,map] of Object.entries(seen)) if(item[key])map.set(item[key].toUpperCase(),number);
      entries.push(item);
    } catch(e) { errors.push({row:number,error:e.message}); }
  }
  if (new TextEncoder().encode(JSON.stringify(entries)).length>assetImportLimits.encodedBytes)
    throw Error('The expanded asset details are too large. Split this CSV into smaller files.');
  return {entries,errors,hasSince:columns.has('since')};
}

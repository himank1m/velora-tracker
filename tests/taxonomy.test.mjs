import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {currencies,countries,framework,importRows,exportRows,taxPdf,invoiceItems} from '../src/services/taxonomy.mjs';
test('Five regional mappings keep service and customs codes separate',()=>{
 assert.deepEqual(new Set(currencies),new Set(['INR','GBP','USD','BRL','AED']));
 for(const m of countries)assert.ok(framework(m,'Service').length);
 assert.ok(!framework('GB','Service').includes('UK commodity'));
 assert.ok(!framework('US','Service').includes('HTSUS'));
});
test('Bulk import preserves leading zeros and quoted descriptions, checks the complete header',()=>{
 const rows=[{kind:'code',market:'IN',code:'000000',type:'Goods',description:'Test, "sample"\nonly'}];
 const csv=exportRows('code',rows);
 const parsed=importRows('code','IN',csv);
 assert.equal(parsed[0].description,rows[0].description);
 assert.equal(parsed[0].code,'000000');
 assert.throws(()=>importRows('code','BR',csv));
 assert.throws(()=>importRows('code','IN','a,a\n1,2'));
 assert.throws(()=>importRows('code','IN',csv+'\nshort'));
 assert.throws(()=>importRows('code','IN',csv+'"'));
 const rule={kind:'rule',market:'US',components:[{name:'Local',rate:'1'}]};
 assert.deepEqual(importRows('rule','US',exportRows('rule',[rule]))[0].components,rule.components);
});
test('Classified order PDF and billing retain supplied fields without adding assumed rates',()=>{
 const doc={currency:'GBP',base:'INR',context:{date:'2026-11-04'},lines:[{description:'Fixture',sku:'E',framework:'UK commodity',code:'0000000000',qty:1,price:10,components:[],mode:'Exempt'}]};
 assert.equal(invoiceItems(doc)[0].name,'Fixture');
 assert.ok(JSON.stringify(taxPdf(doc)).includes('UK commodity 0000000000'));
});
test('UK DBT report adapter reads an official local download and narrows chapter 87',{skip:!process.env.TAXONOMY_DBT},()=>{
 const csv=readFileSync(process.env.TAXONOMY_DBT,'utf8');
 const codes=importRows('code','GB',csv,'870310');
 assert.ok(codes.length>0&&codes.every(x=>x.code.startsWith('870310')&&x.description&&x.framework==='UK commodity'&&!x.state));
 assert.throws(()=>importRows('code','GB',csv,''));
 assert.throws(()=>importRows('code','IN',csv,'870310'));
});

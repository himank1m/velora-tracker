import test from 'node:test';
import assert from 'node:assert/strict';
import { nextDisplayId, prefixedId, newDisplayId, orderByReference } from '../src/services/recordIds.mjs';

for (const [key,prefix] of Object.entries({procurementId:'PRC',id:'VLM',shipmentId:'SHP',quoteId:'QUO',orderNumber:'VLO'})) {
  test(prefix+' uses only its own numeric sequence and keeps supplied suffixes',()=>{
    const old = ['DEMO-8888','12345','0009','OLD-0001',prefix+'-ABC-7777'].map(value=>({[key]:value}));
    assert.equal(nextDisplayId(old,key),prefix+'-0001');
    assert.equal(newDisplayId([],key,''),prefix+'-0001');
    assert.equal(prefixedId(key,'42'),prefix+'-0042');
    assert.equal(prefixedId(key,prefix.toLowerCase()+'-0067'),prefix+'-0067');
    assert.equal(prefixedId(key,prefix+'-'+prefix+'-BAY9'),prefix+'-BAY9');
    const all=[...old,{[key]:prefix+'-0021'},{[key]:prefix+'-0001'}];
    assert.equal(nextDisplayId(all,key),prefix+'-0022');
    assert.equal(nextDisplayId([{[key]:prefix+'-9999'}],key),prefix+'-10000');
    assert.throws(()=>newDisplayId(all,key,'21'),/already exists/);
    assert.equal(old[0][key],'DEMO-8888');
  });
}

test('Legacy exact matches win, with fallback for references to prefixed orders',()=>{
  const old={orderNumber:'12',id:'legacy'}, current={orderNumber:'VLO-0012',id:'current'};
  assert.equal(orderByReference([current,old],'12'),old);
  assert.equal(orderByReference([current,old],'current'),current);
  assert.equal(orderByReference([current],'12'),current);
  assert.equal(orderByReference([current],'VLO-0012'),current);
  assert.equal(orderByReference([current],''),undefined);
});

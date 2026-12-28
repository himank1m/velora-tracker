import test from 'node:test';
import assert from 'node:assert/strict';
import {paise,totals,groupBalances,balance,money,tree,csv} from '../src/services/books.mjs';
test('Journal totals retain paise beyond JS safe integer limits',()=>{
  const large='999999999999999999.99';
  assert.equal(paise(large)+1n,100000000000000000000n);
  assert.equal(balance('-0.01'),'₹0.01 Cr');
  assert.equal(money('0.10'),'₹0.10');
  assert.throws(()=>paise('1.001'));
  assert.throws(()=>paise('1e2'));
  const t=totals([{opening:'0',debit:large,credit:'0',closing:large},
    {opening:'0',debit:'0',credit:large,closing:'-'+large}]);
  assert.equal(t.closingCr,t.closingDr);
  assert.throws(()=>totals([{opening:'0',debit:'1',credit:'0',closing:'0'}]));
});
test('Account tree preserves custom subgroups and CSV escapes spreadsheet commands',()=>{
 const accounts=tree([{code:'A',parent:null,name:'Assets'},{code:'B',parent:'A',name:'Bank'},{code:'C',parent:'B',name:'Current'}]);
 const grouped=groupBalances([{code:'C',opening:'0',debit:'1',credit:'0',closing:'1'}],new Map(accounts.map(a=>[a.code,a])));
 assert.equal(grouped.get('A').closing,100n);assert.equal(grouped.get('B').debit,100n);
 assert.equal(accounts[2].path,'Assets / Bank / Current');
 csv('trial',[{name:'=bad',opening:'-2.00'}],report=>assert.deepEqual(report.rows,[{name:"'=bad",opening:'-2.00'}]));
});

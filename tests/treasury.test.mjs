import test from 'node:test';
import assert from 'node:assert/strict';
import {parseStatement,preview} from '../src/services/treasury.mjs';
test('Statement mappings, quotes, exact paise and invalid imports',()=>{
 const file=parseStatement('\uFEFFDate,Debit,Credit,Narration,Balance\r\n2026-04-01,,0.10,"A, ""B""",1.10\r\n2026-04-02,0.20,,,0.90');
 const q={opening:'1',closing:'0.9',starts:'2026-04-01',to:'2026-04-30'};
 assert.equal(preview(file,file.mapping,q)[0].details,'A, "B"');
 assert.throws(()=>preview(file,file.mapping,{...q,closing:'1'}));
 assert.throws(()=>preview(file,{...file.mapping,debit:'Credit'},q));
 assert.throws(()=>parseStatement('A,A\n1,2'));
 assert.throws(()=>parseStatement('A,B\n"one,2'));
 file.data[0][0]='2026-02-30';
 assert.throws(()=>preview(file,file.mapping,q));
});

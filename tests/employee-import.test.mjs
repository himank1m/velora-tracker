import test from 'node:test';
import assert from 'node:assert/strict';
import { parseEmployeeCsv, reviewEmployees, materializeEmployees, employeeHeaders } from '../src/services/employeeImport.mjs';

const today = '2026-12-29';
const staff = [{id:'manager-uuid', employeeCode:'EMP-0004', email:'manager@example.test'}];
const review = text => reviewEmployees(parseEmployeeCsv(text),staff,today);

test('Employee CSV accepts exported headings, UTF-8, quoted fields and default values', () => {
  const preview = review('\uFEFFEmployee ID,Full Name,Department,Role,Status,Joining Date\r\n,"Pat, ""P"" Ali",,Coordinator,,\r\n');
  assert.deepEqual(preview.issues,[]);
  const [item] = materializeEmployees(preview);
  assert.equal(item.fullName,'Pat, "P" Ali');
  assert.equal(item.employeeCode,'EMP-0005');
  assert.equal(item.dateOfJoining,today);
  assert.equal(item.department,'Operations');
  assert.equal(item.employmentType,'Full Time');
  assert.equal(item.status,'Active');
  assert.equal(item.reportingManagerId,'');
});

test('Template maps every field and supports a known employee ID or UUID',()=>{
  const text = employeeHeaders.join(',')+'\nEMP-6,Lina,https://example.test/photo.png,lina@example.test,+91 123,HR,Lead,2024-02-29,part-time,emp-0004,On Leave';
  for (const csv of [text,text.replace('emp-0004','manager-uuid')]) {
    const [item] = materializeEmployees(review(csv));
    assert.equal(item.reportingManagerId,'manager-uuid');
    assert.equal(item.phone,'+91 123');
    assert.equal(item.profilePhotoUrl,'https://example.test/photo.png');
    assert.equal(item.employmentType,'Part Time');
    assert.equal(item.status,'On Leave');
  }
});

test('Manager rows may follow their team and explicit codes are reserved before defaults',()=>{
  const result=review('employee_code,full_name,job_title,manager_id\n,Team member,Analyst,M-11\nM-11,Lead,Supervisor,EMP-0004\n,Another,Analyst,');
  const [first,second,third] = materializeEmployees(result);
  assert.equal(first.employeeCode,'EMP-0012');
  assert.equal(third.employeeCode,'EMP-0013');
  assert.equal(first.reportingManagerId,second.id);
  assert.equal(second.reportingManagerId,'manager-uuid');
  assert.equal(new Set([first.id,second.id,third.id]).size,3);
});

test('Duplicate codes or emails, bad values, manager loops and missing references block the full file',()=>{
  const result=review('employee_id,full_name,role,email,date_of_joining,status,employment_type,reporting_manager_id\n\nemp-0004,Existing,Lead,MANAGER@example.test,2025-02-29,Bad,Unknown,X\nA,Alex,Analyst,a@example.test,,,,B\nB,Sam,Analyst,A@example.test,,,,A\na,,,,,,,');
  const errors=result.issues.join('\n');
  for (const message of [/Row 3 .*already exists/,/Row 3 .*Email/,/joining date/,/employment type/,/valid status/,/manager ID/,/Row 5 .*Email/,/loops back/,/Row 6 .*already exists/,/full name/,/Enter a role/]) assert.match(errors,message);
  assert.throws(()=>materializeEmployees(result),/Correct/);
  assert.match(review('employee_id,name,role,reporting_manager_id\nX,A,Lead,X').issues[0],/loops/);
  assert.match(review('name,role,email\nA,Lead,missing-at').issues[0],/email address/);
});

test('Employee imports reject unknown ownership fields, duplicate headers and malformed CSV',()=>{
  for(const input of ['full_name,role','name,role,full_name\na,b,c','name,email\na,b',
    'name,role,company_id\na,b,c','name,role,id\na,b,c','name,role\na,b,c','name,role\n"a,b','name,role\na,"b"x']) {
    assert.throws(()=>parseEmployeeCsv(input));
  }
});

test('A large reporting chain uses unique IDs without recursive calls',()=>{
  const size=1500;
  const file='employee_id,name,role,manager_id\n'+Array.from({length:size},(_,i)=>'E'+i+',Person '+i+',Operations,'+(i===size-1?'':'E'+(i+1))).join('\n');
  const batch=materializeEmployees(review(file));
  assert.equal(batch.length,size);
  assert.equal(batch[0].reportingManagerId,batch[1].id);
  assert.equal(new Set(batch.map(row=>row.id)).size,size);
});

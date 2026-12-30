export const employmentTypes = ['Full Time', 'Part Time', 'Contract', 'Internship', 'Consultant'];
export const employeeStatuses = ['Active', 'On Leave', 'Suspended', 'Resigned', 'Terminated'];
export const employeeHeaders = [
  'employee_id', 'full_name', 'profile_photo_url', 'email', 'phone', 'department',
  'role', 'date_of_joining', 'employment_type', 'reporting_manager_id', 'status',
];

const aliases = new Map(Object.entries({
  employee_code:'employee_id', name:'full_name', employee_name:'full_name', photo_url:'profile_photo_url',
  email_address:'email', phone_number:'phone', mobile:'phone', job_title:'role', designation:'role',
  joining_date:'date_of_joining', manager_id:'reporting_manager_id', reporting_manager:'reporting_manager_id',
  reporting_manager_code:'reporting_manager_id',
}));
const key = value => String(value ?? '').trim().toLowerCase();
const normalize = value => key(value).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

// Preserve original line numbers, including blank lines and quoted newlines.
function readRows(text) {
  if (/[\u0000\ufffd]/.test(text)) throw Error('Save the employee list as a UTF-8 CSV file.');
  const rows = [];
  let fields = [], value = '', quoted = false, closed = false, line = 1, start = 1;
  const source = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n') + '\n';
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char !== '"') value += char;
      else if (source[i+1] === '"') { value += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (char === ',' || char === '\n') {
      fields.push(value.trim());
      value = '';
      closed = false;
      if (char === '\n') {
        if (fields.some(Boolean)) rows.push({ line:start, fields });
        fields = [];
        start = line + 1;
      }
    } else if (closed || (char === '"' && value)) {
      throw Error('Row ' + start + ' has an invalid quoted field.');
    } else if (char === '"') quoted = true;
    else value += char;
    if (char === '\n') line++;
  }
  if (quoted) throw Error('Row ' + start + ' has an unclosed quote.');
  if (rows.length < 2) throw Error('Include a header and at least one employee.');
  return rows;
}

export function parseEmployeeCsv(text) {
  const [header,...rows] = readRows(text);
  const names = header.fields.map(normalize).map(name => aliases.get(name) || name);
  if (new Set(names).size !== names.length || names.includes('')) throw Error('Use unique, nonempty column names.');
  if (!names.includes('full_name') || !names.includes('role')) throw Error('Include both full_name and role columns.');
  const unknown = names.filter(name => !employeeHeaders.includes(name));
  if (unknown.length) throw Error('Remove unsupported columns or use the template. Unrecognized fields include ' + unknown.join(', ') + '.');
  return rows.map(({line,fields}) => {
    if (fields.length !== names.length) throw Error('Row ' + line + ' must have ' + names.length + ' fields. Check commas and quotes.');
    return {line, values:Object.fromEntries(names.map((name,i) => [name, fields[i]]))};
  });
}

export function nextEmployeeNumber(codes) {
  let highest = 0;
  for (const code of codes) {
    const number = Number(String(code).match(/(\d+)$/)?.[1]);
    if (Number.isSafeInteger(number) && number < Number.MAX_SAFE_INTEGER) highest = Math.max(highest,number);
  }
  return highest + 1;
}

export const employeeCode = number => 'EMP-' + String(number).padStart(4,'0');

export function reviewEmployees(rows, existing, today) {
  const codes = new Map(), ids = new Map(), emails = new Set(), issues = [];
  for (const employee of existing) {
    const code = key(employee.employeeCode);
    if (code) codes.set(code, codes.has(code) ? null : employee);
    ids.set(key(employee.id),employee);
    if (key(employee.email)) emails.add(key(employee.email));
  }
  // Reserve explicit IDs first, even if they occur after a blank ID.
  let next = nextEmployeeNumber([...codes.keys(),...rows.map(row => row.values.employee_id)]);
  const records = rows.map(({line,values:v}, index) => {
    const problem = reason => issues.push('Row ' + line + ' — ' + reason);
    const code = v.employee_id || employeeCode(next++);
    if (codes.has(key(code))) problem('Employee ID ' + code + ' already exists.');
    else codes.set(key(code),{index,employeeCode:code});
    if (!v.full_name) problem('Enter a full name.');
    if (!v.role) problem('Enter a role.');
    if (v.email) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) problem('Check the email address.');
      if (emails.has(key(v.email))) problem('Email already belongs to another employee.');
      emails.add(key(v.email));
    }
    const joined = v.date_of_joining || today;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(joined) || joined.startsWith('0000') ||
      !Number.isFinite(Date.parse(joined)) || new Date(joined).toISOString().slice(0,10) !== joined) {
      problem('Use a valid joining date in YYYY-MM-DD format.');
    }
    function option(value, choices, label) {
      if (!value) return choices[0];
      const choice = choices.find(item => normalize(item) === normalize(value));
      if (!choice) problem('Choose a valid ' + label + ' from ' + choices.join(', ') + '.');
      return choice;
    }
    return {
      employeeCode:code, fullName:v.full_name, role:v.role, email:v.email || '', phone:v.phone || '',
      department:v.department || 'Operations', profilePhotoUrl:v.profile_photo_url || '', dateOfJoining:joined,
      employmentType:option(v.employment_type,employmentTypes,'employment type'),
      status:option(v.status,employeeStatuses,'status'), reportingManagerId:'',
    };
  });

  // Resolve managers only in this company's directory or within this file.
  const managers = rows.map(({line,values},index) => {
    const ref = key(values.reporting_manager_id);
    if (!ref) return null;
    const manager = codes.has(ref) ? codes.get(ref) : ids.get(ref);
    if (!manager || (manager.index != null && !rows[manager.index].values.employee_id)) {
      issues.push('Row ' + line + ' — Use an existing manager ID or give the manager an explicit employee ID in this file.');
      return null;
    }
    records[index].reportingManagerId = manager.id || '';
    return {code:manager.employeeCode, index:manager.index ?? null};
  });
  const visited = new Set();
  for (let i = 0; i < rows.length; i++) {
    const chain = new Set();
    let j = i;
    while (j != null && !visited.has(j)) {
      if (chain.has(j)) {
        issues.push('Row ' + rows[j].line + ' — The reporting chain loops back to this employee.');
        break;
      }
      chain.add(j);
      j = managers[j]?.index;
    }
    for (const item of chain) visited.add(item);
  }
  return {records, managers, issues};
}

export function materializeEmployees(review) {
  if (!review.records.length || review.issues.length) throw Error('Correct the file before importing employees.');
  // Preallocate UUIDs so one INSERT can link a manager in any row order.
  const ids = review.records.map(() => crypto.randomUUID());
  return review.records.map((employee,i) => {
    const manager = review.managers[i]?.index;
    return {...employee, id:ids[i], reportingManagerId:manager == null ? employee.reportingManagerId : ids[manager]};
  });
}

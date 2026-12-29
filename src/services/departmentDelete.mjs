import { guestPatch } from './synchronyGuest.mjs';

// Keep in sync with the allowlist in department_bulk_delete. The key is the
// guest collection, the table is the server register, never a URL parameter.
export const registers = {
  vehicles:            { table:'vehicles', label:'inventory', module:'Inventory' },
  procurementRequests: { table:'procurement_requests', label:'procurement requests', module:'Procurement' },
  suppliers:           { table:'suppliers', label:'suppliers', module:'Procurement' },
  orders:              { table:'orders', label:'orders', module:'Orders' },
  quotes:              { table:'quotes', label:'quotes', module:'Quotes' },
  customers:           { table:'customers', label:'customers', module:'Customers' },
  shipments:           { table:'shipments', label:'shipments', module:'Shipments' },
  logisticsPartners:   { table:'logistics_partners', label:'logistics partners', module:'Shipments' },
  financeRecords:      { table:'finance_records', label:'profit center records', module:'Finance' },
  documents:           { table:'documents', label:'documents', module:'Documents' },
  employees:           { table:'employees', label:'employees', module:'HR' },
  hrDepartments:       { table:'hr_departments', label:'departments', module:'HR' },
  payrollRecords:      { table:'payroll_records', label:'payroll records', module:'HR' },
  attendanceRecords:   { table:'attendance_records', label:'attendance records', module:'HR' },
  leaveRequests:       { table:'leave_requests', label:'leave requests', module:'HR' },
  performanceNotes:    { table:'performance_notes', label:'performance notes', module:'HR' },
};

export function canClearRegister(permissions, key) {
  if (!permissions || !Object.hasOwn(registers,key)) return false;
  const { module } = registers[key];
  if (module === 'Finance') return permissions.canManageFinance();
  if (module === 'HR') return permissions.canManageHR() &&
    (key !== 'payrollRecords' || permissions.canViewFinancials());
  return permissions.canDeleteRecords(module);
}

function checkGuestLinks(records, key, rows) {
  if (key === 'employees') {
    const ids = new Set(rows.map(r => r.id));
    const linked = ['payrollRecords','attendanceRecords','leaveRequests','performanceNotes',
      'salaryHistory','bonuses','deductions','payslips'];
    if (linked.some(k => records[k]?.some(r => ids.has(r.employeeId)))) {
      throw Error('Employees have linked HR or payroll records. Resolve those links first.');
    }
  }
  const events = records.synchrony || [];
  if (key === 'orders' || key === 'quotes') {
    const refs = new Set(rows.map(r => key === 'quotes' ? 'quotes:' + r.quoteId : r.id));
    if (events.some(e => e.kind === 'lock' && refs.has(key === 'quotes' ? e.ref : e.data.order))) {
      throw Error('This list includes a locked sale or its quote. It cannot be cleared.');
    }
  }
  if (key === 'vehicles') {
    const held = new Map();
    for (const {kind,data} of events) {
      if (kind === 'allocate' || kind === 'settle') {
        held.set(data.stock,(held.get(data.stock) || 0) + (kind === 'allocate' ? 1 : -1) * Number(data.units));
      }
    }
    if (rows.some(r => held.get(r.id) > 0)) throw Error('Stock committed to a sale. Reconcile the allocation first.');
  }
}

// Read fresh storage on both calls. Persist all guest changes in a single write,
// including the Synchrony removal events, leaving other registers untouched.
export function guestRegisterDelete(records, key, snapshot = null) {
  if (!records || !Object.hasOwn(registers,key)) throw Error('Register unavailable.');
  const rows = records[key] ?? [];
  if (!Array.isArray(rows)) throw Error('Register unavailable.');
  const current = JSON.stringify([key, rows]);
  checkGuestLinks(records,key,rows);
  if (snapshot === null) return { count:rows.length, snapshot:current };
  if (snapshot !== current || !rows.length) throw Error('Records changed. Reopen Delete all to review the latest count.');
  if (key === 'documents') {
    return { deleted:rows.length, next:{ ...records, documents:[], trashedDocuments:[...rows,...(records.trashedDocuments || [])] } };
  }
  return { deleted:rows.length, next:guestPatch(guestPatch(records), { [key]:[] }) };
}

export async function companyRegisterDelete(client, company, key, snapshot = null) {
  if (!company || !Object.hasOwn(registers,key)) throw Error('Select a company before continuing.');
  const { data, error } = await client.rpc('department_bulk_delete', {
    p_company:company, p_register:registers[key].table, p_snapshot:snapshot,
  });
  if (error) {
    if (error.code === '42501') throw Error('Your account cannot clear this list for this company.');
    if (error.code === '23503') throw Error('Another record depends on this list. Resolve the link first.');
    if (error.code === 'P0001') throw Error(error.message);
    if (error.code === 'PGRST202') throw Error('The company database needs the Delete all update.');
    throw Error('Could not verify the result. Refresh the list before trying again.');
  }
  if (snapshot === null ? !(Number.isSafeInteger(data?.count) && data.count >= 0 && data.snapshot)
      : !(Number.isSafeInteger(data?.deleted) && data.deleted > 0)) {
    throw Error('Could not verify the result. Refresh the list before trying again.');
  }
  return data;
}

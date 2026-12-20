export const customerStages = ['Prospect', 'Qualified', 'Customer', 'Dormant'];
export const emptyCustomerMaster = {
  billingName: '', billingAddress: '', shippingAddress: '', region: '', postalCode: '',
  taxId: '', creditDays: '', creditLimit: '', stage: '', followUp: '', followUpNote: '',
};
const lengths = { billingName: 100, billingAddress: 240, shippingAddress: 240, region: 80, postalCode: 24, taxId: 60, followUpNote: 300 };
const todayLocal = () => {
  const d = new Date();
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
};

export function normalizeCustomerMaster(value) {
  const result = { ...emptyCustomerMaster };
  for (const key of Object.keys(result)) result[key] = String(value?.[key] ?? '').trim();
  return result;
}

export function normalizeCustomerDraft(draft) {
  return {
    ...draft, name: draft.name.trim(), email: draft.email.trim(), phone: draft.phone.trim(),
    country: draft.country.trim(), city: draft.city.trim(), contactPerson: draft.contactPerson.trim(),
    location: draft.location.trim() || [draft.country.trim(), draft.city.trim()].filter(Boolean).join(' / '),
    account: normalizeCustomerMaster(draft.account),
  };
}

export function validateCustomerDraft(draft) {
  if (!draft.name || draft.name.length > 100) return 'Enter a customer name of up to 100 characters.';
  if (draft.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email)) return 'Enter a valid customer email.';
  if (draft.paymentReliabilityScore !== '' && (!/^\d{1,3}$/.test(draft.paymentReliabilityScore) || Number(draft.paymentReliabilityScore) > 100)) return 'Payment reliability must be a whole number from 0 to 100.';
  const a = normalizeCustomerMaster(draft.account);
  if (Object.entries(lengths).some(([key, limit]) => a[key].length > limit)) return 'One or more account fields exceed their length limit.';
  if (a.stage && !customerStages.includes(a.stage)) return 'Select a valid relationship stage.';
  if (a.creditDays && (!/^\d{1,3}$/.test(a.creditDays) || Number(a.creditDays) > 365)) return 'Credit days must be a whole number from 0 to 365.';
  if (a.creditLimit && (!/^\d{1,10}(\.\d{1,2})?$/.test(a.creditLimit) || Number(a.creditLimit) > 1_000_000_000)) return 'Enter a credit limit from 0 to 1 billion INR, with up to two decimals.';
  if (a.followUp && !validDate(a.followUp)) return 'Enter a valid follow-up date.';
  return '';
}

function validDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value;
}

const folded = (value) => String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
const phoneKey = (value) => String(value ?? '').replace(/\D/g, '');

export function findCustomerMatches(draft, customers) {
  const name = folded(draft.name);
  const email = folded(draft.email);
  const phone = phoneKey(draft.phone);
  const taxId = folded(draft.account?.taxId).replace(/\W/g, '');
  return customers.flatMap((other) => {
    if (other.id === draft.id) return [];
    const reasons = [];
    if (name && name === folded(other.name)) reasons.push('name');
    if (email && email === folded(other.email)) reasons.push('email');
    if (phone.length >= 7 && phone === phoneKey(other.phone)) reasons.push('phone');
    if (taxId && taxId === folded(other.account?.taxId).replace(/\W/g, '') &&
      folded(draft.country) === folded(other.country)) reasons.push('tax reference');
    return reasons.length ? [{ customer: other, reasons }] : [];
  });
}

export function followUpState(account, asOf = todayLocal()) {
  const date = account?.followUp;
  if (!date || !validDate(date)) return 'None';
  if (date < asOf) return 'Overdue';
  return date === asOf ? 'Today' : 'Upcoming';
}

export function suggestedDueDate(orderDate, creditDays) {
  if (!validDate(orderDate) || !/^\d{1,3}$/.test(creditDays ?? '') || Number(creditDays) > 365) return '';
  const day = new Date(orderDate + 'T00:00:00Z');
  day.setUTCDate(day.getUTCDate() + Number(creditDays));
  return day.toISOString().slice(0, 10);
}

export function uniqueCustomerByName(customers, name) {
  const normalized = folded(name);
  if (!normalized) return undefined;
  const matches = customers.filter((item) => folded(item.name) === normalized);
  return matches.length === 1 ? matches[0] : undefined;
}

export const customerAccountColumns = {
  billing_name: 'billingName', billing_address: 'billingAddress', shipping_address: 'shippingAddress',
  state_region: 'region', postal_code: 'postalCode', tax_reference: 'taxId', credit_days: 'creditDays',
  credit_limit_inr: 'creditLimit', relationship_stage: 'stage', follow_up_date: 'followUp', follow_up_note: 'followUpNote',
};

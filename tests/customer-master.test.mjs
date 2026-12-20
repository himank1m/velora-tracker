import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyCustomerMaster, findCustomerMatches, followUpState, normalizeCustomerDraft, suggestedDueDate, uniqueCustomerByName, validateCustomerDraft } from '../src/services/customerMaster.mjs';

const customer = {
  id: 'CUS-old', name: 'Northline Sales', email: 'OPS@example.test', phone: '+91 90000-00123',
  country: 'India', city: 'Mumbai', location: '', contactPerson: '', paymentReliabilityScore: 75,
  account: { ...emptyCustomerMaster, taxId: 'AB-123', creditDays: '30' },
};

test('normalizes input and flags exact matches without matching the record being edited', () => {
  const draft = normalizeCustomerDraft({ ...customer, id: '', name: ' northline   Sales ', phone: '+919000000123', email: 'ops@example.test' });
  assert.equal(draft.location, 'India / Mumbai');
  assert.deepEqual(findCustomerMatches(draft, [customer])[0].reasons, ['name', 'email', 'phone', 'tax reference']);
  assert.deepEqual(findCustomerMatches({ ...draft, id: customer.id }, [customer]), []);
  assert.equal(uniqueCustomerByName([customer, { ...customer, id: 'second' }], customer.name), undefined);
});

test('validates terms, stage and follow-up without guessing tax registration', () => {
  assert.equal(validateCustomerDraft(customer), '');
  assert.match(validateCustomerDraft({ ...customer, account: { creditDays: '366' } }), /Credit days/);
  assert.match(validateCustomerDraft({ ...customer, account: { creditLimit: '1.001' } }), /credit limit/);
  assert.match(validateCustomerDraft({ ...customer, account: { followUp: '2026-02-30' } }), /follow-up/);
  assert.match(validateCustomerDraft({ ...customer, account: { stage: 'Unknown' } }), /stage/);
});

test('follow-up and credit dates use calendar days', () => {
  assert.equal(followUpState({ followUp: '2026-05-01' }, '2026-05-02'), 'Overdue');
  assert.equal(followUpState({ followUp: '2026-05-02' }, '2026-05-02'), 'Today');
  assert.equal(suggestedDueDate('2028-02-28', '1'), '2028-02-29');
  assert.equal(suggestedDueDate('2026-12-31', '30'), '2027-01-30');
  assert.equal(suggestedDueDate('2026-12-31', ''), '');
});

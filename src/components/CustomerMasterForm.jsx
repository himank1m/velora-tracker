import Button from './Button';
import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, ChevronRight, Save, X } from 'lucide-react';
import { customerStages, normalizeCustomerDraft, validateCustomerDraft, findCustomerMatches } from '../services/customerMaster.mjs';

export default function CustomerMasterForm({ customer, customers, types, ratings, departments, canUseAccount, onClose, onSave }) {
  const [draft, setDraft] = useState(customer);
  const [section, setSection] = useState('Identity');
  const [reviewed, setReviewed] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const dialogRef = useRef(null);
  const heading = useRef(null);
  const sections = canUseAccount ? ['Identity', 'Billing & delivery', 'Terms & follow-up'] : ['Identity', 'Billing & delivery'];
  const normalized = normalizeCustomerDraft(draft);
  const duplicates = findCustomerMatches(normalized, customers).slice(0, 5);
  const editing = Boolean(customer.id);
  const value = (key) => (key in draft.account ? draft.account[key] : draft[key]);
  const change = (key, next) => {
    setDraft((current) => key in current.account ? { ...current, account: { ...current.account, [key]: next } } : { ...current, [key]: next });
    setReviewed(false);
    setMessage('');
  };

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useEffect(() => { heading.current?.focus(); }, [section]);

  const field = (title, key, attrs = {}) => <label className="customer-master-field"><span>{title}</span>
    <input value={value(key)} onChange={(e) => change(key, e.target.value)} {...attrs} /></label>;
  const area = (title, key, maxLength) => <label className="customer-master-field"><span>{title}</span>
    <textarea value={value(key)} onChange={(e) => change(key, e.target.value)} rows={2} maxLength={maxLength} /></label>;
  const select = (title, key, options) => <label className="customer-master-field"><span>{title}</span>
    <select value={value(key)} onChange={(e) => change(key, e.target.value)}>
      {options.map((item) => <option value={item} key={item}>{item || 'Not set'}</option>)}
    </select></label>;

  async function submit(e) {
    e.preventDefault();
    if (pending) return;
    if (section !== sections.at(-1)) {
      setSection(sections[sections.indexOf(section) + 1]);
      return;
    }
    const error = validateCustomerDraft(normalized);
    if (error || (duplicates.length && !reviewed)) {
      if (error && (!normalized.name || normalized.name.length > 100 || (normalized.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized.email)))) setSection('Identity');
      setMessage(error || 'Review the possible matches before saving.');
      return;
    }
    setPending(true);
    try { await onSave(normalized); }
    catch (err) { setMessage(err.message || 'Could not save the customer.'); setPending(false); }
  }

  return <dialog className="customer-master" ref={dialogRef} aria-labelledby="customer-master-title" onCancel={(e) => { e.preventDefault(); if (!pending) onClose(); }}>
    <div className="customer-master-head"><div><p className="eyebrow">Customer master</p><h2 id="customer-master-title">{editing ? 'Edit customer' : 'Add customer'}</h2></div>
      <Button variant="icon" type="button" disabled={pending} onClick={onClose} aria-label="Close customer form" title="Close customer form"><X size={18} /></Button>
    </div>
    <nav aria-label="Customer form sections">{sections.map((label) => <button type="button" key={label} disabled={pending}
      aria-current={section === label ? 'step' : undefined} onClick={() => setSection(label)}>{label}</button>)}</nav>
    <form onSubmit={submit}>
      <fieldset disabled={pending}>
        <legend ref={heading} tabIndex={-1}>{section}</legend>
        {section === 'Identity' && <div className="customer-master-fields">
          {field('Customer name', 'name', { required: true, maxLength: 100 })}
          {select('Customer type', 'customerType', types)}
          {field('Primary contact', 'contactPerson', { maxLength: 100 })}
          {field('Phone', 'phone', { type: 'tel', maxLength: 30 })}
          {field('Email', 'email', { type: 'email', maxLength: 150 })}
          {select('Department', 'department', departments)}
          <label className="customer-master-field"><span>Account status</span><select value={draft.active ? 'active' : 'inactive'}
            onChange={(e) => change('active', e.target.value === 'active')}><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
        </div>}
        {section === 'Billing & delivery' && <div className="customer-master-fields">
          {field('Country', 'country', { maxLength: 80 })}
          {field('City', 'city', { maxLength: 80 })}
          {field('Location display (optional)', 'location', { maxLength: 120 })}
          {area('Address', 'address', 240)}
          {canUseAccount && <>
            {field('Billing name (optional)', 'billingName', { maxLength: 100 })}
            {field('Tax registration reference (optional)', 'taxId', { maxLength: 60 })}
            {field('State or region', 'region', { maxLength: 80 })}
            {field('Postal code', 'postalCode', { maxLength: 24 })}
            {area('Billing address (optional)', 'billingAddress', 240)}
            {area('Shipping address (optional)', 'shippingAddress', 240)}
          </>}
          {field('Preferred vehicles', 'preferredVehicleTypes')}
          {field('Preferred shipping', 'preferredShippingMethod')}
          {!canUseAccount && <>{select('Customer rating', 'customerRating', ratings)}
            {field('Payment reliability', 'paymentReliabilityScore', { type: 'number', min: 0, max: 100 })}
            {area('Notes', 'notes', 500)}</>}
        </div>}
        {section === 'Terms & follow-up' && <div className="customer-master-fields">
          {field('Credit days', 'creditDays', { type: 'number', min: 0, max: 365, step: 1 })}
          {field('Credit limit (INR)', 'creditLimit', { type: 'number', min: 0, max: 1_000_000_000, step: '.01' })}
          {select('Relationship stage', 'stage', ['', ...customerStages])}
          {field('Next follow-up', 'followUp', { type: 'date' })}
          {select('Customer rating', 'customerRating', ratings)}
          {field('Payment reliability', 'paymentReliabilityScore', { type: 'number', min: 0, max: 100 })}
          {area('Follow-up note', 'followUpNote', 300)}
          {area('Notes', 'notes', 500)}
        </div>}
        {!!duplicates.length && <div className="customer-duplicates">
          <strong><AlertTriangle size={16} /> Possible duplicate</strong>
          <ul>{duplicates.map(({ customer: item, reasons }) => <li key={item.id}>{item.name} ({item.id}) / {reasons.join(', ')}</li>)}</ul>
          <label><input type="checkbox" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} /> Save as a separate customer</label>
        </div>}
      </fieldset>
      {message && <p className="customer-master-error" role="alert">{message}</p>}
      <footer>
        {section === 'Identity' ? <Button variant="secondary" type="button" disabled={pending} onClick={onClose}>Cancel</Button> :
          <Button variant="secondary" type="button" disabled={pending} onClick={() => setSection(sections[sections.indexOf(section) - 1])}><ArrowLeft size={16} /> Back</Button>}
        <Button variant="primary" type="submit" disabled={pending} className="customer-master-primary">
          {section === sections.at(-1) ? <><Save size={16} />{pending ? 'Saving...' : 'Save customer'}</> : <>Continue <ChevronRight size={16} /></>}
        </Button>
      </footer>
    </form>
  </dialog>;
}

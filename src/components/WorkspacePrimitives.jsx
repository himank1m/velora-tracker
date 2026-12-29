import React, { useEffect, useRef } from 'react';
import { ChevronDown, Plus } from 'lucide-react';

export function VeloraMark() {
  return <svg width="28" height="28" viewBox="0 0 32 32" fill="currentColor" aria-hidden="true"><path d="M2 6h7l7 15 7-15h7L18 28h-4z"/><path d="m12 5 4 9 4-9z"/></svg>;
}

export function WorkspaceMark({ mode, name, logo, preview = false }) {
  const [failed, setFailed] = React.useState(null);
  const image = logo && logo !== failed && ['Custom logo', 'Branded workspace'].includes(mode);
  const initials = Array.from(name.trim()).slice(0, 2).join('').toUpperCase();
  if (mode === 'Text only') return preview ? <strong>{name}</strong> : null;
  if (image) {
    const mark = <img src={logo} alt={name + ' logo'} onError={() => setFailed(logo)} />;
    return preview ? mark : <span>{mark}</span>;
  }
  return <span>{mode === 'Company initials' || mode === 'Branded workspace'
    ? initials || <VeloraMark /> : <VeloraMark />}</span>;
}

export function RecordEntry({ label, editingId, children, prepared=false }) {
  const ref = useRef(null);
  useEffect(() => {
    if ((!editingId && !prepared) || !ref.current) return;
    ref.current.open = true;
    ref.current.scrollIntoView({ block: 'start' });
    ref.current.querySelector('input:not(:disabled):not([readonly]), select, textarea')?.focus({ preventScroll: true });
  }, [editingId,prepared]);
  return <details className="record-entry" ref={ref}>
    <summary><Plus size={16} /><span>{editingId ? 'Edit' : 'Add'} {label}</span><ChevronDown size={16} /></summary>
    {children}
  </details>;
}

export function OrderFlow({ stages }) {
  const total = stages.reduce((sum, item) => sum + item.value, 0);
  return <div className="order-flow">
    <div className="flow-caption"><span>Order pipeline</span><strong>{total} {total === 1 ? 'order' : 'orders'}</strong></div>
    {total ? <><div className="flow-track" aria-hidden="true">{stages.map((item, i) => <i key={item.name} style={{ flexGrow: item.value, background: 'var(--flow-' + (i % 5) + ')' }} />)}</div>
    <ul>{stages.map((item, i) => <li key={item.name}><i style={{background: 'var(--flow-' + (i % 5) + ')'}} />{item.name} <b>{item.value}</b></li>)}</ul></> : <small>No orders recorded yet</small>}
  </div>;
}

export function StatusPill({ value }) {
  return <span className={`status-pill status-${String(value || 'default').toLowerCase().replace(/\s+/g, '-')}`}>{value || 'Unknown'}</span>;
}

export function MetricCard({ icon: Icon, label, value, detail, tone = '' }) {
  return (
    <article className={`metric-card ${tone}`}>
      <span><Icon size={18} /></span>
      <div>
        <p>{label}</p>
        <div className="metric-card-value">
          <strong>{value}</strong>
          {detail && <small>{detail}</small>}
        </div>
      </div>
    </article>
  );
}

export function Field({ label, children }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function PageHeader({ eyebrow, title, description, children }) {
  return (
    <div className="section-heading page-header">
      <div className="page-header-copy">
        <p className="eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        {description && <p className="page-description">{description}</p>}
      </div>
      {children && <div className="page-header-actions">{children}</div>}
    </div>
  );
}

export function DateRange({ from, through, setFrom, setThrough, startLabel, endLabel }) {
  return <div className="filter-dates">
    <label>{startLabel.startsWith('Shipment') ? 'ETA from' : 'From'}
      <input type="date" aria-label={startLabel} value={from} onChange={event => setFrom(event.target.value)} />
    </label>
    <label>{endLabel.startsWith('Shipment') ? 'ETA through' : 'Through'}
      <input type="date" aria-label={endLabel} value={through} onChange={event => setThrough(event.target.value)} />
    </label>
  </div>;
}

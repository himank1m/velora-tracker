import Button from './Button';
import React, { useState } from 'react';
import { ArrowUpRight, FileText, Plus, Ruler, Trash2 } from 'lucide-react';
import { usePdfExport } from './PdfExportContext';
import { cargoTypes, customsMarkets } from '../services/customsWorkbench.mjs';
import { marketForCountry } from '../services/taxWorkbench.mjs';
import { freightBases, freightCurrencies, freightFees, freightModes, newFreightPlan, newFreightQuote, packageVolume, rankFreight } from '../services/freightPlanner.mjs';
import './tax-workbench.css';
import './freight-planner.css';

function Field({ label, value, onChange, choices, type = 'text', decimal, maxLength = 100 }) {
  return <label className="tax-field"><span>{label}</span>{choices
    ? <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>{choices.map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select>
    : <input type={type} inputMode={decimal ? 'decimal' : undefined} maxLength={maxLength} value={value} onChange={(e) => onChange(e.target.value)} />}</label>;
}
const options = (values) => values.map((value) => [value, value]);
const modeOptions = Object.entries(freightModes).map(([key, value]) => [key, value.label]);
const makeQuote = (currency, mode) => ({ ...newFreightQuote(currency, mode), id: crypto.randomUUID() });

export default function FreightPlanner({ country,draft }) {
  const currency = customsMarkets[marketForCountry(country)].currency;
  const [plan, setPlan] = useState(() => ({...newFreightPlan(currency),...draft}));
  const [quotes, setQuotes] = useState(() => [makeQuote(currency)]);
  const [selected, setSelected] = useState(null);
  const [dimensions, setDimensions] = useState({ count: '1', length: '', width: '', height: '' });
  const [scope, setScope] = useState('');
  const openPdf = usePdfExport();
  const quote = quotes.find((row) => row.id === selected) || quotes[0];
  const result = rankFreight(plan, quotes);
  const row = result.rows.find((entry) => entry.quote.id === quote.id);
  const volume = packageVolume(dimensions.count, dimensions.length, dimensions.width, dimensions.height);
  const money = (amount, code = plan.currency) => amount === null ? 'Not available' : new Intl.NumberFormat(undefined, {
    style: 'currency', currency: code, currencyDisplay: 'code',
  }).format(amount / 100);
  const editPlan = (key, value) => {
    setPlan((current) => ({ ...current, [key]: value }));
    if (['origin', 'destination', 'cargo', 'quantity', 'weight', 'volume', 'specialHandling'].includes(key)) {
      setQuotes((current) => current.map((item) => ({ ...item, confirmed: false })));
    } else if (key === 'currency') setQuotes((current) => current.map((item) => ({ ...item, fx: '' })));
  };
  const editQuote = (patch) => setQuotes((current) => current.map((item) => item.id === quote.id ? { ...item, confirmed: false, ...patch } : item));
  const planField = (label, key, props = {}) => <Field label={label} value={plan[key]} onChange={(value) => editPlan(key, value)} {...props} />;
  const quoteField = (label, key, props = {}) => <Field label={label} value={quote[key]} onChange={(value) => editQuote({ [key]: value })} {...props} />;
  const costGap = result.best && result.cheapest ? result.best.amount - result.cheapest.amount : 0;
  const dayGap = result.best && result.cheapest ? result.cheapest.days - result.best.days : 0;
  const budgetNote = (entry) => entry ? entry.quote.carrier + ' / ' + freightModes[entry.quote.mode].label : 'No eligible quote';

  function exportPlan() {
    if (!result.cheapest) return;
    openPdf({
      title: 'Freight decision brief', reference: plan.origin + ' to ' + plan.destination + ' / ' + plan.date,
      filename: 'velora-freight-' + plan.date, orientation: 'landscape', footer: 'Planning estimate',
      intro: ['All compared amounts in ' + plan.currency + '. Not a booking or carrier quotation. Customs, duties and unquoted fees are excluded.'],
      sections: [
        { title: 'Shipment requirements', columns: ['Field', 'Input'], rows: [
          ['Cargo', plan.cargo], ['Gross kg / cubic metres', (plan.weight || 'Not entered') + ' / ' + (plan.volume || 'Not entered')],
          ['Budget / maximum days', (plan.budget ? plan.currency + ' ' + plan.budget : 'No ceiling') + ' / ' + (plan.maxDays || 'No limit')],
          ['Value of one transit day', plan.currency + ' ' + (plan.dayValue || '0')],
          ['Special handling', plan.specialHandling], ['Common scope', scope || 'Not specified'],
        ] },
        { title: 'Recommendations', columns: ['Pick', 'Carrier / mode', 'Freight', 'Days', 'Cost incl. time'], numeric: [2, 3, 4],
          rows: [['Cheapest eligible', result.cheapest], ['Best fit', result.best]].map(([label, entry]) => [label, budgetNote(entry), money(entry.amount), entry.days, money(entry.score)]) },
        { title: 'Quotes reviewed', columns: ['Carrier / reference', 'Mode', 'Freight', 'Days', 'Review'], numeric: [2, 3],
          rows: result.rows.map((entry) => [[entry.quote.carrier, entry.quote.scope].filter(Boolean).join(' / '), freightModes[entry.quote.mode].label,
            money(entry.amount), entry.days ?? '-', entry.issues.join(' ') || 'Eligible']) },
      ],
      notes: ['Fit ranks eligible quotes by freight total plus transit days multiplied by the entered value of one day. Carrier acceptance and quote scope are confirmed by the operator.'],
    });
  }

  return <section className="tax-workbench freight-planner">
    <header className="tax-header"><div><p className="eyebrow">Supply chain / Transport planning</p><h2>Freight Planner</h2></div>
      <Button variant="secondary" type="button" disabled={!result.cheapest} onClick={exportPlan}><FileText size={16} /> PDF comparison</Button></header>
    <div className="tax-grid">
      <section className="tax-inputs" aria-label="Shipment requirements">
        <h3>Shipment requirements</h3>
        <div className="tax-fields">
          {planField('Pickup location', 'origin')}{planField('Delivery location', 'destination')}
          {planField('Evaluation date', 'date', { type: 'date' })}
          {planField('Cargo category', 'cargo', { choices: options(cargoTypes) })}
          {plan.cargo === 'Vehicle' && planField('Number of vehicles', 'quantity', { decimal: true, maxLength: 6 })}
          {planField('Gross weight (kg)', 'weight', { decimal: true, maxLength: 14 })}
          {planField('Packed volume (m³)', 'volume', { decimal: true, maxLength: 14 })}
          {planField('Special handling', 'specialHandling', { choices: [['no', 'None declared'], ['yes', 'Required / restricted cargo']] })}
          {planField('Comparison currency', 'currency', { choices: options(freightCurrencies) })}
          {planField('Maximum transit days (optional)', 'maxDays', { decimal: true, maxLength: 3 })}
          {planField('Freight budget (optional)', 'budget', { decimal: true, maxLength: 13 })}
          {planField('Value of one transit day (optional)', 'dayValue', { decimal: true, maxLength: 13 })}
        </div>
        <label className="tax-field"><span>Common quote scope</span><input value={scope} maxLength={160} onChange={(e) => {
          setScope(e.target.value); setQuotes((items) => items.map((item) => ({ ...item, confirmed: false })));
        }} placeholder="e.g. Door-to-port, same delivery point" /></label>
        <details className="tax-breakdown"><summary><Ruler size={15} /> Package volume</summary>
          <div className="tax-fields">{Object.entries({ count: 'Identical packages', length: 'Length (cm)', width: 'Width (cm)', height: 'Height (cm)' }).map(([key, label]) =>
            <Field key={key} label={label} decimal maxLength={6} value={dimensions[key]} onChange={(value) => setDimensions((current) => ({ ...current, [key]: value }))} />)}</div>
          <Button variant="secondary" type="button" disabled={!volume} onClick={() => editPlan('volume', volume)}>Use volume{volume ? ': ' + volume + ' m³' : ''}</Button>
        </details>
      </section>
      <section className="tax-results" aria-label="Recommendations">
        <h3>Freight recommendations</h3>
        <div className="freight-picks">
          {[['Cheapest eligible', result.cheapest], ['Best fit', result.best]].map(([label, entry]) => <dl key={label}>
            <dt>{label}</dt><dd><strong>{budgetNote(entry)}</strong></dd>
            {entry && <dd>{money(entry.amount)} / {entry.days} days</dd>}
          </dl>)}
        </div>
        {!result.cheapest && <p className="tax-reference">No quote meets every requirement yet. Check the limits and review reasons below.</p>}
        {result.planErrors.length > 0 && <ul className="freight-reasons">{result.planErrors.map((error) => <li key={error}>{error}</li>)}</ul>}
        {result.best && <p className="tax-reference">{dayGap > 0
          ? 'Best fit is ' + dayGap + ' day(s) faster for ' + money(costGap) + ' more in freight. Its freight-plus-time score is ' + money(result.best.score) + '.'
          : 'Best fit is ranked by freight cost plus the entered value of transit time. Without a time value, cost decides and faster transit breaks ties.'}</p>}
        <p className="tax-reference">Compare only equivalent quote scope and transit coverage. Rates, capacity, vehicle fit, hazardous cargo and route acceptance must be confirmed with the carrier.</p>
      </section>
    </div>
    <section className="tax-inputs" aria-label="Carrier quotes">
      <div className="tax-heading"><h3>Carrier quotes</h3>
        <Button variant="secondary" type="button" disabled={quotes.length >= 12} onClick={() => {
          const next = makeQuote(plan.currency, plan.cargo === 'Vehicle' ? 'roro' : plan.cargo === 'Fuel' ? 'tanker' : 'lcl');
          setQuotes((items) => [...items, next]); setSelected(next.id);
        }}><Plus size={16} /> Add quote</Button></div>
      <div className="tax-actions" role="group" aria-label="Quotes">{quotes.map((item, i) => <Button variant="secondary" key={item.id} type="button" aria-pressed={item.id === quote.id}
        onClick={() => setSelected(item.id)}>{i + 1}. {item.carrier || freightModes[item.mode].label}</Button>)}</div>
      <div className="tax-heading"><p className="eyebrow">Selected quote / {quote.currency}</p>
        <Button variant="icon" type="button" disabled={quotes.length === 1} aria-label="Remove selected quote" title="Remove selected quote"
          onClick={() => { setQuotes((items) => items.filter((item) => item.id !== quote.id)); setSelected(null); }}><Trash2 size={16} /></Button></div>
      <div className="tax-fields freight-fields">
        {quoteField('Carrier or forwarder', 'carrier', { maxLength: 80 })}
        {quoteField('Quote reference / scope', 'scope', { maxLength: 160 })}
        <Field label="Freight mode" value={quote.mode} choices={modeOptions} onChange={(value) => editQuote({ mode: value, basis: freightModes[value].basis, rate: '', minBase: '' })} />
        <Field label="Pricing basis" value={quote.basis} choices={[...new Set(['fixed', freightModes[quote.mode].basis])].map((key) => [key, freightBases[key]])}
          onChange={(value) => editQuote({ basis: value, rate: '', minBase: '' })} />
        <Field label="Quote currency" value={quote.currency} choices={options(freightCurrencies)} onChange={(value) => editQuote({
          ...newFreightQuote(value, quote.mode), carrier: quote.carrier, scope: quote.scope, basis: quote.basis, days: quote.days, validUntil: quote.validUntil,
        })} />
        {quote.currency !== plan.currency && quoteField('FX: 1 ' + quote.currency + ' in ' + plan.currency, 'fx', { decimal: true, maxLength: 16 })}
        {quoteField('Base freight rate', 'rate', { decimal: true, maxLength: 13 })}
        {quote.basis !== 'fixed' && quoteField('Minimum base freight', 'minBase', { decimal: true, maxLength: 13 })}
        {quote.basis === 'equipment' && quoteField('Confirmed equipment units', 'units', { decimal: true, maxLength: 6 })}
        {quote.basis === 'wm' && quoteField('Carrier kg per cubic metre', 'kgPerCbm', { decimal: true, maxLength: 6 })}
        {quote.basis === 'kg' && quoteField('Carrier air divisor (cm³/kg)', 'divisor', { decimal: true, maxLength: 6 })}
        {quoteField('Transit days', 'days', { decimal: true, maxLength: 3 })}
        {quoteField('Quote expiry', 'validUntil', { type: 'date' })}
        {Object.entries(freightFees).map(([key, label]) => <Field key={key} label={label + ' (' + quote.currency + ')'}
          value={quote.fees[key]} onChange={(value) => editQuote({ fees: { ...quote.fees, [key]: value } })} decimal maxLength={13} />)}
      </div>
      <label className="tax-check"><input type="checkbox" checked={quote.confirmed} onChange={(e) => editQuote({ confirmed: e.target.checked })} />
        <span>I confirmed cargo fit, route, capacity, handling and equivalent rate scope with this carrier. Blank fees are already included or do not apply.</span></label>
      {row.amount !== null && <p className="tax-reference">{row.billable} {row.unit} / base {money(row.base, quote.currency)} / total {money(row.sourceTotal, quote.currency)}{quote.currency !== plan.currency ? ' / converted ' + money(row.amount) : ''}</p>}
    </section>
    <section className="tax-comparison" aria-label="Freight comparison">
      <h3>Quote comparison</h3>
      <div className="tax-compare-scroll" tabIndex={0} role="region" aria-label="Freight comparison table"><table>
        <thead><tr>{['Service', 'Freight total', 'Transit', 'Cost incl. time', 'Review'].map((name) => <th scope="col" key={name}>{name}</th>)}</tr></thead>
        <tbody>{result.rows.map((entry, i) => <tr key={entry.quote.id}>
          <th scope="row">{entry.quote.carrier || 'Quote ' + (i + 1)}<small>{freightModes[entry.quote.mode].label}</small></th>
          <td className="numeric">{money(entry.amount)}</td><td>{entry.days === null ? '-' : entry.days + ' days'}</td><td className="numeric">{money(entry.score)}</td>
          <td>{entry.issues.length ? entry.issues.join(' ') : entry.eligible ? 'Eligible' : 'Complete shipment requirements'}</td>
        </tr>)}</tbody>
      </table></div>
    </section>
    <footer className="tax-foot"><span>Planning estimate only. No live rates, booking, or customs charges.</span>
      <a href="https://www.dhl.com/za-en/home/global-forwarding/freight-forwarding-education-center/calculating-chargeable-weights.html" target="_blank" rel="noreferrer">Chargeable weight reference <ArrowUpRight size={14} /></a></footer>
  </section>;
}

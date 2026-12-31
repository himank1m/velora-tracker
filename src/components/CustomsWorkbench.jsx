import Button from './Button';
import React, { useState } from 'react';
import { ArrowUpRight, FileText, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { calculateConsignment, cargoTypes, chargeMethods, customsChecklist, customsMarkets, newCargo, newCharge, sharedCosts, todayCustoms } from '../services/customsWorkbench.mjs';
import { marketForCountry } from '../services/taxWorkbench.mjs';
import { usePdfExport } from './PdfExportContext';
import './tax-workbench.css';
import './customs-workbench.css';

function Field({ label, value, onChange, choices, type = 'text', ...props }) {
  return <label className="tax-field"><span>{label}</span>{choices ?
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>{choices.map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select> :
    <input type={type} value={value} onChange={(e) => onChange(e.target.value)} {...props} />}</label>;
}

const blankSharedCosts = () => Object.fromEntries(Object.keys(sharedCosts).map((key) => [key, '']));
const keyed = (data) => ({ ...data, id: crypto.randomUUID() });
const createLine = () => keyed({ ...newCargo(), charges: [keyed(newCharge())] });

import {useTax,Act} from './TaxLines';
export default function CustomsWorkbench({ country, onOpenVehicles,draft }) {
  const {call,guest,company}=useTax();
  const [sku,lookup]=useState(''),[message,inform]=useState('');
  const makeDraft = () => ({ market: marketForCountry(country), date: todayCustoms(), costs: blankSharedCosts(), items: [createLine()] });
  const [scenario, setScenario] = useState(()=>{const initial=makeDraft(); return {...initial,items:[{...initial.items[0],...draft}]}});
  const [selected, setSelected] = useState(null);
  const [review, setReview] = useState(false);
  const openPdf = usePdfExport();
  const market = customsMarkets[scenario.market];
  const result = calculateConsignment(scenario);
  const valid = !result.errors.length;
  const checklist = customsChecklist(scenario.items);
  const item = scenario.items.find((row) => row.id === selected) || scenario.items[0];
  const index = scenario.items.indexOf(item);
  const format = new Intl.NumberFormat(undefined, { style: 'currency', currency: market.currency, currencyDisplay: 'code' });
  const cash = (value) => format.format(value / 100);
  const setItem = (patch, confirmed = false) => setScenario((current) => ({
    ...current, items: current.items.map((entry) => entry.id === item.id ? { ...entry, ...patch, confirmed } : entry),
  }));
  const setCharge = (id, patch) => setItem({ charges: item.charges.map((charge) => charge.id === id ? { ...charge, ...patch } : charge) });
  const field = (label, key, props) => <Field label={label} value={item[key]} onChange={(value) => setItem({ [key]: value })} {...props} />;
  const totals = valid ? [
    ['Invoice value', result.invoices], ['Declared customs value (not added again)', result.customsValue],
    ['Assessed duties, taxes and levies', result.assessments], ['Shared costs', result.shared], ['Total landed cash cost', result.landedCost],
  ] : [];

  function addLine() {
    const line = createLine();
    setScenario((s) => ({ ...s, items: [...s.items, line] }));
    setSelected(line.id);
  }

  function exportBrief() {
    if (!valid) return;
    openPdf({
      title: 'Customs landed-cost brief', reference: market.name + ' / ' + scenario.date, filename: 'velora-customs-' + scenario.date,
      orientation: 'landscape', footer: 'Planning estimate',
      intro: ['Planning estimate only. Not a declaration or confirmation of import eligibility. All amounts are in ' + market.currency + '.'],
      sections: [
        { title: 'Consignment summary', columns: ['Measure', 'Amount'], numeric: [1], rows: [...totals.map(([name, value]) => [name, cash(value)]),
          ...result.costs.filter((cost) => cost.amount).map(({ label, amount }) => [label, cash(amount)])] },
        { title: 'Cargo', columns: ['Description', 'Tariff code / origin', 'Quantity', 'Line cost before shared costs', 'Per unit before shared costs'],
          numeric: [2, 3, 4], rows: scenario.items.map((entry, i) => [entry.description, entry.code + ' / ' + entry.origin,
            entry.quantity + ' ' + entry.unit, cash(result.items[i].lineTotal), cash(result.items[i].perUnit)]) },
        { title: 'Charge calculation record', columns: ['Cargo line / reference', 'Charge', 'Basis', 'Input', 'Estimate'], numeric: [3, 4],
          rows: scenario.items.flatMap((entry, i) => entry.charges.map((charge, j) => [
            (i + 1) + '. ' + entry.description + ' / ' + entry.reference, charge.label,
            chargeMethods[charge.method] + (charge.method === 'base' ? ': ' + cash(Number(charge.base) * 100) : charge.method === 'unit' ? ' (' + entry.unit + ')' : ''),
            charge.amount, cash(result.items[i].charges[j].amount),
          ])) },
        { title: 'Broker review checklist', columns: ['Review item'], rows: checklist.map((step) => [step]) },
        { title: 'Official tariff reference', text: market.authority + ' | ' + market.url },
      ],
      notes: ['Cash cost includes all modeled assessments and does not subtract future credits. Shared costs are not allocated to cargo lines.'],
    });
  }

  return <section className="tax-workbench customs-workbench">
    <header className="tax-header">
      <div><p className="eyebrow">Supply chain / Import planning</p><h2>Customs Workbench</h2></div>
      <div className="tax-actions">
        <Button variant="secondary" type="button" onClick={onOpenVehicles}><ArrowUpRight size={16} /> Vehicle Import Desk</Button>
        <Button variant="icon" type="button" aria-label="Reset customs draft" title="Reset customs draft" onClick={() => { setScenario(makeDraft()); setSelected(null); setReview(false); }}><RotateCcw size={16} /></Button>
        <Button variant="secondary" type="button" disabled={!valid} onClick={exportBrief}><FileText size={16} /> PDF brief</Button>
      </div>
    </header>
    <div className="tax-grid">
      <section className="tax-inputs" aria-label="Consignment">
        <h3>Consignment</h3>
        <div className="tax-fields">
          <Field label="Destination" value={scenario.market} choices={Object.entries(customsMarkets).map(([key, entry]) => [key, entry.name])}
            onChange={(value) => setScenario((s) => s.market === value ? s : { ...s, market: value,
              costs: blankSharedCosts(),
              items: s.items.map((entry) => ({ ...entry, code: '', invoice: '', customsValue: '', reference: '', confirmed: false,
                charges: entry.charges.map((charge) => ({ ...charge, amount: '', base: '' })) })) })} />
          <Field label="Import date" type="date" value={scenario.date} onChange={(value) => setScenario((s) => ({
            ...s, date: value, items: s.items.map((entry) => ({ ...entry, confirmed: false })),
          }))} />
          {Object.entries(sharedCosts).map(([key, label]) => <Field key={key} label={label + ' (' + market.currency + ')'}
            value={scenario.costs[key]} onChange={(value) => setScenario((s) => ({ ...s, costs: { ...s.costs, [key]: value } }))} inputMode="decimal" maxLength={13} />)}
        </div>
        <p className="tax-reference">Use {market.currency} throughout. Enter only shared costs not already included in line invoices. Customs value is a calculation base, not an extra cost.</p>
      </section>
      <section className="tax-results" aria-label="Landed-cost summary">
        <h3>Landed-cost summary</h3>
        {valid ? <><dl className="tax-total"><dt>Total landed cash cost</dt><dd>{cash(result.landedCost)}</dd></dl>
          <dl className="tax-ledger">{totals.slice(0, -1).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{cash(value)}</dd></div>)}</dl></>
          : <><p className="tax-empty">Complete and confirm the charge inputs on every cargo line for an estimate.</p>
            <Button variant="secondary" type="button" aria-expanded={review} onClick={() => setReview((value) => !value)}>{review ? 'Hide' : 'Review'} missing inputs ({result.errors.length})</Button>
            {review && <ul className="customs-errors">{result.errors.map((error, i) => <li key={i}>{error}</li>)}</ul>}</>}
      </section>
    </div>
    <section className="tax-inputs" aria-label="Cargo and charges">
      <div className="tax-heading"><h3>Cargo and charges</h3>
        <Button variant="secondary" type="button" disabled={scenario.items.length >= 20} onClick={addLine}><Plus size={17} /> Add cargo</Button></div>
      <div className="tax-actions" role="group" aria-label="Cargo lines">{scenario.items.map((entry, i) => <button type="button" key={entry.id}
        aria-pressed={entry.id === item.id} onClick={() => setSelected(entry.id)}>{i + 1}. {entry.category}</button>)}</div>
      <div className="tax-heading"><h3>Line {index + 1}</h3>
        <Button variant="icon" type="button" aria-label="Remove selected cargo line" title="Remove selected cargo line" disabled={scenario.items.length <= 1}
          onClick={() => setScenario((s) => ({ ...s, items: s.items.filter((entry) => entry.id !== item.id) }))}><Trash2 size={16} /></Button></div>
      {!guest&&company&&scenario.market!=='RU'&&<div className="toolbar">
        <Field label="Taxonomy SKU" value={sku} onChange={v=>lookup(v.toUpperCase())}/>
        <Act disabled={!sku} onClick={async()=>{
          try{
            const entry=await call({op:'profile',branch:'MAIN',market:scenario.market,date:scenario.date,sku});
            if(!entry||!['HSN','NCM','HTSUS','HS','UAE tariff','UK commodity'].includes(entry.body.framework))throw Error('No approved MAIN goods code for this date and market.');
            setItem({code:entry.body.code,reference:entry.ref+' / '+entry.body.framework});
            inform('Review the tariff code and duty basis before confirming.');
          }catch(e){inform(e.message)}
        }}>Use approved code</Act><small>{message}</small>
      </div>}
      <div className="tax-fields customs-fields">
        <Field label="Commodity group" value={item.category} choices={cargoTypes.map((name) => [name, name])}
          onChange={(value) => setItem({ category: value, unit: value === 'Fuel' ? 'L' : 'units' })} />
        {field('Description', 'description', { maxLength: 100 })}
        {field('Verified tariff code', 'code', { maxLength: 18 })}
        {field('Country of origin', 'origin', { maxLength: 80 })}
        {field('Dutiable quantity', 'quantity', { inputMode: 'decimal', maxLength: 13 })}
        {field('Quantity unit', 'unit', { maxLength: 16 })}
        {field('Invoice line total (' + market.currency + ')', 'invoice', { inputMode: 'decimal', maxLength: 13 })}
        {field('Verified customs value (' + market.currency + ')', 'customsValue', { inputMode: 'decimal', maxLength: 13 })}
        {field('Tariff or broker reference', 'reference', { maxLength: 160 })}
      </div>
      <div className="tax-heading"><h3>Assessed charges</h3>
        <Button variant="secondary" type="button" disabled={item.charges.length >= 8} onClick={() => setItem({ charges: [...item.charges, keyed(newCharge(''))] })}><Plus size={16} /> Add charge</Button></div>
      {item.charges.map((charge, i) => <div className="customs-charge" role="group" aria-label={'Charge ' + (i + 1)} key={charge.id}>
        <div className="tax-fields customs-fields">
          <Field label="Charge name" value={charge.label} onChange={(value) => setCharge(charge.id, { label: value })} maxLength={60} />
          <Field label="Calculation basis" value={charge.method} onChange={(value) => setCharge(charge.id, { method: value, amount: '', base: '' })} choices={Object.entries(chargeMethods)} />
          <Field label={charge.method === 'fixed' ? 'Fixed amount' : charge.method === 'unit' ? 'Amount per unit' : 'Rate (%)'}
            value={charge.amount} onChange={(value) => setCharge(charge.id, { amount: value })} inputMode="decimal" maxLength={15} />
          {charge.method === 'base' && <Field label="Verified tax base" value={charge.base} onChange={(value) => setCharge(charge.id, { base: value })} inputMode="decimal" maxLength={13} />}
        </div>
        <Button variant="icon" type="button" title="Remove charge" aria-label="Remove charge" disabled={item.charges.length <= 1}
          onClick={() => setItem({ charges: item.charges.filter((entry) => entry.id !== charge.id) })}><Trash2 size={16} /></Button>
      </div>)}
      <label className="tax-check"><input type="checkbox" checked={item.confirmed} onChange={(e) => setItem({}, e.target.checked)} />
        <span>I verified this line's classification, tax bases, rates and applicable charges.</span></label>
      <p className="tax-reference"><a href={market.url} target="_blank" rel="noreferrer">{market.authority} <ArrowUpRight size={13} /></a></p>
    </section>
    {valid && <section className="tax-comparison" aria-label="Cargo cost breakdown"><h3>Cargo cost breakdown</h3>
      <div className="tax-compare-scroll" tabIndex={0} role="region" aria-label="Landed cost by cargo line"><table>
        <thead><tr>{['Cargo', 'Invoice', 'Assessed charges', 'Line total', 'Per unit'].map((label) => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{result.items.map((line, i) => <tr key={scenario.items[i].id}><th scope="row">{scenario.items[i].description}</th>
          <td>{cash(line.invoice)}</td><td>{cash(line.chargeTotal)}</td><td>{cash(line.lineTotal)}</td><td>{cash(line.perUnit)} / {scenario.items[i].unit}</td></tr>)}</tbody>
      </table></div><p className="tax-reference">Shared costs are included in the consignment total, not in line or per-unit amounts.</p>
    </section>}
    <section className="tax-comparison" aria-label="Broker review checklist"><h3>Broker review checklist</h3>
      <ul className="customs-checklist">{checklist.map((entry) => <li key={entry}>{entry}</li>)}</ul>
    </section>
    <footer className="tax-foot">Planning only. No tariff classification, permit approval, automated filing, or accounting posting.</footer>
  </section>;
}

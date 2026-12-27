import Button from './Button';
import React, { useState } from 'react';
import { ArrowDownToLine, ArrowLeftRight, ArrowUpRight, FileText, Pin, RotateCcw, Save, Trash2, X } from 'lucide-react';
import { brazilLines, calculateScenario, marketForCountry, markets, newScenario, standardRate, stressTest } from '../services/taxWorkbench.mjs';
import { useHaloPreference } from './HaloWorkspace';
import { usePdfExport } from './PdfExportContext';
import './tax-workbench.css';

const money = (value, market) => new Intl.NumberFormat(undefined, {
  style: 'currency', currency: markets[market].currency, currencyDisplay: 'code',
}).format(value / 100);
const metrics = [
  ['customerTotal', 'Customer pays'], ['outputTax', 'Tax collected'],
  ['cashOutlay', 'Upfront cost incl. purchase tax'], ['netTax', 'Tax less eligible credit'],
  ['netSale', 'Sale before tax'], ['contribution', 'Contribution after costs'],
];

function amountLabel(result, key, market) {
  return money(result[key], market);
}

function Input({ label, value, onChange, error, type = 'number', ...props }) {
  return <label className="tax-field">
    <span>{label}</span>
    <input type={type} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={Boolean(error)}
      {...(type === 'number' ? { min: 0, step: '.01', inputMode: 'decimal' } : {})} {...props} />
    {error && value !== '' && <small className="tax-error">{error}</small>}
  </label>;
}

export default function TaxWorkbench({ country, owner }) {
  const [scenario, setScenario] = useState(() => newScenario(marketForCountry(country)));
  const [baseline, setBaseline] = useState(null);
  const [status, setStatus] = useState('');
  const [label, setLabel] = useState('');
  const [savedCases, saveCases] = useHaloPreference(owner, 'tax-scenario-shelf-v1', []);
  const cases = Array.isArray(savedCases) ? savedCases : [];
  const [swing, setSwing] = useState(5);
  const openPdf = usePdfExport();
  const market = markets[scenario.market];
  const result = calculateScenario(scenario);
  const valid = Object.keys(result.errors).length === 0;
  const base = baseline && calculateScenario(baseline);
  const stress = valid ? stressTest(scenario, swing) : [];
  const ratesReference = standardRate(scenario);
  const edit = (key, value) => setScenario((current) => ({ ...current, [key]: value }));
  const changeMarket = (value) => setScenario((state) => ({
    ...newScenario(value), date: state.date, margin: state.margin,
  }));
  const field = (key, label, props) => <Input label={label} value={scenario[key]} error={result.errors[key]}
    onChange={(value) => edit(key, value)} {...props} />;

  function saveCase() {
    if (!valid || !label.trim() || cases.length >= 12) return;
    saveCases([...cases, { id: crypto.randomUUID(), name: label.trim(), scenario }]);
    setLabel('');
    setStatus('Scenario saved in this browser');
  }

  function exportBrief() {
    if (!valid) return;
    const sections = [
      { title: 'Transaction assumptions', columns: ['Field', 'Value', 'Field', 'Value'], rows: [
        ['Tax market', market.name, 'Transaction date', scenario.date],
        ['Currency', market.currency, 'Price basis', scenario.pricing === 'inclusive' ? 'Tax included' : 'Tax added'],
        ['Quoted price', money(Number(scenario.price) * 100, scenario.market), 'Direct cost', money(Number(scenario.cost) * 100, scenario.market)],
        ['Purchase tax paid', money(Number(scenario.purchaseTax) * 100, scenario.market), 'Target margin', scenario.margin + '%'],
      ] },
      { title: 'Deal economics', columns: ['Measure', 'Estimate'], rows: [
        ...metrics.map(([key, name]) => [name, amountLabel(result, key, scenario.market)]),
        ['Contribution margin', result.margin === null ? 'Not applicable' : result.margin.toFixed(2) + '%'],
        ['Minimum quote before tax', amountLabel(result, 'targetNet', scenario.market)],
        ...(result.targetTotal === null ? [] : [['Minimum customer total', amountLabel(result, 'targetTotal', scenario.market)]]),
      ], numeric: [1] },
      { title: 'Tax calculation', columns: ['Tax', 'Rate', 'Amount'], numeric: [1, 2], rows: [
        ...result.lines.map((line) => [line.label, line.rate === undefined ? 'Confirmed amount' : line.rate / 100 + '%', money(line.tax, scenario.market)]),
        ['Eligible credit entered', '-', money(result.credit, scenario.market)],
      ] },
    ];
    if (base) sections.push({ title: 'Baseline comparison', columns: ['Measure', baseline.market + ' baseline', scenario.market + ' draft'], numeric: [1, 2], rows:
      metrics.map(([key, name]) => [name, amountLabel(base, key, baseline.market), amountLabel(result, key, scenario.market)]) });
    if (stress.length) sections.push({
      title: 'Stress test | Contribution margin',
      columns: ['Sale price change', ...stress[0].cases.map(({ costShift }) => 'Cost ' + signed(costShift) + '%')],
      numeric: [1, 2, 3],
      rows: stress.map(({ shift, cases: points }) => [signed(shift) + '%', ...points.map(({ result: point }) =>
        point.margin == null ? 'Not available' : point.margin.toFixed(1) + '%')]),
    });
    sections.push({ title: 'Official reference', text: market.authority + ' | ' + market.url });
    openPdf({
      title: 'Tax decision brief', reference: market.name + ' / ' + scenario.date, filename: 'velora-tax-' + scenario.market.toLowerCase() + '-' + scenario.date,
      footer: 'Planning estimate', sections,
      intro: ['Planning estimate only. Not an invoice, tax return, or determination of tax eligibility.'],
      notes: [market.note, ...(stress.length ? ['Stress cases hold purchase tax, eligible credit and rates constant while changing the quoted price and direct cost.'] : []),
        ...(base && markets[baseline.market].currency !== market.currency ? ['Baseline currencies are shown as entered without conversion.'] : [])],
    });
  }

  function exportEstimate() {
    if (!valid) return;
    const packet = {
      type: 'velora-tax-planning-estimate', version: 1, createdAt: new Date().toISOString(),
      notice: 'For planning only. Not a tax return, invoice, or determination of tax eligibility.',
      currency: market.currency, officialReference: market.url, assumptions: scenario,
      rateBasis: 'basis points', amountBasis: 'minor currency units',
      calculation: result,
      comparison: baseline ? { currency: markets[baseline.market].currency, officialReference: markets[baseline.market].url, assumptions: baseline, calculation: base } : null,
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(packet, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'velora-tax-' + scenario.market.toLowerCase() + '-' + scenario.date + '.json';
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus('Estimate exported');
  }

  return <section className="tax-workbench">
    <header className="tax-header">
      <div><p className="eyebrow">Finance / Transaction planning</p><h2>Tax Workbench</h2><p>Compare tax, pricing and margin before you quote.</p></div>
      <div className="tax-actions">
        <Button variant="icon" type="button" title="Reset draft" aria-label="Reset draft" onClick={() => { setScenario(newScenario(scenario.market)); setStatus('Draft reset'); }}><RotateCcw size={16} /></Button>
        <Button variant="secondary" type="button" disabled={!valid} onClick={exportEstimate}><ArrowDownToLine size={16} /> Export estimate</Button>
        <Button variant="secondary" type="button" disabled={!valid} onClick={exportBrief}><FileText size={16} /> PDF brief</Button>
      </div>
    </header>
    <div className="tax-market-list" role="group" aria-label="Tax market">
      {Object.entries(markets).map(([key, item]) => <button type="button" key={key} aria-pressed={key === scenario.market} onClick={() => { if (key !== scenario.market) changeMarket(key); }}>
        <small>{key}</small><span>{item.name}</span>
      </button>)}
    </div>
    <div className="tax-grid">
      <section className="tax-inputs" aria-label="Transaction assumptions">
        <div className="tax-heading"><div><p className="eyebrow">{market.system} / {market.currency}</p><h3>Transaction assumptions</h3></div></div>
        <div className="tax-fields">
          {field('date', 'Transaction date', { type: 'date' })}
          <label className="tax-field"><span>Price basis</span><select value={scenario.pricing} onChange={(e) => edit('pricing', e.target.value)}>
            <option value="exclusive">Tax added to price</option><option value="inclusive">Tax included in price</option>
          </select></label>
          {field('price', 'Quoted sale price')}
          {field('cost', 'Direct cost before purchase tax')}
          {field('purchaseTax', 'Purchase tax paid (optional)')}
          {scenario.market !== 'US' && field('credit', 'Confirmed eligible credit (optional)')}
          {scenario.market === 'IN' && <label className="tax-field"><span>GST treatment</span><select value={scenario.supply} onChange={(e) => edit('supply', e.target.value)}>
            <option value="interstate">IGST</option><option value="local">CGST + SGST / UTGST</option>
          </select></label>}
          {market.standard && <label className="tax-field"><span>VAT treatment</span><select value={scenario.treatment} onChange={(e) => edit('treatment', e.target.value)}>
            <option value="custom">Enter verified rate</option>
            <option value="standard" disabled={!ratesReference}>{ratesReference ? 'Standard reference (' + ratesReference + '%)' : 'No standard reference for this date'}</option>
          </select></label>}
          {scenario.market !== 'BR' && scenario.treatment !== 'standard' && field('rate', scenario.market === 'US' ? 'State sales tax (%)' : scenario.market === 'IN' ? 'Total GST rate (%)' : 'VAT rate (%)', { max: 100 })}
          {scenario.treatment === 'standard' && result.errors.rate && <p className="tax-error">The standard reference is unavailable for this date. Enter a verified rate instead.</p>}
          {scenario.market === 'US' && field('localRate', 'Local sales tax (%)', { max: 100 })}
          {scenario.market === 'BR' && <>
            {brazilLines.map(([key, label]) => <Input key={key} label={label} value={scenario.amounts[key]} error={result.errors[key]} onChange={(value) =>
              setScenario((current) => ({ ...current, confirmed: false, amounts: { ...current.amounts, [key]: value } }))} />)}
            <label className="tax-check"><input type="checkbox" checked={scenario.confirmed} onChange={(e) => edit('confirmed', e.target.checked)} /><span>I’ve confirmed these tax amounts; blank amounts do not apply.</span></label>
          </>}
        </div>
        <p className="tax-reference">{market.note} <a href={market.url} target="_blank" rel="noreferrer">{market.authority} <ArrowUpRight size={13} /></a></p>
      </section>
      <section className="tax-results" aria-label="Estimated result">
        <div className="tax-heading"><div><p className="eyebrow">Scenario output</p><h3>Deal economics</h3></div>
          <Button variant="secondary" type="button" disabled={!valid} onClick={() => { setBaseline(scenario); setStatus('Baseline pinned'); }}><Pin size={15} /> Pin baseline</Button>
        </div>
        {!valid ? <p className="tax-empty">Enter a price, cost and verified tax assumptions to see the estimate.</p> : <>
          <dl className="tax-total"><dt>Customer pays</dt><dd>{amountLabel(result, 'customerTotal', scenario.market)}</dd></dl>
          <dl className="tax-ledger">
            {metrics.slice(1).map(([key, label]) => <div key={key}><dt>{label}</dt><dd className={result[key] < 0 ? 'tax-error' : ''}>{amountLabel(result, key, scenario.market)}</dd></div>)}
            <div><dt>Contribution margin</dt><dd>{result.margin === null ? 'Not applicable' : result.margin.toFixed(1) + '%'}</dd></div>
          </dl>
          <details className="tax-breakdown" open><summary>Tax breakdown</summary><dl className="tax-ledger">
            {result.lines.map((line) => <div key={line.label}><dt>{line.label}{line.rate !== undefined ? ' (' + line.rate / 100 + '%)' : ''}</dt><dd>{money(line.tax, scenario.market)}</dd></div>)}
            {scenario.market !== 'US' && <div><dt>Eligible credit applied</dt><dd>{money(result.credit, scenario.market)}</dd></div>}
          </dl></details>
          {result.netTax < 0 && <p className="tax-reference">This scenario has more eligible credit than output tax. It does not establish a refund entitlement.</p>}
        </>}
        <div className="tax-target"><div><p className="eyebrow">Price backwards</p><h3>Margin target</h3></div>
          {field('margin', 'Target contribution margin (%)', { max: 99.99 })}
          {valid && <dl className="tax-ledger">
            <div><dt>Minimum quote before tax</dt><dd>{amountLabel(result, 'targetNet', scenario.market)}</dd></div>
            {result.targetTotal !== null && <div><dt>Minimum customer total</dt><dd>{amountLabel(result, 'targetTotal', scenario.market)}</dd></div>}
          </dl>}
          {valid && result.targetTotal === null && <p className="tax-reference">Recalculate the confirmed taxes at the new price before quoting a customer total.</p>}
        </div>
      </section>
    </div>
    <section className="tax-comparison" aria-label="Stress test">
      <div className="tax-heading"><div><p className="eyebrow">Price and cost sensitivity</p><h3>Stress test</h3></div>
        <label className="tax-field"><span>Swing in price and cost</span><select value={swing} onChange={(e) => setSwing(Number(e.target.value))}>
          {[5, 10, 15].map((n) => <option value={n} key={n}>±{n}%</option>)}
        </select></label></div>
      {!stress.length ? <p className="tax-empty">{scenario.market === 'BR' ? 'Price sensitivity requires recalculated tax amounts for each Brazil scenario.' : 'Complete the draft to see margin under different price and cost assumptions.'}</p> :
        <><p className="tax-reference">Purchase tax, eligible credit and tax rates are held constant.</p>
          <div className="tax-compare-scroll" tabIndex={0} role="region" aria-label="Price and cost sensitivity table">
            <table><thead><tr><th scope="col">Sale price</th>{stress[0].cases.map(({ costShift }) => <th scope="col" key={costShift}>Cost {signed(costShift)}%</th>)}</tr></thead>
              <tbody>{stress.map(({ shift, cases: row }) => <tr key={shift}>
                <th scope="row">{signed(shift)}%</th>
                {row.map(({ costShift, assumptions, result: point, meetsTarget }) => <td key={costShift}>
                  {point.margin == null ? 'Not available' : <Button variant="secondary" size="sm" type="button"
                    aria-label={`Load price ${signed(shift)}%, cost ${signed(costShift)}%, margin ${point.margin.toFixed(1)}%`}
                    onClick={() => { setScenario(assumptions); setStatus('Stress case loaded into draft'); }}>
                    <span>{point.margin.toFixed(1)}% <small>{meetsTarget ? 'Meets target' : 'Below target'}</small></span>
                  </Button>}
                </td>)}
              </tr>)}</tbody></table></div>
        </>}
    </section>
    {baseline && <section className="tax-comparison" aria-label="Scenario comparison">
      <div className="tax-heading"><div><p className="eyebrow">What changed</p><h3>Baseline vs. draft</h3></div>
        <div className="tax-actions"><Button variant="secondary" type="button" onClick={() => { setScenario(baseline); setStatus('Baseline copied to draft'); }}><ArrowLeftRight size={15} /> Load baseline</Button>
          <Button variant="icon" type="button" aria-label="Remove baseline" title="Remove baseline" onClick={() => { setBaseline(null); setStatus('Baseline removed'); }}><X size={17} /></Button></div>
      </div>
      {valid && market.currency !== markets[baseline.market].currency && <p className="tax-reference">Currencies differ. Amounts are shown side by side without FX conversion or cash differences.</p>}
      <div className="tax-compare-scroll" tabIndex={0} role="region" aria-label="Comparison table">
        <table><thead><tr><th scope="col">Measure</th><th scope="col">{markets[baseline.market].name} baseline</th><th scope="col">{market.name} draft</th><th scope="col">Change</th></tr></thead>
          <tbody>{metrics.map(([key, label]) => <tr key={key}>
            <th scope="row">{label}</th><td>{amountLabel(base, key, baseline.market)}</td>
            <td>{valid ? amountLabel(result, key, scenario.market) : 'Not ready'}</td>
            <td>{valid && market.currency === markets[baseline.market].currency
              ? (result[key] > base[key] ? '+' : '') + money(result[key] - base[key], scenario.market) : 'Not comparable'}</td>
          </tr>)}
          <tr>
            <th scope="row">Contribution margin</th>
            <td>{base.margin === null ? 'Not applicable' : base.margin.toFixed(1) + '%'}</td>
            <td>{!valid ? 'Not ready' : result.margin === null ? 'Not applicable' : result.margin.toFixed(1) + '%'}</td>
            <td>{valid && result.margin !== null && base.margin !== null
              ? ((result.margin - base.margin) > 0 ? '+' : '') + (result.margin - base.margin).toFixed(1) + ' pp' : 'Not comparable'}</td>
          </tr></tbody>
        </table>
      </div>
    </section>}
    <section className="tax-comparison" aria-label="Saved scenarios">
      <div className="tax-heading"><div><p className="eyebrow">This browser only</p><h3>Scenario shelf</h3></div>
        <form className="tax-actions tax-shelf-form" onSubmit={(e) => { e.preventDefault(); saveCase(); }}>
          <label className="tax-field"><span>Scenario name</span><input value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} /></label>
          <Button variant="primary" type="submit" disabled={!valid || !label.trim() || cases.length >= 12}><Save size={16} /> Save scenario</Button>
        </form>
      </div>
      {!cases.length ? <p className="tax-empty">No saved scenarios.</p> : <ul className="tax-shelf">
        {cases.map((item) => <li key={item.id}><div><strong>{item.name}</strong><small>{markets[item.scenario.market].name} / {item.scenario.date}</small></div>
          <div className="tax-actions">
            <Button variant="secondary" type="button" onClick={() => { setScenario(item.scenario); setStatus('Saved scenario loaded'); }}>Load</Button>
            <Button variant="icon" type="button" title="Use as baseline" aria-label={'Pin ' + item.name + ' as baseline'} disabled={Object.keys(calculateScenario(item.scenario).errors).length > 0} onClick={() => { setBaseline(item.scenario); setStatus('Saved scenario pinned'); }}><Pin size={15} /></Button>
            <Button variant="icon" type="button" title="Remove saved scenario" aria-label={'Remove ' + item.name} onClick={() => { saveCases(cases.filter((c) => c.id !== item.id)); setStatus('Saved scenario removed'); }}><Trash2 size={15} /></Button>
          </div></li>)}
      </ul>}
      {cases.length >= 12 && <p className="tax-reference">Scenario shelf is full (12 saved).</p>}
    </section>
    <footer className="tax-foot"><span>Planning estimate only. Does not post to Finance, assess customs duties or file tax returns.</span><span role="status">{status}</span></footer>
  </section>;
}

const signed = (value) => (value > 0 ? '+' : '') + value;

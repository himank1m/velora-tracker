import Button from './Button';
import React, { useState } from 'react';
import { ArrowUpRight, FileText, FolderLock, Plus, Save, Upload } from 'lucide-react';
import { useHaloPreference } from './HaloWorkspace';
import { usePdfExport } from './PdfExportContext';
import { customsMarkets, todayCustoms } from '../services/customsWorkbench.mjs';
import { marketForCountry } from '../services/taxWorkbench.mjs';
import { calculateVehicleDuty, clearanceStages, hsCandidate, newVehicleCase, normalizeChassis, portCountdown, reviewStatuses,
  vehicleAge, vehicleChecks, vehicleFiles, vehicleFuels, vehicleSources } from '../services/vehicleImports.mjs';
import './tax-workbench.css';
import './vehicle-import-desk.css';

const tabs = ['Classification', 'Landed cost', 'Compliance', 'Port tracker', 'VIN documents'];
const blankDuty = { cost: '', insurance: '', freight: '', assessable: '', taxBase: '', otherBase: '', otherCash: '',
  bcd: '', sws: '', tax: '', cess: '', confirmed: false };

function Input({ label, value, change, options, type = 'text', maxLength = 100, decimal = false }) {
  return <label className="tax-field"><span>{label}</span>{options
    ? <select aria-label={label} value={value} onChange={(e) => change(e.target.value)}>{options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select>
    : <input type={type} inputMode={decimal ? 'decimal' : undefined} maxLength={maxLength} value={value} onChange={(e) => change(e.target.value)} />}</label>;
}
const options = (values) => values.map((value) => [value, value]);
const profileFields = ['market', 'make', 'model', 'fuel', 'cc', 'condition', 'assembly'];
const blankStore = { cases: [], catalog: [] };
const reviewRef = (value) => String(value || '').trim();
const nationalCode = (value) => /^\d{8,12}$/.test(value.trim().replace(/[. -]/g, ''));

export default function VehicleImportDesk({ country, owner, shipments = [], documents = [], uploadDocument, openDocument, canUpload, canReadDocuments, guest }) {
  const defaultMarket = marketForCountry(country);
  const [store, save] = useHaloPreference(owner, 'vehicle-import-desk-v1', blankStore);
  const [draft, setDraft] = useState(() => ({ ...newVehicleCase(defaultMarket), importDate: todayCustoms(), duty: blankDuty }));
  const [tab, setTab] = useState(tabs[0]);
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState('');
  const [fileType, setFileType] = useState(vehicleFiles[0]);
  const [attachment, setAttachment] = useState(null);
  const [uploading, setUploading] = useState(false);
  const openPdf = usePdfExport();
  const market = customsMarkets[draft.market];
  const candidate = hsCandidate(draft);
  const vin = normalizeChassis(draft.vin);
  const persisted = store.cases.some((item) => item.vin === vin);
  const validVin = /^[A-Z0-9-]{5,32}$/.test(vin);
  const records = documents.filter((doc) => doc.linkedModule === 'Vehicle Imports' && normalizeChassis(doc.linkedRecordId) === vin);
  const age = vehicleAge(draft.manufactured, draft.importDate);
  const checks = vehicleChecks(draft.market);
  const timer = portCountdown(draft.freeUntil, todayCustoms(), draft.gateOut);
  const cases = store.cases.filter((entry) => [entry.vin, entry.make, entry.model, entry.code].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const catalog = store.catalog.filter((entry) => entry.market === draft.market &&
    [entry.make, entry.model, entry.code, entry.fuel, entry.cc, entry.condition, entry.assembly].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const totals = nationalCode(draft.code) && reviewRef(draft.reference) ? calculateVehicleDuty({ ...draft.duty, india: draft.market === 'IN' }) : null;
  const format = new Intl.NumberFormat(undefined, { style: 'currency', currency: market.currency, currencyDisplay: 'code' });
  const money = (value) => format.format(value / 100);
  const totalsRows = totals ? [
    ['CIF estimate', totals.cif], ['Assessable value', totals.assessable],
    [draft.market === 'IN' ? 'Basic Customs Duty' : 'Customs duty', totals.bcd],
    ...(draft.market === 'IN' ? [['Social Welfare Surcharge', totals.sws]] : []),
    ['Import tax base', totals.taxBase], [draft.market === 'IN' ? 'IGST' : 'Import tax / VAT', totals.tax],
    ...(draft.market === 'IN' ? [['Compensation cess', totals.cess]] : []), ['Modeled landed cash cost', totals.landed],
  ] : [];
  function change(key, value) {
    if (key === 'vin') setAttachment(null);
    const classificationChanged = profileFields.includes(key) || key === 'importDate' || key === 'manufactured';
    setDraft((current) => ({ ...current, [key]: value,
      ...(classificationChanged ? { code: '', reference: '', duty: key === 'market' ? blankDuty : { ...current.duty, confirmed: false } } : {}),
      ...(key === 'market' ? { checks: {} } : {}),
      ...(['code', 'reference'].includes(key) ? { duty: { ...current.duty, confirmed: false } } : {}),
    }));
    setMessage('');
  }
  const field = (label, key, props) => <Input label={label} value={draft[key]} change={(value) => change(key, value)} {...props} />;
  const duty = (label, key) => <Input label={label} value={draft.duty[key]} decimal maxLength={13} change={(value) =>
    setDraft((s) => ({ ...s, duty: { ...s.duty, [key]: value, confirmed: false } }))} />;

  function saveCase() {
    if (!validVin || !draft.make.trim() || !draft.model.trim()) {
      setTab('Classification');
      setMessage('Enter a make, model and VIN/chassis (5 to 32 letters, numbers or hyphens).');
      return;
    }
    if (!persisted && store.cases.length >= 100) { setMessage('This browser has reached its 100-case limit.'); return; }
    save({ ...store, cases: [{ ...draft, vin }, ...store.cases.filter((item) => item.vin !== vin)] });
    setMessage('Case saved in this browser.');
  }

  function saveCode() {
    if (!nationalCode(draft.code) || !draft.make.trim() || !draft.model.trim() || !reviewRef(draft.reference)) {
      setMessage('Enter a make, model, confirmed national tariff code and reference before saving.');
      return;
    }
    const entry = Object.fromEntries([...profileFields, 'code', 'reference'].map((key) => [key, draft[key]]));
    const same = (item) => profileFields.every((key) => String(item[key]).toLowerCase() === String(entry[key]).toLowerCase());
    if (store.catalog.length >= 100 && !store.catalog.some(same)) { setMessage('This browser has reached its 100-code limit.'); return; }
    save({ ...store, catalog: [entry, ...store.catalog.filter((item) => !same(item))] });
    setMessage('National tariff mapping saved in this browser.');
  }

  async function attach(e) {
    e.preventDefault();
    if (!persisted || attachment?.vin !== vin || uploading) return;
    const form = e.currentTarget;
    setUploading(true);
    try {
      await uploadDocument({ file: attachment.file, category: fileType, linkedModule: 'Vehicle Imports', linkedRecordId: vin, notes: '' });
      setMessage(guest ? 'Demo document entry recorded. No file uploaded.' : 'Document attached to ' + vin + '.');
      form.reset();
      setAttachment(null);
    } catch (err) { setMessage(err.message || 'Could not attach document.'); }
    finally { setUploading(false); }
  }

  function exportCase() {
    openPdf({
      title: 'Vehicle import case', reference: vin + ' / ' + market.name, filename: 'velora-import-' + vin,
      intro: ['Planning and broker review only. This is not a declaration or approval.'],
      sections: [
        { title: 'Vehicle and classification', columns: ['Field', 'Value'], rows: [
          ['Vehicle', draft.make + ' ' + draft.model], ['VIN/chassis', vin], ['Specification', [draft.fuel, draft.cc && draft.cc + ' cc', draft.condition, draft.assembly].filter(Boolean).join(' / ')],
          ['Manufactured', draft.manufactured], ['Import date', draft.importDate], ['Age (completed years)', age ?? 'Not available'],
          ['HS suggestion only', candidate?.hs || 'Not available'], ['National code entered', draft.code || 'Unverified'], ['Reference', draft.reference],
        ] },
        ...(totals ? [{ title: 'Landed cost', columns: ['Measure', 'Amount'], numeric: [1], rows: totalsRows.map(([name, value]) => [name, money(value)]) }] : []),
        { title: 'Compliance evidence', columns: ['Review item', 'Status', 'Reference'], rows: checks.map(([key, label]) => [label, draft.checks[key]?.status || 'Pending', draft.checks[key]?.reference || '']) },
        { title: 'Port tracker', columns: ['Field', 'Value'], rows: [
          ['Shipment', draft.shipment], ['Bill of Lading', draft.bol], ['Vessel / voyage', draft.vessel], ['Transport / container', [draft.transport,draft.container].filter(Boolean).join(' / ')],
          ['Destination port', draft.port], ['Clearance stage', draft.stage], ['Bill of Entry / declaration', draft.entry], ['Filing date', draft.filed],
          ['Arrival', draft.arrived], ['Free time ends', draft.freeUntil], ['Examination', draft.examined], ['Release reference', draft.release], ['Gate out', draft.gateOut],
        ] },
        { title: 'Vault index', columns: ['Category', 'File'], rows: records.map((record) => [record.category, record.fileName]) },
      ],
      notes: ['Tracker values and compliance status are entered by the operator. Verify rates, deadlines, and import eligibility with your broker.'],
    });
  }

  return <section className="tax-workbench vehicle-import">
    <header className="tax-header"><div><p className="eyebrow">Customs / Vehicle operations</p><h2>Vehicle Import Desk</h2></div>
      <div className="tax-actions">
        <Button variant="secondary" type="button" onClick={() => { setDraft({ ...newVehicleCase(defaultMarket), importDate: todayCustoms(), duty: blankDuty }); setAttachment(null); setTab(tabs[0]); setMessage(''); }}><Plus size={16} /> New case</Button>
        <Button variant="primary" type="button" onClick={saveCase}><Save size={16} /> Save case</Button>
        <Button variant="secondary" type="button" onClick={exportCase} disabled={!validVin}><FileText size={16} /> PDF brief</Button>
      </div></header>
    <nav className="tax-actions import-tabs" aria-label="Vehicle import sections">{tabs.map((name) => <button type="button" key={name} aria-pressed={tab === name} onClick={() => { setTab(name); setMessage(''); }}>{name}</button>)}</nav>
    {message && <p className="app-message" role="status">{message}</p>}
    <div className="import-grid">
      <aside className="tax-inputs" aria-label="Saved cases and tariff mappings">
        <p className="eyebrow">This browser only</p><h3>Case register</h3>
        <Input label="Find VIN, make, model or tariff" value={query} change={setQuery} />
        <ul className="import-list">{cases.map((entry) => <li key={entry.vin}><button type="button"
          onClick={() => { setDraft(entry); setAttachment(null); setMessage(''); }}>{entry.make} {entry.model}<small>{entry.vin} / {entry.stage}</small></button></li>)}</ul>
        {!cases.length && <p className="tax-empty">No matching cases.</p>}
        <h3>Verified tariff mappings</h3>
        <ul className="import-list">{catalog.map((entry, i) => <li key={i}><button type="button"
          onClick={() => { setDraft((s) => ({ ...s, ...entry, duty: { ...s.duty, confirmed: false } })); setTab('Classification'); setMessage('Mapping loaded. Recheck its reference for this import date.'); }}>
          {entry.make} {entry.model}<small>{entry.code} / {entry.fuel} / {entry.condition} / {entry.assembly}</small></button></li>)}</ul>
        {!catalog.length && <p className="tax-empty">No matching mappings for {market.name}.</p>}
      </aside>
      <section className="tax-inputs" aria-label={tab}>
        <div className="tax-heading"><h3>{tab}</h3><span className="tax-reference">{vin || 'New case'} / {market.name}</span></div>
        {tab === 'Classification' && <>
          <div className="tax-fields">
            {field('Destination', 'market', { options: Object.entries(customsMarkets).map(([key, entry]) => [key, entry.name]) })}
            {field('VIN or chassis', 'vin', { maxLength: 32 })}
            {field('Make', 'make', { maxLength: 60 })}
            {field('Model / variant', 'model', { maxLength: 80 })}
            {field('Powertrain', 'fuel', { options: options(vehicleFuels) })}
            {field('Engine displacement (cc)', 'cc', { decimal: true, maxLength: 5 })}
            {field('Condition', 'condition', { options: options(['New', 'Pre-owned']) })}
            {field('Assembly', 'assembly', { options: options(['CBU', 'CKD', 'SKD', 'Not set']) })}
            {field('Steering', 'steering', { options: options(['Not set', 'Right-hand drive', 'Left-hand drive']) })}
            {field('Manufacture date', 'manufactured', { type: 'date' })}
            {field('Import date', 'importDate', { type: 'date' })}
          </div>
          <div className="import-reference"><strong>{candidate ? 'HS suggestion: ' + candidate.hs : 'Manual classification needed'}</strong>
            {candidate?.nationalCandidate && <p>India tariff item to check: {candidate.nationalCandidate}.</p>}
            <p className="tax-reference">{age === null ? 'Age not available.' : 'Age at import: ' + age + ' completed year(s).'} Suggestions are for complete passenger vehicles only and are not verified tariff codes.</p>
          </div>
          <div className="tax-fields">{field('Confirmed national tariff code', 'code', { maxLength: 16 })}{field('Tariff or broker evidence', 'reference', { maxLength: 160 })}</div>
          <div className="tax-actions"><Button variant="primary" type="button" onClick={saveCode}><Save size={16} /> Save tariff mapping</Button>
            <a href={market.url} target="_blank" rel="noreferrer">{market.authority} <ArrowUpRight size={14} /></a></div>
        </>}
        {tab === 'Landed cost' && <>
          <p className="tax-reference">All figures in {market.currency}. Confirm rates for the VIN, code, origin, condition and import date. Enter 0 for any verified non-applicable rate.</p>
          <div className="tax-fields">
            {duty('Goods cost', 'cost')}{duty('Insurance', 'insurance')}{duty('Freight', 'freight')}
            {duty('Verified assessable value (optional override)', 'assessable')}
            {duty(draft.market === 'IN' ? 'BCD rate (%)' : 'Customs duty rate (%)', 'bcd')}
            {draft.market === 'IN' && duty('SWS rate on BCD (%)', 'sws')}
            {duty(draft.market === 'IN' ? 'IGST rate (%)' : 'Import tax or VAT rate (%)', 'tax')}
            {duty(draft.market === 'IN' ? 'Verified IGST / cess base (optional override)' : 'Verified import tax base', 'taxBase')}
            {draft.market === 'IN' && <>{duty('Compensation cess rate (%)', 'cess')}{duty('Other additions to standard tax base', 'otherBase')}</>}
            {duty('Other cash charges, not counted above', 'otherCash')}
          </div>
          {draft.market === 'IN' && <p className="tax-reference">This worksheet models SWS on BCD, then applies IGST and cess on a shared base. Use it only for that confirmed treatment; use the general Customs Workbench for different bases or specific duties.</p>}
          <label className="tax-check"><input type="checkbox" checked={draft.duty.confirmed} onChange={(e) => setDraft((s) => ({ ...s, duty: { ...s.duty, confirmed: e.target.checked } }))} /><span>I confirmed the rates and bases for this import.</span></label>
          {totals ? <dl className="tax-ledger">{totalsRows.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{money(value)}</dd></div>)}</dl> :
            <p className="tax-empty">A confirmed national code, tariff reference, and valid rates and amounts are required.</p>}
        </>}
        {tab === 'Compliance' && <>
          <p className="tax-reference">Track broker-reviewed evidence. These checks do not determine admissibility or replace a current policy review.</p>
          {checks.map(([key, label]) => {
            const item = draft.checks[key] || { status: 'Pending', reference: '' };
            const set = (patch) => setDraft((s) => ({ ...s, checks: { ...s.checks, [key]: { ...item, ...patch } } }));
            return <fieldset className="import-check" key={key}><legend>{label}</legend><div className="tax-fields">
              <Input label="Review status" value={item.status} options={options(reviewStatuses)} change={(value) => set({ status: value })} />
              <Input label="Evidence or reason" value={item.reference} change={(value) => set({ reference: value })} maxLength={160} />
            </div>{item.status !== 'Pending' && !item.reference.trim() && <small className="tax-reference">Evidence or a reason is still missing.</small>}</fieldset>;
          })}
          <div className="tax-actions">{vehicleSources[draft.market].map(([name, link]) => <a href={link} key={link} target="_blank" rel="noreferrer">{name} <ArrowUpRight size={14} /></a>)}</div>
        </>}
        {tab === 'Port tracker' && <>
          <div className="tax-fields">
            {field('Linked shipment', 'shipment', { options: [['', 'No shipment linked'], ...shipments.map((s) => [s.shipmentId, s.shipmentId + ' / ' + (s.vehicle || 'Shipment')])] })}
            {field('Bill of Lading', 'bol')}{field('Vessel / voyage', 'vessel')}{field('Transport mode', 'transport', { options: options(['Container', 'Ro-Ro', 'Other']) })}
            {field('Container or booking reference', 'container')}{field('Destination port', 'port')}
            {field('Clearance stage', 'stage', { options: options(clearanceStages) })}{field('Bill of Entry / declaration number', 'entry')}
            {field('Filed on', 'filed', { type: 'date' })}{field('Arrival date', 'arrived', { type: 'date' })}
            {field('Carrier-confirmed last free day', 'freeUntil', { type: 'date' })}{field('Examination date', 'examined', { type: 'date' })}
            {field('Release / OOC reference', 'release')}{field('Gate-out date', 'gateOut', { type: 'date' })}
          </div>
          <div className="import-reference"><strong>{timer === null ? 'No free-time deadline recorded' : timer.closed
            ? (timer.days < 0 ? 'Gated out ' + Math.abs(timer.days) + ' day(s) after free time' : 'Gated out within free time')
            : timer.days < 0 ? 'Free time expired ' + Math.abs(timer.days) + ' day(s) ago'
            : timer.days === 0 ? 'Last free day is today' : timer.days + ' calendar day(s) to last free day'}</strong>
            <p className="tax-reference">Manual carrier deadline. This does not calculate or assert a demurrage invoice.</p></div>
        </>}
        {tab === 'VIN documents' && <>
          {!canReadDocuments ? <p className="tax-empty">Document Vault is unavailable for this workspace or role.</p> :
            <><ul className="import-list">{records.map((entry) => <li key={entry.id}><button type="button" onClick={() => openDocument(entry).catch((err) => setMessage(err.message))}><FolderLock size={16} />{entry.fileName}<small>{entry.category}</small></button></li>)}</ul>
              {!records.length && <p className="tax-empty">No documents linked to this VIN/chassis.</p>}
              {canUpload && <form className="tax-fields" onSubmit={attach}>
                <Input label="Document category" value={fileType} options={options(vehicleFiles)} change={setFileType} />
                <label className="tax-field"><span>Vehicle document</span><input key={vin} type="file" accept=".pdf,.png,.jpg,.jpeg,.csv,.docx" disabled={!persisted || uploading}
                  onChange={(e) => setAttachment(e.target.files?.[0] ? { file: e.target.files[0], vin } : null)} /></label>
                <Button variant="primary" type="submit" loading={uploading} disabled={attachment?.vin !== vin || !persisted || uploading}><Upload size={16} /> {uploading ? 'Attaching...' : 'Attach to VIN'}</Button>
              </form>}
              {!persisted && <p className="tax-reference">Save the case before attaching documents.</p>}</>}
        </>}
      </section>
    </div>
  </section>;
}

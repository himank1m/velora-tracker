import Button from './Button';
import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Building2, Check, ChevronRight, LoaderCircle, LogOut, UserRound } from 'lucide-react';
import { supabase } from '../supabaseClient';
import { VeloraMark } from './WorkspacePrimitives';
import './first-sign-in.css';

const headings = { Profile: 'Set up your profile', Company: 'Set up your company', Accounting: 'Accounting profile', Workspace: 'Choose your start page', Review: 'Review your workspace' };
const currencyOptions = ['INR', 'USD', 'GBP', 'BRL', 'AED', 'RUB', 'CAD', 'EUR'];
const registrations = { unspecified: 'Not set', registered: 'Registered', not_registered: 'Not registered' };

export default function FirstSignInWizard({ user, profile, companies, startPages, workspaceReady, onComplete, onSignOut, onRetry }) {
  const [step, setStep] = useState(0);
  const [fullName, setFullName] = useState((profile.full_name || '').slice(0, 80));
  const [companyId, setCompanyId] = useState(companies[0]?.id || '');
  const [companyName, setCompanyName] = useState('');
  const [country, setCountry] = useState('');
  const [industry, setIndustry] = useState('');
  const [details, setDetails] = useState({ printName: '', region: '', address: '', currency: '', financialYearStart: '', booksStart: '', registration: 'unspecified' });
  const [startPage, setStartPage] = useState(startPages[0]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const heading = useRef(null);
  const existingCompany = companies.find((company) => company.id === companyId) || companies[0];
  const steps = existingCompany ? ['Profile', 'Company', 'Workspace', 'Review'] : ['Profile', 'Company', 'Accounting', 'Workspace', 'Review'];
  const stage = steps[step];
  const setDetail = (key, value) => setDetails((current) => ({ ...current, [key]: value }));

  useEffect(() => { heading.current?.focus(); }, [step]);

  async function next(event) {
    event.preventDefault();
    if (busy) return;
    setError('');
    if (stage === 'Profile' && fullName.trim().length < 2) {
      setError('Enter your full name.');
      return;
    }
    if (stage === 'Company' && !existingCompany && (companyName.trim().length < 2 || country.trim().length < 2)) {
      setError('Enter your company name and country.');
      return;
    }
    if (stage === 'Accounting') {
      const { financialYearStart: first, booksStart: books } = details;
      if (Boolean(first) !== Boolean(books) || (first && (books < first || books >= followingYear(first)))) {
        setError('Books must start within the first financial year. Leave both dates blank if not yet decided.');
        return;
      }
    }
    if (step < steps.length - 1) {
      setStep(step + 1);
      return;
    }
    setBusy(true);
    try {
      const { data, error: saveError } = await supabase.rpc('finish_workspace_setup_v2', {
        p_full_name: fullName.trim(),
        p_company_id: existingCompany?.id || null,
        p_company_name: existingCompany ? null : companyName.trim(),
        p_country: existingCompany ? null : country.trim(),
        p_industry: existingCompany ? null : industry.trim(),
        p_setup: existingCompany ? {} : details,
      });
      if (saveError) throw saveError;
      if (!data?.company?.id) throw new Error('Velora could not confirm your workspace. Please retry.');
      onComplete(data, startPage);
    } catch (err) {
      setError(err.code === 'PGRST202'
        ? 'Workspace setup is not enabled on this server. Contact your administrator.'
        : err.message || 'Your setup could not be saved. Please retry.');
    } finally { setBusy(false); }
  }

  return (
    <main className="first-setup">
      <header className="setup-top">
        <div className="setup-brand"><span><VeloraMark /></span><strong>Velora OS</strong></div>
        <Button variant="secondary" loading={busy} type="button" onClick={onSignOut} disabled={busy}><LogOut size={16} /> Sign out</Button>
      </header>
      <div className="setup-layout">
        <aside aria-label="Setup progress">
          <p className="setup-kicker">Workspace setup</p>
          <ol>{steps.map((label, index) => <li key={label} aria-current={step === index ? 'step' : undefined}>
            <span>{step > index ? <Check size={15} aria-label="Completed" /> : index + 1}</span>{label}
          </li>)}</ol>
        </aside>
        <section className="setup-sheet" aria-labelledby="setup-heading">
          <p className="setup-kicker">Step {step + 1} of {steps.length}</p>
          <h1 id="setup-heading" ref={heading} tabIndex={-1}>{headings[stage]}</h1>
          {!workspaceReady ? <div className="setup-retry">
            <p role="alert">Velora couldn’t verify your company access. Retry before continuing.</p>
            <Button variant="secondary" type="button" onClick={onRetry}>Retry</Button>
          </div> : <form onSubmit={next} className="setup-form">
            {stage === 'Profile' && <>
              <label>Full name<input required minLength={2} maxLength={80} autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} /></label>
              <dl className="setup-account"><div><dt>Signed in as</dt><dd>{user.email || 'Authenticated account'}</dd></div><div><dt>Access role</dt><dd>{profile.role}</dd></div></dl>
            </>}
            {stage === 'Company' && (existingCompany ? <label>Company workspace
              <select value={existingCompany.id} onChange={(e) => setCompanyId(e.target.value)}>
                {companies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}
              </select>
            </label> : <>
              <div className="setup-fields">
                <label>Legal company name<input required minLength={2} maxLength={100} autoComplete="organization" value={companyName} onChange={(e) => setCompanyName(e.target.value)} /></label>
                <label>Print name (optional)<input maxLength={100} value={details.printName} onChange={(e) => setDetail('printName', e.target.value)} /></label>
                <label>Country or region<input required minLength={2} maxLength={80} autoComplete="country-name" value={country} onChange={(e) => setCountry(e.target.value)} /></label>
                <label>State or province (optional)<input maxLength={80} autoComplete="address-level1" value={details.region} onChange={(e) => setDetail('region', e.target.value)} /></label>
                <label>Industry (optional)<input maxLength={80} value={industry} onChange={(e) => setIndustry(e.target.value)} /></label>
                <label className="setup-full">Business address (optional)<textarea maxLength={220} rows={2} autoComplete="street-address" value={details.address} onChange={(e) => setDetail('address', e.target.value)} /></label>
              </div>
            </>)}
            {stage === 'Accounting' && <>
              <p className="setup-note">Optional reference details. The Velora ledger remains in INR; these choices do not activate taxes or open an accounting period.</p>
              <div className="setup-fields">
                <label>Reference currency<select value={details.currency} onChange={(e) => setDetail('currency', e.target.value)}>
                  <option value="">Not set</option>{currencyOptions.map((code) => <option key={code}>{code}</option>)}
                </select></label>
                <label>Tax registration status<select value={details.registration} onChange={(e) => setDetail('registration', e.target.value)}>
                  {Object.entries(registrations).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
                </select></label>
                <label>Financial year begins<input type="date" min="0001-01-01" max="9998-12-31" value={details.financialYearStart} onChange={(e) => setDetail('financialYearStart', e.target.value)} /></label>
                <label>Books commence<input type="date" min="0001-01-01" max="9999-12-31" value={details.booksStart} onChange={(e) => setDetail('booksStart', e.target.value)} /></label>
              </div>
            </>}
            {stage === 'Workspace' && <label>Start page<select value={startPage} onChange={(e) => setStartPage(e.target.value)}>
              {startPages.map((page) => <option key={page}>{page}</option>)}
            </select></label>}
            {stage === 'Review' && <dl className="setup-review">
              <div><UserRound size={19} /><dt>Profile</dt><dd>{fullName.trim()}</dd></div>
              <div><Building2 size={19} /><dt>{existingCompany ? 'Existing workspace' : 'New workspace'}</dt><dd>{existingCompany?.name || companyName.trim()}<small>{(existingCompany ? [existingCompany.country, existingCompany.industry] : [country.trim(), industry.trim()]).filter(Boolean).join(' / ')}</small></dd></div>
              {!existingCompany && <>
                <div><Building2 size={19} /><dt>Print identity</dt><dd>{details.printName.trim() || companyName.trim()}<small>{[details.region, details.address].map((value) => value.trim()).filter(Boolean).join(' / ')}</small></dd></div>
                <div><Building2 size={19} /><dt>Accounting reference</dt><dd>{details.currency || 'Currency not set'} / {registrations[details.registration]}<small>{details.financialYearStart ? 'Year begins ' + details.financialYearStart + ' / Books commence ' + details.booksStart : 'Dates not set'}</small></dd></div>
              </>}
              <div><ChevronRight size={19} /><dt>Open after setup</dt><dd>{startPage}</dd></div>
            </dl>}
            {error && <p className="setup-error" role="alert">{error}</p>}
            <footer>
              {step > 0 && <Button variant="secondary" loading={busy} disabled={busy} type="button" onClick={() => { setError(''); setStep(step - 1); }}><ArrowLeft size={16} /> Back</Button>}
              <Button variant="primary" loading={busy} className="setup-primary" disabled={busy} type="submit">
                {busy ? 'Saving setup...' : stage === 'Review' ? 'Open workspace' : 'Continue'}
                {busy ? <LoaderCircle size={16} className="setup-spin" /> : stage === 'Review' ? <ArrowRight size={16} /> : <ChevronRight size={16} />}
              </Button>
            </footer>
          </form>}
        </section>
      </div>
    </main>
  );
}

function followingYear(date) {
  const [year, month, day] = date.split('-');
  return String(Number(year) + 1).padStart(4, '0') + '-' + month + '-' + (month === '02' && day === '29' ? '28' : day);
}

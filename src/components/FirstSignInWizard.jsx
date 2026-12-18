import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Building2, Check, ChevronRight, LoaderCircle, LogOut, UserRound } from 'lucide-react';
import { supabase } from '../supabaseClient';
import { VeloraMark } from './WorkspacePrimitives';
import './first-sign-in.css';

const steps = ['Profile', 'Company', 'Review'];
const headings = ['Set up your profile', 'Set up your company', 'Review your workspace'];

export default function FirstSignInWizard({ user, profile, companies, workspaceReady, onComplete, onSignOut, onRetry }) {
  const [step, setStep] = useState(0);
  const [fullName, setFullName] = useState((profile.full_name || '').slice(0, 80));
  const [companyId, setCompanyId] = useState(companies[0]?.id || '');
  const [companyName, setCompanyName] = useState('');
  const [country, setCountry] = useState('');
  const [industry, setIndustry] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const heading = useRef(null);
  const existingCompany = companies.find((company) => company.id === companyId) || companies[0];

  useEffect(() => { heading.current?.focus(); }, [step]);

  async function next(event) {
    event.preventDefault();
    if (busy) return;
    setError('');
    if (step === 0 && fullName.trim().length < 2) {
      setError('Enter your full name.');
      return;
    }
    if (step === 1 && !existingCompany && (companyName.trim().length < 2 || country.trim().length < 2)) {
      setError('Enter your company name and country.');
      return;
    }
    if (step < steps.length - 1) {
      setStep(step + 1);
      return;
    }
    setBusy(true);
    try {
      const { data, error: saveError } = await supabase.rpc('finish_workspace_setup', {
        p_full_name: fullName.trim(),
        p_company_id: existingCompany?.id || null,
        p_company_name: existingCompany ? null : companyName.trim(),
        p_country: existingCompany ? null : country.trim(),
        p_industry: existingCompany ? null : industry.trim(),
      });
      if (saveError) throw saveError;
      if (!data?.company?.id) throw new Error('Velora could not confirm your workspace. Please retry.');
      onComplete(data);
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
        <button type="button" onClick={onSignOut} disabled={busy}><LogOut size={16} /> Sign out</button>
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
          <h1 id="setup-heading" ref={heading} tabIndex={-1}>{headings[step]}</h1>
          {!workspaceReady ? <div className="setup-retry">
            <p role="alert">Velora couldn’t verify your company access. Retry before continuing.</p>
            <button type="button" onClick={onRetry}>Retry</button>
          </div> : <form onSubmit={next} className="setup-form">
            {step === 0 && <>
              <label>Full name<input required minLength={2} maxLength={80} autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} /></label>
              <dl className="setup-account"><div><dt>Signed in as</dt><dd>{user.email || 'Authenticated account'}</dd></div><div><dt>Access role</dt><dd>{profile.role}</dd></div></dl>
            </>}
            {step === 1 && (existingCompany ? <label>Company workspace
              <select value={existingCompany.id} onChange={(e) => setCompanyId(e.target.value)}>
                {companies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}
              </select>
            </label> : <>
              <label>Company name<input required minLength={2} maxLength={100} autoComplete="organization" value={companyName} onChange={(e) => setCompanyName(e.target.value)} /></label>
              <label>Country or region<input required minLength={2} maxLength={80} autoComplete="country-name" value={country} onChange={(e) => setCountry(e.target.value)} /></label>
              <label>Industry <small>(optional)</small><input maxLength={80} value={industry} onChange={(e) => setIndustry(e.target.value)} /></label>
            </>)}
            {step === 2 && <dl className="setup-review">
              <div><UserRound size={19} /><dt>Profile</dt><dd>{fullName.trim()}</dd></div>
              <div><Building2 size={19} /><dt>{existingCompany ? 'Existing workspace' : 'New workspace'}</dt><dd>{existingCompany?.name || companyName.trim()}<small>{(existingCompany ? [existingCompany.country, existingCompany.industry] : [country.trim(), industry.trim()]).filter(Boolean).join(' / ')}</small></dd></div>
            </dl>}
            {error && <p className="setup-error" role="alert">{error}</p>}
            <footer>
              {step > 0 && <button disabled={busy} type="button" onClick={() => { setError(''); setStep(step - 1); }}><ArrowLeft size={16} /> Back</button>}
              <button className="setup-primary" disabled={busy} type="submit">
                {busy ? 'Saving setup...' : step === 2 ? 'Open workspace' : 'Continue'}
                {busy ? <LoaderCircle size={16} className="setup-spin" /> : step === 2 ? <ArrowRight size={16} /> : <ChevronRight size={16} />}
              </button>
            </footer>
          </form>}
        </section>
      </div>
    </main>
  );
}

import React, { createContext, useContext, useEffect, useId, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import Button from './Button';
import { canClearRegister, registers } from '../services/departmentDelete.mjs';

export const DeleteAllContext = createContext(null);

export default function DeleteAll({ register, editing, onCleared }) {
  const scope = useContext(DeleteAllContext);
  if (!canClearRegister(scope?.permissions, register)) return null;
  return <DeleteAction register={register} label={registers[register].label} scope={scope}
    editing={editing} onCleared={onCleared} reversible={register === 'documents'} />;
}

export function DeleteAction({ register, label, scope, editing, onCleared, reversible }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button type="button" variant="destructive" onClick={() => setOpen(true)}
      disabled={scope.disabled || !!editing} title={editing ? 'Finish editing before clearing this list' : undefined}>
      <Trash2 size={16} aria-hidden="true" /> Delete all {label}
    </Button>
    {open && <DeleteDialog register={register} scope={scope} label={label} reversible={reversible}
      onCleared={onCleared} dismiss={() => setOpen(false)} />}
  </>;
}

function DeleteDialog({ register, scope, label, onCleared, dismiss, reversible }) {
  const dialog = useRef(null);
  const id = useId();
  const [preview, setPreview] = useState(null);
  const [phrase, setPhrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [deleted, setDeleted] = useState(0);
  const [error, setError] = useState('');
  // The provider remounts when the company, user or role changes. Refreshing
  // the page data must never silently replace a preview already under review.
  const previewRequest = useRef(scope.run);
  useEffect(() => {
    const element = dialog.current;
    let active = true;
    element.showModal();
    previewRequest.current(register).then(result => {
      if (active) setPreview(result);
    }).catch(err => {
      if (active) setError(err.message);
    });
    return () => { active = false; element.close(); };
  }, [register]);

  const ready = preview?.count > 0 && !error && !deleted;
  const allowed = ready && phrase === 'DELETE' && !busy && !scope.disabled;
  async function confirm() {
    if (!allowed) return;
    setBusy(true);
    try {
      const result = await scope.run(register, preview.snapshot);
      setDeleted(result.deleted);
      onCleared?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  const count = deleted || preview?.count || 0;
  const quantity = count.toLocaleString() + (count === 1 ? ' record' : ' records');
  return <dialog ref={dialog} className="delete-all-dialog" aria-labelledby={id}
    onCancel={e => { e.preventDefault(); if (!busy) dismiss(); }}>
    <h2 id={id}>{deleted ? 'Deleted ' + label : 'Delete all ' + label + '?'}</h2>
    <p><strong>{scope.companyName}</strong>{scope.guest && ' · Guest data on this device'}</p>
    {error ? <p role="alert">{error}</p>
      : deleted ? <p role="status">{quantity} deleted.</p>
      : !preview ? <p role="status">Checking the full list…</p>
      : !count ? <p role="status">This list is already empty.</p>
      : <>
        <p>This {reversible ? 'removes' : 'permanently deletes'} <strong>{quantity}</strong> across all pages, including entries hidden by filters.{' '}
          {register === 'documents' ? 'All shared files move to Document Vault trash, including linked files. They stay in storage and can be restored.'
            : reversible ? 'History is preserved. Restore records from Deleted in ATLAS.' : 'This cannot be undone.'}</p>
        <label>Type <strong>DELETE</strong> to confirm
          <input autoComplete="off" spellCheck={false} value={phrase} disabled={busy}
            onChange={event => setPhrase(event.target.value)} />
        </label>
      </>}
    <footer>
      <Button type="button" disabled={busy} onClick={dismiss}>{deleted || error || preview?.count === 0 ? 'Close' : 'Cancel'}</Button>
      {ready && <Button type="button" variant="destructive" disabled={!allowed} loading={busy} onClick={confirm}>
        {busy ? 'Deleting…' : 'Delete ' + quantity}
      </Button>}
    </footer>
  </dialog>;
}

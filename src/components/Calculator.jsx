import React, { useEffect, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Calculator, Check, Copy, Delete, X } from 'lucide-react';
import Button from './Button';
import { calculate, defaultShortcut, initial, shortcutFor, symbol } from '../services/calculator.mjs';
import './calculator.css';

const keys = ['AC','Backspace','%','/', '7','8','9','*', '4','5','6','-', '1','2','3','+', '±','0','.','='];
const labels = { AC:'Clear all', Backspace:'Backspace', '%':'Percent', '/':'Divide', '*':'Multiply', '-':'Subtract', '+':'Add', '±':'Change sign', '=':'Equals' };

export function CalculatorSettings({ shortcut, onChange }) {
  const [recording, setRecording] = useState(false);
  const [message, setMessage] = useState('');
  function save(value) {
    onChange(value);
    setRecording(false);
    setMessage(value ? 'Shortcut saved.' : 'Use the calculator icon in the toolbar.');
  }
  function record(event) {
    if (!recording || event.key === 'Tab') return;
    event.stopPropagation();
    event.preventDefault();
    if (event.repeat || ['Shift','Control','Meta','Alt'].includes(event.key)) return;
    if (event.key === 'Escape') { setRecording(false); setMessage(''); return; }
    const candidate = shortcutFor(event);
    if (candidate) save(candidate);
    else setMessage('Unavailable shortcut. Try F8 or Alt+Shift+C.');
  }
  return <div className="calculator-settings">
    <kbd>{shortcut || 'Off'}</kbd>
    <Button type="button" onKeyDown={record} onBlur={() => setRecording(false)}
      onClick={event => { event.currentTarget.focus(); setRecording(!recording); setMessage(''); }}>
      {recording ? 'Press keys…' : 'Change shortcut'}
    </Button>
    <Button type="button" disabled={shortcut === defaultShortcut} onClick={() => save(defaultShortcut)}>Reset to F9</Button>
    <Button type="button" variant="ghost" disabled={!shortcut} onClick={() => save('')}>Disable shortcut</Button>
    <small role="status">{message || (recording ? 'Press a function key or a modified letter or number. Esc cancels.' : 'Saved for your account on this device. Some keys are reserved by your browser or system.')}</small>
  </div>;
}

export default function QuickCalculator({ shortcut }) {
  const dialog = useRef(null);
  const screen = useRef(null);
  const [state, dispatch] = useReducer(calculate, initial);
  const [notice, setNotice] = useState('');
  const { display, left, operator, history, error } = state;
  function toggle() {
    const panel = dialog.current;
    if (panel.open) { panel.close(); return; }
    setNotice('');
    panel.showModal();
    screen.current.focus();
  }

  useEffect(() => {
    if (!shortcut) return;
    function handle(event) {
      if (event.defaultPrevented || shortcutFor(event) !== shortcut) return;
      if (!dialog.current.open && document.querySelector('dialog[open], [aria-modal="true"]')) return;
      event.preventDefault();
      if (!event.repeat) toggle();
    }
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  }, [shortcut]);

  function press(key) {
    setNotice('');
    dispatch(key);
  }
  function input(event) {
    if (event.isComposing) return;
    if (shortcut && shortcutFor(event) === shortcut) return;
    event.stopPropagation();
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === 'Enter' && event.target.tagName === 'BUTTON') return;
    const key = event.key === 'Enter' ? '=' : event.key === ',' ? '.' : event.key;
    if (key === 'Escape' || (!keys.includes(key) && key !== 'Delete')) return;
    event.preventDefault();
    press(key);
    screen.current.focus();
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(display);
      setNotice('Copied');
    } catch { setNotice('Select the result to copy'); }
  }

  return <>
    <button type="button" aria-label="Open calculator" aria-haspopup="dialog" aria-keyshortcuts={shortcut || undefined}
      title={shortcut ? 'Calculator (' + shortcut + ')' : 'Calculator'} onClick={toggle}><Calculator /></button>
    {createPortal(<dialog ref={dialog} className="quick-calculator" aria-labelledby="calculator-title"
      onKeyDown={input} onClick={e => {
        if (e.target !== dialog.current) return;
        const box = e.currentTarget.getBoundingClientRect();
        if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) e.currentTarget.close();
      }}>
      <header><h2 id="calculator-title">Calculator</h2>{shortcut && <kbd>{shortcut}</kbd>}
        <Button variant="icon" aria-label="Close calculator" onClick={() => dialog.current.close()}><X /></Button>
      </header>
      <div className="calculator-screen">
        <small>{notice || (operator ? left + ' ' + symbol(operator) : history)}</small>
        <output ref={screen} tabIndex={-1} aria-label="Calculator result" className={error ? 'calc-error' : ''}>{error || display}</output>
        <Button variant="icon" aria-label="Copy result" disabled={!!error} onClick={copy}>{notice === 'Copied' ? <Check /> : <Copy />}</Button>
      </div>
      <div className="calculator-keys">
        {keys.map(key => <Button key={key} variant={key === '=' ? 'primary' : 'secondary'} size="lg"
          aria-label={labels[key]} className={/^[0-9.]$/.test(key) ? 'calc-digit' : 'calc-function'}
          onClick={event => { press(key); if (event.detail) screen.current.focus(); }}>
          {key === 'Backspace' ? <Delete /> : symbol(key)}
        </Button>)}
      </div>
    </dialog>, document.body)}
  </>;
}

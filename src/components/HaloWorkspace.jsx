import Button from './Button';
import React, { Children, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, LogOut, SlidersHorizontal, UserRound } from 'lucide-react';
import { densityOptions, themePresets } from '../services/themeService';

export function useHaloPreference(owner, field, fallback) {
  const key = 'velora.halo.' + (owner || 'local') + '.' + field;
  function read() {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
    catch { return fallback; }
  }
  const [entry, setEntry] = useState(() => ({ key, value: read() }));
  const value = entry.key === key ? entry.value : read();
  function save(next) {
    setEntry({ key, value: next });
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* Session-only preference. */ }
  }
  return [value, save];
}

function Popover({ title, icon, children }) {
  const ref = useRef(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    function outside(e) { if (!ref.current?.contains(e.target)) setOpen(false); }
    function key(e) {
      if (e.key === 'Escape') { setOpen(false); ref.current?.querySelector('button')?.focus(); }
    }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  return <div className="halo-pop" ref={ref}>
    <button type="button" aria-expanded={open} aria-label={title} title={title} onClick={() => setOpen(!open)}>{icon}</button>
    {open && <div className="halo-pop-panel" role="region" aria-label={title}>{children}</div>}
  </div>;
}

export function AccountMenu({ name, email, role, appearance, setTheme, updateAppearance, signOut, version }) {
  return <Popover title="Account and appearance" icon={<UserRound size={18} />}>
    <div className="halo-identity"><strong>{name}</strong><small>{email}</small><span>{role}</span></div>
    <label>Workspace theme<select value={appearance.themeId} onChange={(e) => setTheme(e.target.value)}>
      {themePresets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select></label>
    <label>Content density<select value={appearance.density} onChange={(e) => updateAppearance({ density: e.target.value })}>
      {densityOptions.map((d) => <option key={d}>{d}</option>)}
    </select></label>
    <footer>{version}<Button variant="secondary" type="button" onClick={signOut}><LogOut size={15} />Sign out</Button></footer>
  </Popover>;
}

const sections = { performance: 'Performance', analytics: 'Analytics', decisions: 'Risks and decisions', activity: 'Company activity' };
export function DashboardSections({ workspaceId, children }) {
  const [stored, save] = useHaloPreference(workspaceId, 'sections', []);
  const order = [...new Set([...(Array.isArray(stored) ? stored : []), ...Object.keys(sections)])].filter((k) => Object.hasOwn(sections, k));
  const widgets = {};
  Children.forEach(children, (child) => { if (child) widgets[child.key] = child; });
  function move(i, step) {
    const next = [...order];
    [next[i], next[i + step]] = [next[i + step], next[i]];
    save(next);
  }
  return <>
    <div className="halo-section-bar"><h2>Operating review</h2>
      <Popover title="Arrange dashboard" icon={<><SlidersHorizontal size={16} />Arrange</>}>
        <strong>Dashboard order</strong>
        {order.map((k, i) => <div className="halo-order" key={k}><span>{sections[k]}</span>
          {[-1, 1].map((step) => <button key={step} disabled={i + step < 0 || i + step >= order.length} title={'Move ' + sections[k] + (step < 0 ? ' up' : ' down')} aria-label={'Move ' + sections[k] + (step < 0 ? ' up' : ' down')} onClick={() => move(i, step)}>{step < 0 ? <ArrowUp size={15} /> : <ArrowDown size={15} />}</button>)}
        </div>)}
        <Button variant="secondary" type="button" onClick={() => save([])}><Check size={15} />Restore default order</Button>
      </Popover>
    </div>
    {order.map((k) => widgets[k])}
  </>;
}

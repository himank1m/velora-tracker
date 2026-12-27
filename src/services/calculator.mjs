export const defaultShortcut = 'F9';

export function shortcutFor(event) {
  const { key, ctrlKey, altKey, shiftKey, metaKey } = event;
  if (event.isComposing || event.getModifierState?.('AltGraph')) return '';
  const fn = /^F([1-9]|1[0-2])$/.test(key);
  const letter = /^[a-z0-9]$/i.test(key);
  if (!fn && !(letter && (ctrlKey || altKey || metaKey))) return '';
  const value = [ctrlKey && 'Control', altKey && 'Alt', shiftKey && 'Shift', metaKey && 'Meta', key.toUpperCase()].filter(Boolean).join('+');
  if (((ctrlKey || metaKey) && key.toLowerCase() === 'k') ||
      /^(F1|F3|F5|F6|F11|F12|Alt\+F4|Control\+F[45]|(Control|Meta)\+(Shift\+)?[ACFLNPRSTVWXZ])$/.test(value)) return '';
  return value;
}

export const initial = { display: '0', left: null, operator: '', waiting: false, history: '', error: '' };
const operations = {
  '+': (a,b) => a + b, '-': (a,b) => a - b,
  '*': (a,b) => a * b, '/': (a,b) => a / b,
};
const formatted = n => String(Number(n.toPrecision(15)));
export const symbol = key => ({'*':'×', '/':'÷', '-':'−'})[key] || key;

export function calculate(state, key) {
  if (key === 'Escape' || key === 'Delete' || key === 'AC') return initial;
  const s = state.error ? initial : state;
  const { display, left, operator, waiting } = s;
  if (/^[0-9.]$/.test(key)) {
    const text = waiting ? '0' : display;
    if (key === '.' && text.includes('.')) return s;
    if (key !== '.' && text.replace(/\D/g, '').length >= 15) return s;
    const next = key !== '.' && /^-?0$/.test(text) ? text.slice(0,-1) + key : text + key;
    return { ...s, display: next, waiting: false, history: '' };
  }
  if (key === 'Backspace') {
    if (waiting) return operator ? s : initial;
    return { ...s, display: display.slice(0,-1).replace(/^-?$/, '0') };
  }
  const value = Number(display);
  if (key === '±') {
    if (waiting && operator) return { ...s, display: '-0', waiting: false };
    return { ...s, display: display.startsWith('-') ? display.slice(1) : '-' + display, history: '' };
  }
  if (key === '%') {
    if (waiting && operator) return s;
    const base = operator === '+' || operator === '-' ? left : 1;
    const result = base * (value / 100);
    return Number.isFinite(result) ? { ...s, display: formatted(result), waiting: true, history: display + '%' }
      : { ...initial, error: 'Result too large' };
  }
  if (!Object.hasOwn(operations,key) && key !== '=') return state;
  if (waiting && operator && !s.history) return key === '=' ? s : { ...s, operator: key };
  if (key === '=' && !operator) return s;
  if (operator === '/' && value === 0) return { ...initial, error: 'Cannot divide by zero' };
  const result = operator ? operations[operator](left, value) : value;
  if (!Number.isFinite(result)) return { ...initial, error: 'Result too large' };
  const next = formatted(result);
  return key === '='
    ? { ...initial, display: next, waiting: true, history: left + ' ' + symbol(operator) + ' ' + display + ' =' }
    : { ...initial, display: next, left: Number(next), operator: key, waiting: true };
}

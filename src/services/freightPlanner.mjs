import { cargoTypes, todayCustoms } from './customsWorkbench.mjs';

export const freightCurrencies = ['INR', 'USD', 'GBP', 'BRL', 'AED', 'RUB', 'CAD', 'EUR'];
export const freightModes = {
  roro: { label: 'Ro-Ro', basis: 'vehicle', cargo: ['Vehicle'] },
  fcl: { label: 'Full container (FCL)', basis: 'equipment', cargo: ['Vehicle', 'Spare parts', 'Fuel', 'Other goods'] },
  lcl: { label: 'Shared container (LCL)', basis: 'wm', cargo: ['Spare parts', 'Fuel', 'Other goods'] },
  air: { label: 'Air freight', basis: 'kg', cargo: ['Spare parts', 'Other goods'] },
  road: { label: 'Road freight', basis: 'equipment', cargo: cargoTypes },
  rail: { label: 'Rail freight', basis: 'equipment', cargo: cargoTypes },
  tanker: { label: 'Bulk tanker', basis: 'fixed', cargo: ['Fuel'] },
};
export const freightBases = { fixed: 'Flat shipment quote', vehicle: 'Per vehicle', equipment: 'Per equipment unit', wm: 'Per weight/measure unit', kg: 'Per chargeable kg' };
export const freightFees = { pickup: 'Origin and pickup', handling: 'Handling and terminal', delivery: 'Destination and delivery', insurance: 'Insurance', other: 'Other surcharges' };

export function newFreightPlan(currency = 'INR') {
  return { origin: '', destination: '', date: todayCustoms(), cargo: 'Vehicle', quantity: '1', weight: '', volume: '', currency,
    maxDays: '', budget: '', dayValue: '', specialHandling: 'no' };
}
export function newFreightQuote(currency, mode = 'roro') {
  return { carrier: '', mode, basis: freightModes[mode].basis, currency, fx: '', rate: '', minBase: '',
    units: '1', kgPerCbm: '1000', divisor: '6000', days: '', validUntil: '', scope: '', confirmed: false,
    fees: Object.fromEntries(Object.keys(freightFees).map((key) => [key, ''])) };
}
function decimal(value, places, maximum, blank = false) {
  if (blank && value === '') return 0n;
  if (typeof value !== 'string' || !new RegExp('^\\d{1,9}(\\.\\d{1,' + places + '})?$').test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  const scale = 10n ** BigInt(places);
  const result = BigInt(whole) * scale + BigInt(fraction.padEnd(places, '0'));
  return result <= BigInt(maximum) ? result : null;
}
const amount = (value, blank = false) => decimal(value, 2, 100_000_000_000, blank);
const integer = (value, maximum) => /^\d{1,7}$/.test(value) && Number(value) <= maximum ? BigInt(value) : null;
const ceil = (a, b) => (a + b - 1n) / b;
const round = (a, b) => (a + b / 2n) / b;
const isDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value;

export function packageVolume(count, length, width, height) {
  const dimensions = [count, length, width, height].map((value) => integer(value, 100_000));
  if (dimensions.some((value) => !value)) return '';
  // cm³ to m³, rounded up to the form's three decimal places.
  const milliCbm = ceil(dimensions.reduce((product, value) => product * value, 1n), 1000n);
  return milliCbm <= 1_000_000_000n ? (Number(milliCbm) / 1000).toFixed(3) : '';
}

export function rankFreight(plan, quotes) {
  const planErrors = [];
  if (!plan.origin.trim() || !plan.destination.trim()) planErrors.push('Enter both pickup and delivery locations.');
  if (!isDate(plan.date)) planErrors.push('Enter a valid quote evaluation date.');
  if (!freightCurrencies.includes(plan.currency)) planErrors.push('Select a comparison currency.');
  if (!cargoTypes.includes(plan.cargo)) planErrors.push('Select a cargo category.');
  const quantity = integer(plan.quantity, 100_000);
  const weight = decimal(plan.weight, 3, 1_000_000_000);
  const volume = decimal(plan.volume, 3, 1_000_000_000);
  const maxDays = plan.maxDays === '' ? null : integer(plan.maxDays, 365);
  const budget = plan.budget === '' ? null : amount(plan.budget);
  const dayValue = amount(plan.dayValue, true);
  if (plan.cargo === 'Vehicle' && !quantity) planErrors.push('Enter a positive whole number of vehicles.');
  if (plan.maxDays !== '' && maxDays === null) planErrors.push('Maximum transit time must be 0 to 365 days.');
  if (plan.budget !== '' && budget === null || dayValue === null) planErrors.push('Enter valid budget and daily delay cost amounts.');

  const rows = quotes.map((quote) => {
    const issues = [];
    const mode = freightModes[quote.mode];
    if (!quote.carrier.trim() || !quote.scope.trim()) issues.push('Enter carrier and quote reference / scope.');
    if (!mode?.cargo.includes(plan.cargo)) issues.push('Cargo is outside this mode’s modeled scope.');
    if (!quote.confirmed) issues.push('Carrier fit, capacity, quote scope and any special handling are unconfirmed.');
    const days = integer(quote.days, 365);
    if (days === null) issues.push('Enter transit days (0 to 365).');
    if (!isDate(quote.validUntil)) issues.push('Enter quote expiry.');
    else if (quote.validUntil < plan.date) issues.push('Quote expired before the evaluation date.');
    const validBasis = quote.basis === 'fixed' || quote.basis === mode?.basis;
    if (!validBasis) issues.push('Pricing basis does not match the service.');
    const rate = amount(quote.rate);
    const minimum = amount(quote.minBase, true);
    const fees = Object.entries(freightFees).map(([key, label]) => ({ label, cents: amount(quote.fees[key], true) }));
    if (rate === null || minimum === null || fees.some(({ cents }) => cents === null)) issues.push('Complete rates and fees with valid amounts.');
    const fx = quote.currency === plan.currency ? 1_000_000n : decimal(quote.fx, 6, 10_000_000_000_000);
    if (!freightCurrencies.includes(quote.currency) || !fx) issues.push('Enter a positive FX multiplier into the comparison currency.');

    let multiplier = 1000n;
    let unit = 'shipment';
    if (quote.basis === 'vehicle') {
      multiplier = (quantity || 0n) * 1000n;
      unit = 'vehicles';
    } else if (quote.basis === 'equipment') {
      multiplier = (integer(quote.units, 100_000) || 0n) * 1000n;
      unit = 'equipment units';
      if (!multiplier) issues.push('Enter the carrier-confirmed equipment count.');
    } else if (quote.basis === 'kg' || quote.basis === 'wm') {
      unit = quote.basis === 'kg' ? 'chargeable kg' : 'W/M units';
      const factor = integer(quote.basis === 'kg' ? quote.divisor : quote.kgPerCbm, 100_000);
      if (!weight || !volume || !factor) {
        issues.push('Enter positive total weight, volume and carrier conversion factor.');
        multiplier = 0n;
      } else if (quote.basis === 'kg') {
        const volumeKg = ceil(volume * 1_000_000n, factor);
        multiplier = ceil(weight > volumeKg ? weight : volumeKg, 1000n) * 1000n;
      } else {
        const weightCbm = ceil(weight, factor);
        multiplier = volume > weightCbm ? volume : weightCbm;
      }
    }
    const base = rate === null || minimum === null || !multiplier || !validBasis ? null : round(rate * multiplier, 1000n);
    const billedBase = base === null ? null : base < minimum ? minimum : base;
    const total = billedBase === null || fees.some(({ cents }) => cents === null) ? null : billedBase + fees.reduce((sum, fee) => sum + fee.cents, 0n);
    const converted = total === null || !fx ? null : round(total * fx, 1_000_000n);
    const score = converted === null || days === null || dayValue === null ? null : converted + days * dayValue;
    if (converted !== null && budget !== null && converted > budget) issues.push('Above freight budget.');
    if (days !== null && maxDays !== null && days > maxDays) issues.push('Above maximum transit time.');
    if (score > BigInt(Number.MAX_SAFE_INTEGER) || total > BigInt(Number.MAX_SAFE_INTEGER)) issues.push('Total exceeds calculation limits.');
    const render = (value) => value === null || value > BigInt(Number.MAX_SAFE_INTEGER) ? null : Number(value);
    return { quote, issues, eligible: !issues.length && !planErrors.length, days: render(days), amount: render(converted),
      sourceTotal: render(total), base: render(billedBase), score: render(score), billable: Number(multiplier) / 1000, unit };
  });
  const eligible = rows.filter((entry) => entry.eligible);
  const cheapest = [...eligible].sort((a, b) => a.amount - b.amount || a.days - b.days)[0];
  const best = [...eligible].sort((a, b) => a.score - b.score || a.amount - b.amount || a.days - b.days)[0];
  return { planErrors, rows, cheapest, best };
}

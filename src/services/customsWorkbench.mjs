import { markets } from './taxWorkbench.mjs';

const references = {
  IN: ['ICEGATE Trade Guide', 'https://www.icegate.gov.in/Webappl/Trade-Guide-on-Imports'],
  US: ['USITC Harmonized Tariff Schedule', 'https://hts.usitc.gov/'],
  GB: ['UK Trade Tariff', 'https://www.gov.uk/trade-tariff'],
  BR: ['Siscomex Classif', 'https://portalunico.siscomex.gov.br/classif/'],
  AE: ['Dubai Customs Integrated Tariff', 'https://www.dubaicustoms.gov.ae/en/CustomsInformation/Pages/IntegratedCustomsTariff.aspx'],
  RU: ['EAEU Common Customs Tariff', 'https://eec.eaeunion.org/comission/department/catr/ett/'],
};

export const customsMarkets = Object.fromEntries(Object.entries(references).map(([key, [authority, url]]) => [
  key, { name: markets[key].name, currency: markets[key].currency, authority, url },
]));
export const cargoTypes = ['Vehicle', 'Spare parts', 'Fuel', 'Other goods'];
export const sharedCosts = { freight: 'Freight not included in invoice', insurance: 'Insurance not included in invoice', clearance: 'Brokerage and clearance', delivery: 'Storage and onward delivery' };
export const chargeMethods = {
  customs: '% of customs value', base: '% of verified tax base', unit: 'Amount per unit', fixed: 'Fixed amount',
};

export const newCharge = (label = 'Customs duty') => ({ label, method: 'customs', amount: '', base: '' });
export const newCargo = (category = 'Vehicle') => ({
  category, description: '', code: '', origin: '', quantity: '', unit: category === 'Fuel' ? 'L' : 'units',
  invoice: '', customsValue: '', reference: '', charges: [newCharge()], confirmed: false,
});
export const todayCustoms = () => {
  const d = new Date();
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
};

export function customsChecklist(items) {
  const types = new Set(items.map((item) => item.category));
  return [
    'Check the tariff reference, legal import eligibility, origin evidence and applicable trade controls.',
    'Review the commercial invoice, packing list and transport document with your broker.',
    ...(types.has('Vehicle') ? ['Verify the VIN, title, condition and applicable vehicle safety and emissions documentation.'] : []),
    ...(types.has('Spare parts') ? ['Record part numbers, materials and end use. Check any product-specific controls.'] : []),
    ...(types.has('Fuel') ? ['Confirm grade, quantity unit, excise basis, permits and hazardous cargo documentation.'] : []),
  ];
}

function scaled(value, digits, max) {
  if (typeof value !== 'string' || !new RegExp('^\\d{1,10}(\\.\\d{1,' + digits + '})?$').test(value)) return null;
  const [integer, fraction = ''] = value.split('.');
  const result = BigInt(integer) * 10n ** BigInt(digits) + BigInt(fraction.padEnd(digits, '0'));
  return result <= max ? result : null;
}

const maxMoney = 100_000_000_000n;
const money = (value) => scaled(value, 2, maxMoney);
const round = (numerator, denominator) => (numerator + denominator / 2n) / denominator;
const validDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value))
  && new Date(value).toISOString().slice(0, 10) === value;

export function calculateConsignment(scenario) {
  const errors = [];
  if (!Object.hasOwn(customsMarkets, scenario.market)) errors.push('Select a destination market.');
  if (!validDate(scenario.date)) errors.push('Enter a valid import date.');
  if (!scenario.items.length || scenario.items.length > 20) errors.push('Include 1 to 20 cargo lines.');
  const costs = Object.entries(sharedCosts).map(([key, label]) => {
    const amount = money(scenario.costs[key] || '0');
    if (amount === null) errors.push(label + ': enter an amount up to 1 billion with up to two decimals.');
    return { key, label, amount: Number(amount ?? 0n) };
  });
  const items = scenario.items.map((item, index) => {
    const prefix = 'Line ' + (index + 1) + ': ';
    const quantity = scaled(item.quantity, 3, 1_000_000_000n);
    const invoice = money(item.invoice);
    const customsValue = money(item.customsValue);
    if (!item.description.trim() || !item.origin.trim() || !item.unit.trim()) errors.push(prefix + 'enter a description, origin and quantity unit.');
    if (!/^\d{6,12}$/.test(item.code.trim().replace(/[. -]/g, ''))) errors.push(prefix + 'enter a confirmed tariff code (6 to 12 digits).');
    if (!item.reference.trim() || !item.confirmed) errors.push(prefix + 'record the tariff or broker reference and confirm the inputs.');
    if (!quantity || (item.category === 'Vehicle' && quantity % 1000n !== 0n)) errors.push(prefix + 'enter a positive quantity; vehicle counts must be whole numbers.');
    if (invoice === null || customsValue === null) errors.push(prefix + 'enter invoice and customs values, up to 1 billion each.');
    if (!item.charges.length || item.charges.length > 8) errors.push(prefix + 'add 1 to 8 charge lines. Enter an explicit zero if none applies.');
    const charges = item.charges.map((charge, i) => {
      const tag = prefix + 'charge ' + (i + 1) + ': ';
      let amount = null;
      if (charge.method === 'fixed') amount = money(charge.amount);
      if (charge.method === 'unit') {
        const perUnit = scaled(charge.amount, 4, 1_000_000_000_000n);
        if (perUnit !== null && quantity) amount = round(perUnit * quantity, 100_000n);
      }
      if (charge.method === 'customs' || charge.method === 'base') {
        const rate = scaled(charge.amount, 4, 10_000_000n);
        const base = charge.method === 'customs' ? customsValue : money(charge.base);
        if (rate !== null && base !== null) amount = round(rate * base, 1_000_000n);
      }
      if (!charge.label.trim() || amount === null || amount > maxMoney) errors.push(tag + 'enter a charge name and valid amount, rate or base.');
      return { label: charge.label.trim(), amount: Number(amount !== null && amount <= maxMoney ? amount : 0n) };
    });
    const chargeTotal = charges.reduce((sum, c) => sum + c.amount, 0);
    const lineTotal = Number(invoice ?? 0n) + chargeTotal;
    return { invoice: Number(invoice ?? 0n), customsValue: Number(customsValue ?? 0n), charges, chargeTotal, lineTotal,
      perUnit: quantity ? Number(round(BigInt(lineTotal) * 1000n, quantity)) : null };
  });
  if (errors.length) return { errors };
  const invoices = items.reduce((sum, item) => sum + item.invoice, 0);
  const customsValue = items.reduce((sum, item) => sum + item.customsValue, 0);
  const assessments = items.reduce((sum, item) => sum + item.chargeTotal, 0);
  const shared = costs.reduce((sum, item) => sum + item.amount, 0);
  return { errors, items, costs, invoices, customsValue, assessments, shared, landedCost: invoices + assessments + shared };
}

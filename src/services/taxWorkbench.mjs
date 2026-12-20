// Transaction planning only. The user supplies the applicable treatment.
export const markets = {
  IN: { name: 'India', currency: 'INR', system: 'GST', authority: 'CBIC', url: 'https://cbic-gst.gov.in/about-gst.html', note: 'Confirm the HSN, place of supply and applicable GST rate. Cess, special valuation and vehicle margins are not calculated.' },
  US: { name: 'United States', currency: 'USD', system: 'State and local sales tax', authority: 'USAGov', url: 'https://www.usa.gov/state-taxes', note: 'Verify the destination jurisdiction, nexus and motor vehicle rules. Enter applicable state and local rates; there is no national sales tax preset.' },
  GB: { name: 'United Kingdom', currency: 'GBP', system: 'VAT', authority: 'HMRC', url: 'https://www.gov.uk/vat-rates', note: 'Use the published rate only when it applies to the sale. Used vehicle margin schemes and special treatments are not modeled.', standard: { rate: '20', from: '2011-01-04' } },
  BR: { name: 'Brazil', currency: 'BRL', system: 'Consumption taxes', authority: 'Receita Federal', url: 'https://www.gov.br/receitafederal/pt-br/acesso-a-informacao/acoes-e-programas/reforma-tributaria-do-consumo/entenda', note: 'Enter confirmed tax amounts, not stacked percentages. Tax bases, offsets and obligations change during the IBS/CBS transition.' },
  AE: { name: 'United Arab Emirates', currency: 'AED', system: 'VAT', authority: 'Federal Tax Authority', url: 'https://tax.gov.ae/en/faq.aspx?keyword=Does+VAT+apply+to+all+goods+and+services', note: 'Confirm whether standard, zero-rated or exempt treatment applies. Designated zone and reverse-charge rules are not inferred.', standard: { rate: '5', from: '2018-01-01' } },
  RU: { name: 'Russia', currency: 'RUB', system: 'VAT', authority: 'Federal Tax Service', url: 'https://www.nalog.gov.ru/new2026/', note: 'The 22% standard reference applies from 1 January 2026. Confirm the period and eligibility; special regimes are not inferred.', standard: { rate: '22', from: '2026-01-01' } },
};

export const brazilLines = [
  ['icms', 'ICMS'], ['iss', 'ISS'], ['ipi', 'IPI'], ['pis', 'PIS / Cofins'],
  ['cbs', 'CBS'], ['ibs', 'IBS'], ['is', 'Selective tax / other'],
];

const dateToday = () => {
  const d = new Date();
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
};

export function newScenario(market = 'IN') {
  return {
    market: Object.hasOwn(markets, market) ? market : 'IN', date: dateToday(),
    pricing: 'exclusive', treatment: 'custom', supply: 'interstate', rate: '', localRate: '',
    price: '', cost: '', purchaseTax: '', credit: '', margin: '15',
    confirmed: false, amounts: Object.fromEntries(brazilLines.map(([key]) => [key, ''])),
  };
}

export function standardRate(s) {
  const standard = markets[s.market]?.standard;
  return standard && s.date >= standard.from ? standard.rate : '';
}

// Decimal text to scaled integer. Keep values bounded and reject silent coercion.
function decimal(value, max, optional = false) {
  if (value === '' && optional) return 0;
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(value)) return null;
  const [whole, cents = ''] = String(value).split('.');
  const scaled = Number(whole) * 100 + Number(cents.padEnd(2, '0'));
  return scaled <= max ? scaled : null;
}

const MAX_AMOUNT = 100_000_000_000; // 1 billion in currency units.
const RATE_BASE = 10_000;
const rounded = (amount, numerator, denominator) =>
  Number((BigInt(amount) * BigInt(numerator) + BigInt(Math.floor(denominator / 2))) / BigInt(denominator));
const ceiling = (amount, numerator, denominator) =>
  Number((BigInt(amount) * BigInt(numerator) + BigInt(denominator - 1)) / BigInt(denominator));

export function calculateScenario(s) {
  const errors = {};
  const field = (key, value, max, optional, message) => {
    const result = decimal(value, max, optional);
    if (result === null) errors[key] = message;
    return result || 0;
  };
  const amount = (key, value = s[key], optional = true) =>
    field(key, value, MAX_AMOUNT, optional, 'Enter an amount from 0 to 1 billion, with up to two decimals.');
  const rate = (key, value = s[key], max = RATE_BASE) =>
    field(key, value, max, false, 'Enter a percentage from 0 to ' + max / 100 + ', with up to two decimals.');
  const price = amount('price', s.price, false);
  const cost = amount('cost', s.cost, false);
  const purchaseTax = amount('purchaseTax');
  const credit = s.market === 'US' ? 0 : amount('credit');
  const margin = rate('margin', s.margin, 9999);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s.date) || Number.isNaN(Date.parse(s.date)) ||
    new Date(s.date).toISOString().slice(0, 10) !== s.date) errors.date = 'Enter a valid transaction date.';
  if (credit > purchaseTax) errors.credit = 'Eligible credit cannot exceed purchase tax paid.';

  let rateLines = [];
  let fixedLines = [];
  if (s.market === 'BR') {
    fixedLines = brazilLines.map(([key, label]) => ({ label, tax: amount(key, s.amounts[key]) }));
    if (!s.confirmed) errors.confirmed = 'Confirm the amounts, including any taxes that do not apply.';
  } else if (s.market === 'US') {
    rateLines = [{ label: 'State sales tax', rate: rate('rate') }, { label: 'Local sales tax', rate: rate('localRate') }];
  } else {
    const resolved = rate('rate', s.treatment === 'standard' ? standardRate(s) : s.rate);
    rateLines = [{ label: s.market === 'IN' ? 'IGST' : 'VAT', rate: resolved }];
  }
  const combinedRate = rateLines.reduce((sum, line) => sum + line.rate, 0);
  const fixedTax = fixedLines.reduce((sum, line) => sum + line.tax, 0);
  if (s.pricing === 'inclusive' && fixedTax > price) errors.price = 'The inclusive price must cover the confirmed sales taxes.';
  if (Object.keys(errors).length) return { errors };

  const inclusive = s.pricing === 'inclusive';
  const outputTax = s.market === 'BR' ? fixedTax : rounded(price, combinedRate, inclusive ? RATE_BASE + combinedRate : RATE_BASE);
  let allocated = 0;
  const lines = s.market === 'BR' ? fixedLines : rateLines.map((line, i) => {
    const tax = i === rateLines.length - 1 ? outputTax - allocated : rounded(outputTax, line.rate, combinedRate || 1);
    allocated += tax;
    return { ...line, tax };
  });
  if (s.market === 'IN' && s.supply === 'local') {
    const centralTax = rounded(outputTax, 1, 2);
    lines.splice(0, 1, { label: 'CGST', rate: combinedRate / 2, tax: centralTax }, { label: 'SGST / UTGST', rate: combinedRate / 2, tax: outputTax - centralTax });
  }
  const netSale = inclusive ? price - outputTax : price;
  const customerTotal = inclusive ? price : price + outputTax;
  const effectiveCost = cost + purchaseTax - credit;
  const contribution = netSale - effectiveCost;
  const targetNet = ceiling(effectiveCost, RATE_BASE, RATE_BASE - margin);
  const targetTotal = s.market === 'BR' ? null : targetNet + rounded(targetNet, combinedRate, RATE_BASE);
  return {
    errors, lines, netSale, customerTotal, outputTax, credit, contribution,
    cashOutlay: cost + purchaseTax, netTax: outputTax - credit,
    margin: netSale ? contribution * 100 / netSale : null, targetNet, targetTotal,
  };
}

export function marketForCountry(country) {
  const name = String(country || '').trim().toLowerCase();
  const aliases = { india: 'IN', in: 'IN', usa: 'US', us: 'US', 'united states': 'US', 'united states of america': 'US', uk: 'GB', gb: 'GB', 'united kingdom': 'GB', brazil: 'BR', brasil: 'BR', br: 'BR', uae: 'AE', ae: 'AE', 'united arab emirates': 'AE', ru: 'RU', russia: 'RU', 'russian federation': 'RU' };
  return Object.hasOwn(aliases, name) ? aliases[name] : 'IN';
}

export function stressTest(s, swing = 5) {
  if (s.market === 'BR' || Object.keys(calculateScenario(s).errors).length || ![5, 10, 15].includes(swing)) return [];
  const shifts = [-swing, 0, swing];
  const adjust = (value, shift) => (rounded(decimal(value, MAX_AMOUNT), 100 + shift, 100) / 100).toFixed(2);
  return shifts.map((priceShift) => ({
    shift: priceShift,
    cases: shifts.map((costShift) => {
      const assumptions = { ...s, price: adjust(s.price, priceShift), cost: adjust(s.cost, costShift) };
      const result = calculateScenario(assumptions);
      return { costShift, assumptions, result, meetsTarget: !Object.keys(result.errors).length &&
        result.margin !== null && result.netSale >= result.targetNet };
    }),
  }));
}

export const vehicleFuels = ['Petrol', 'Diesel', 'Petrol hybrid', 'Diesel hybrid', 'Petrol plug-in hybrid', 'Diesel plug-in hybrid', 'EV', 'Other'];
export const vehicleFiles = ['Commercial Invoice', 'Packing List', 'Export / Deregistration Certificate', 'Certificate of Origin', 'Insurance', 'Bill of Lading', 'Customs Release / OOC', 'Type Approval / Conformity', 'Other'];
export const clearanceStages = ['Awaiting shipment', 'In transit', 'Arrived', 'Entry filed', 'Examination', 'Release issued', 'Gated out'];
export const reviewStatuses = ['Pending', 'Evidence recorded', 'Not applicable'];

const defaultChecks = [
  ['identity', 'VIN/chassis, title and condition verified'],
  ['eligibility', 'Broker confirmed import eligibility and any age restrictions or exceptions'],
];
const countryChecks = {
  IN: [['rhd', 'RHD, instruments and lighting requirements reviewed'], ['cmvr', 'CMVR type approval / applicable test agency (e.g. ARAI) reviewed'], ['wmi', 'Manufacturer identification (WMI/VIN) evidence reviewed'], ['age', 'Current DGFT age and port conditions checked for this route']],
  US: [['dot', 'DOT/NHTSA route and HS-7 declaration reviewed'], ['epa', 'EPA compliance route and applicable declaration reviewed']],
  GB: [['nova', 'HMRC vehicle arrival notification (NOVA) reviewed'], ['approval', 'Vehicle approval / IVA and registration route reviewed']],
  BR: [['license', 'Siscomex licensing and used-vehicle eligibility reviewed'], ['lcvm', 'IBAMA LCVM or applicable exemption reviewed']],
  AE: [['status', 'MOIAT used vehicle status statement applicability reviewed'], ['approval', 'Local conformity and registration route reviewed']],
  RU: [['eaeu', 'EAEU conformity and applicable vehicle safety evidence reviewed'], ['controls', 'Applicable trade controls reviewed with broker']],
};
export const vehicleChecks = (market) => [...defaultChecks, ...(countryChecks[market] || [])];
export const vehicleSources = {
  IN: [['DGFT Chapter 87 policy background', 'https://content.dgft.gov.in/Website/not04_1.pdf'], ['ICEGATE current tariff enquiry', 'https://www.icegate.gov.in/Webappl/Trade-Guide-on-Imports']],
  US: [['CBP vehicle import guidance', 'https://www.help.cbp.gov/s/article/Article-1340?language=en_US']],
  GB: [['HMRC and vehicle approval', 'https://www.gov.uk/importing-vehicles-into-the-uk']],
  BR: [['IBAMA vehicle licensing', 'https://www.gov.br/ibama/pt-br/assuntos/emissoes-e-residuos/emissoes/licenca-de-importacao-para-veiculos-leves-e-pesados-motos-e-maquinas']],
  AE: [['MOIAT used vehicle status', 'https://www.moiat.gov.ae/en/services/issue-product-status-statement-for-used-imported-vehicles']],
  RU: [['EAEU tariff reference', 'https://eec.eaeunion.org/comission/department/catr/ett/']],
};

export function hsCandidate({ market, fuel, cc, assembly }) {
  if (assembly !== 'CBU') return null;
  if (fuel === 'EV') return { hs: '870380' };
  const hybrids = { 'Petrol hybrid': '870340', 'Diesel hybrid': '870350', 'Petrol plug-in hybrid': '870360', 'Diesel plug-in hybrid': '870370' };
  if (Object.hasOwn(hybrids, fuel)) return { hs: hybrids[fuel] };
  const engine = Number(cc);
  if (!/^\d{1,5}$/.test(cc) || !engine) return null;
  if (fuel === 'Petrol') {
    const hs = engine <= 1000 ? '870321' : engine <= 1500 ? '870322' : engine <= 3000 ? '870323' : '870324';
    return { hs, nationalCandidate: market === 'IN' && hs === '870324' ? '87032491' : undefined };
  }
  if (fuel === 'Diesel') return { hs: engine <= 1500 ? '870331' : engine <= 2500 ? '870332' : '870333' };
  return null;
}

export const normalizeChassis = (value) => String(value || '').trim().toUpperCase();
const date = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const DAY = 86400000;
export function vehicleAge(manufactured, imported) {
  if (!date(manufactured) || !date(imported) || manufactured > imported) return null;
  return Number(imported.slice(0, 4)) - Number(manufactured.slice(0, 4)) - (imported.slice(5) < manufactured.slice(5) ? 1 : 0);
}

export function portCountdown(freeUntil, today, gateOut) {
  if (!date(freeUntil) || !date(today)) return null;
  const closed = date(gateOut) && gateOut <= today;
  return { days: (Date.parse(freeUntil) - Date.parse(closed ? gateOut : today)) / DAY, closed };
}

export function newVehicleCase(market) {
  return { market, vin: '', make: '', model: '', fuel: 'Petrol', cc: '', condition: 'New', assembly: 'CBU', steering: 'Not set', manufactured: '',
    code: '', reference: '', shipment: '', bol: '', vessel: '', transport: 'Container', container: '', port: '',
    entry: '', filed: '', arrived: '', freeUntil: '', examined: '', release: '', gateOut: '', stage: clearanceStages[0], checks: {} };
}

export function calculateVehicleDuty(input) {
  // Currency minor units and rates in hundredths of a percentage point.
  const scaled = (value) => {
    if (!/^\d{1,10}(\.\d{1,2})?$/.test(value)) return null;
    const [whole, fraction = ''] = value.split('.');
    return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  };
  const get = (key, optional = false) => scaled(optional && !input[key] ? '0' : input[key]);
  const cost = get('cost'), freight = get('freight', true), insurance = get('insurance', true);
  const adjustment = get('otherBase', true), shared = get('otherCash', true);
  const override = input.assessable ? get('assessable') : null;
  const taxBaseOverride = input.taxBase ? get('taxBase') : null;
  const bcdRate = get('bcd'), swsRate = input.india ? get('sws') : 0n;
  const importTaxRate = get('tax'), cessRate = input.india ? get('cess') : 0n;
  if (!input.confirmed || [cost, freight, insurance, adjustment, shared, bcdRate, swsRate, importTaxRate, cessRate].includes(null)
    || (input.assessable && override === null) || (input.taxBase && taxBaseOverride === null)
    || (!input.india && taxBaseOverride === null)
    || [bcdRate, swsRate, importTaxRate, cessRate].some((rate) => rate > 100_000n)
    || [cost, freight, insurance, adjustment, shared, override, taxBaseOverride].some((amount) => amount > 100_000_000_000n)) return null;
  const cif = cost + freight + insurance;
  const assessable = override ?? cif;
  const pct = (base, rate) => (base * rate + 5000n) / 10_000n;
  const bcd = pct(assessable, bcdRate);
  const sws = pct(bcd, swsRate);
  const taxBase = taxBaseOverride ?? assessable + bcd + sws + adjustment;
  const tax = pct(taxBase, importTaxRate);
  const cess = pct(taxBase, cessRate);
  return Object.fromEntries(Object.entries({
    cif, assessable, bcd, sws, taxBase, tax, cess, landed: cif + bcd + sws + tax + cess + shared,
  }).map(([key, amount]) => [key, Number(amount)]));
}

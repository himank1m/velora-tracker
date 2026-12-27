export function journeyUrl(origin, company, id) {
  const url = new URL('/app', origin);
  url.searchParams.set('company', company);
  url.searchParams.set('atlas', id);
  return url.href;
}

export function readJourney(url) {
  const id = url.searchParams.get('atlas');
  const company = url.searchParams.get('company');
  if (url.pathname !== '/app' || !/^[A-Z0-9][A-Z0-9_-]{0,63}$/.test(id || '') ||
      !/^[a-zA-Z0-9_-]{1,100}$/.test(company || '')) return null;
  return {id,company};
}

// A scanner may return a legacy plain ID or a full QR link. Never navigate to scanner input.
export function scannedAsset(raw, origin, company) {
  const value = raw.trim();
  if (/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(value)) return value.toUpperCase();
  try {
    const url = new URL(value);
    const link = readJourney(url);
    if (url.origin === origin && link && link.company === company) return link.id;
  } catch { /* Invalid scan */ }
  return null;
}

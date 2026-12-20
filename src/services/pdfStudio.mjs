let tools;
let fontsPromise;
const INK = '#18232a';
const MUTED = '#4c5962';
const LINE = '#dbe1e4';
const validColor = (value, fallback) => /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;

export function pdfOptions(input = {}, orientation = 'portrait') {
  return {
    paper: ['a4', 'letter', 'a3'].includes(input.paper) ? input.paper : 'a4',
    orientation: ['landscape', 'portrait'].includes(input.orientation) ? input.orientation : orientation,
    style: ['editorial', 'banner', 'plain'].includes(input.style) ? input.style : 'editorial',
    density: input.density === 'compact' ? 'compact' : 'comfortable',
    accent: validColor(input.accent, '#176a59'), header: validColor(input.header, '#192c33'),
    showLogo: input.showLogo !== false, showFooter: input.showFooter !== false,
  };
}

const rgb = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
const contrast = (hex) => {
  const linear = rgb(hex).map((code) => {
    const v = code / 255;
    return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
  });
  return linear[0] * .2126 + linear[1] * .7152 + linear[2] * .0722 > .179 ? '#000000' : '#ffffff';
};

async function getFont(filename) {
  const res = await fetch(new URL(filename, new URL(import.meta.env?.BASE_URL || '/', location.href)));
  if (!res.ok) throw new Error('The PDF font could not be loaded. Please retry.');
  const bytes = new Uint8Array(await res.arrayBuffer());
  const chunks = [];
  for (let i = 0; i < bytes.length; i += 16384) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 16384)));
  return btoa(chunks.join(''));
}

function getLogo(source) {
  // Do not send report or account data to an external image host.
  if (!/^data:image\/(png|jpeg);base64,/i.test(source || '')) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    const timer = setTimeout(() => resolve(null), 3500);
    img.onload = () => { clearTimeout(timer); resolve(img.naturalWidth && img.naturalHeight ? img : null); };
    img.onerror = () => { clearTimeout(timer); resolve(null); };
    img.src = source;
  });
}

const valueText = (v) => String(v ?? '');
const safeFilename = (value) => String(value || 'velora-document').replace(/[^a-z0-9._-]+/gi, '-').replace(/^[.-]+|[.-]+$/g, '').slice(0, 110) || 'velora-document';

export async function renderPdf(model, brand = {}, preferences = {}) {
  const options = pdfOptions(preferences, model.orientation);
  tools ||= Promise.all([import('jspdf'), import('jspdf-autotable')]).catch((error) => { tools = null; throw error; });
  fontsPromise ||= Promise.all([getFont('NotoSans-Regular.ttf'), getFont('NotoSans-Bold.ttf')]).catch((error) => { fontsPromise = null; throw error; });
  const [[{ jsPDF }, { default: autoTable }], fonts, logo] = await Promise.all([tools, fontsPromise, options.showLogo ? getLogo(brand.logo) : null]);
  const doc = new jsPDF({ format: options.paper, orientation: options.orientation, unit: 'mm', compress: true, putOnlyUsedFonts: true });
  for (const [i, weight] of ['normal', 'bold'].entries()) {
    doc.addFileToVFS(weight + '.ttf', fonts[i]);
    doc.addFont(weight + '.ttf', 'NotoSans', weight);
  }
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();
  const gutter = 14;
  const right = width - gutter;
  const inner = right - gutter;
  const generated = model.generated || new Date().toLocaleDateString();
  const brandName = brand.name || 'Velora OS';
  const accent = options.style === 'plain' ? '#354047' : options.accent;
  const header = options.style === 'plain' ? '#354047' : options.header;
  const tableHeader = options.style === 'banner' ? header : accent;
  const footerSpace = options.showFooter ? 17 : 11;
  let y = 0;
  doc.setProperties({ title: model.title, author: brandName, creator: 'Velora OS', subject: model.kind || 'Workspace export' });

  function font(size, color = INK, bold = false) {
    doc.setFont('NotoSans', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.setTextColor(color);
  }
  function single(value, x, position, maxWidth, align = 'left') {
    let formatted = valueText(value);
    if (doc.getTextWidth(formatted) > maxWidth) {
      const chars = Array.from(formatted);
      while (chars.length && doc.getTextWidth(chars.join('') + '...') > maxWidth) chars.pop();
      formatted = chars.join('') + '...';
    }
    doc.text(formatted, x, position, { align });
  }
  function mark(x, top, color) {
    if (logo) {
      const scale = 10 / Math.max(logo.naturalWidth, logo.naturalHeight);
      const w = logo.naturalWidth * scale, h = logo.naturalHeight * scale;
      doc.addImage(logo, /^data:image\/jpeg/i.test(brand.logo) ? 'JPEG' : 'PNG', x + (10 - w) / 2, top + (10 - h) / 2, w, h);
    } else {
      doc.setFillColor(color);
      doc.roundedRect(x, top, 10, 10, 1, 1, 'F');
      font(13, contrast(color), true);
      doc.text('V', x + 5, top + 7, { align: 'center' });
    }
  }
  function masthead(first) {
    const banner = first && options.style === 'banner';
    if (banner) {
      doc.setFillColor(header); doc.rect(0, 0, width, 51, 'F');
    } else if (options.style !== 'plain') {
      doc.setFillColor(accent); doc.rect(gutter, 6, inner, 1, 'F');
    }
    const headingInk = banner ? contrast(header) : INK;
    if (options.showLogo) mark(gutter, 11, accent);
    const brandX = gutter + (options.showLogo ? 13 : 0);
    font(10, headingInk, true); single(brandName, brandX, 17, inner * .58);
    font(8, headingInk); single(generated, right, 17, inner * .26, 'right');
    if (first) {
      font(21, headingInk, true);
      single(model.title, gutter, 34, inner);
      font(9, banner ? headingInk : MUTED);
      single(model.reference || model.kind || '', gutter, 42, inner);
    } else {
      font(10, MUTED, true);
      single(model.title, gutter, 26, inner);
    }
  }
  function ensure(space) {
    if (y + space > height - footerSpace) { doc.addPage(); y = 34; }
  }
  function paragraph(text, size = 9) {
    font(size, MUTED);
    for (const line of doc.splitTextToSize(valueText(text), inner)) {
      ensure(5); font(size, MUTED); doc.text(line, gutter, y); y += 4.7;
    }
    y += 3;
  }
  function table(section) {
    const hasTitle = Boolean(section.title);
    ensure(hasTitle ? 22 : 16);
    if (hasTitle) {
      font(11, INK, true);
      single(section.title, gutter, y + 3, inner);
      y += 7;
    }
    const head = section.columns?.map(valueText);
    const numeric = new Set(section.numeric || []);
    const columnStyles = Object.fromEntries([...numeric].map(i => [i, { halign: 'right' }]));
    autoTable(doc, {
      startY: y, margin: { top: 33, bottom: footerSpace, left: gutter, right: gutter },
      ...(head?.length ? { head: [head] } : {}),
      body: section.rows.length ? section.rows.map(row => row.map(valueText)) : [[{ content: 'No records', colSpan: head?.length || 2 }]],
      styles: { font: 'NotoSans', fontSize: options.density === 'compact' ? 8 : 9, cellPadding: options.density === 'compact' ? 1.4 : 1.9, overflow: 'linebreak', textColor: rgb(INK), valign: 'middle' },
      headStyles: { fillColor: rgb(tableHeader), textColor: rgb(contrast(tableHeader)) },
      alternateRowStyles: { fillColor: [244, 247, 248] },
      columnStyles, rowPageBreak: 'avoid',
      didParseCell: ({ section: part, column, cell }) => {
        if (numeric.has(column.index)) cell.styles.halign = 'right';
        if (part === 'body' && section.emphasizeFirst && column.index === 0) cell.styles.fontStyle = 'bold';
      },
    });
    y = doc.lastAutoTable.finalY + 6;
  }
  y = 56;
  for (const line of model.intro || []) paragraph(line);
  for (const section of model.sections || []) {
    if (section.text !== undefined) {
      ensure(18);
      if (section.title) { font(11, INK, true); single(section.title, gutter, y, inner); y += 6; }
      paragraph(section.text);
    } else table(section);
  }
  for (const note of model.notes || []) paragraph(note, 8);
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page += 1) {
    doc.setPage(page); masthead(page === 1);
    if (!options.showFooter) continue;
    doc.setDrawColor(LINE); doc.line(gutter, height - 13, right, height - 13);
    font(8, MUTED);
    single(brandName + (model.footer ? ' | ' + model.footer : ''), gutter, height - 8, inner * .82);
    doc.text(page + ' / ' + pages, right, height - 8, { align: 'right' });
  }
  return { blob: doc.output('blob'), filename: safeFilename(model.filename) + '.pdf', pages };
}

export function reportPdfModel(title, filename, columns, rows, summary = []) {
  return {
    title, filename, kind: 'Workspace report', orientation: columns.length > 5 ? 'landscape' : 'portrait',
    sections: [
      ...(summary.length ? [{ title: 'Summary', columns: ['Measure', 'Value'], rows: summary, numeric: [1] }] : []),
      { columns: columns.map(c => c.label), rows: rows.map(row => columns.map(c => row[c.key] ?? '')),
        numeric: columns.flatMap((c, i) => /amount|salary|cost|value|profit|price|quantity|revenue|margin|freight|total|units|count|deduction|bonus/i.test(c.key) ? [i] : []) },
    ],
  };
}

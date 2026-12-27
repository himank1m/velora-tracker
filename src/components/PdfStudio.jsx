import Button from './Button';
import React, { useEffect, useRef, useState } from 'react';
import { Download, Eye, FileText, RotateCcw, X } from 'lucide-react';
import { useHaloPreference } from './HaloWorkspace';
import { pdfOptions, renderPdf } from '../services/pdfStudio.mjs';
import './pdf-studio.css';

export default function PdfStudio({ model, brand, owner, onClose }) {
  const [saved, save] = useHaloPreference(owner, 'pdf-studio-v1', {});
  const options = pdfOptions(saved, model.orientation);
  const [preview, setPreview] = useState(null);
  const [isBusy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialogRef = useRef(null);
  const activeRef = useRef(true);
  const objectUrl = useRef('');
  const busyRef = useRef(false);
  const settingsKey = JSON.stringify(options);
  const previewReady = preview?.settingsKey === settingsKey;

  useEffect(() => {
    activeRef.current = true;
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => {
      activeRef.current = false;
      dialog.close();
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    };
  }, []);

  async function prepare(shouldDownload) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      let file = previewReady ? preview : null;
      if (!file) {
        const result = await renderPdf(model, brand, options);
        if (!activeRef.current) return;
        if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
        objectUrl.current = URL.createObjectURL(result.blob);
        file = { ...result, url: objectUrl.current, settingsKey };
        setPreview(file);
      }
      if (shouldDownload) {
        const link = document.createElement('a');
        link.href = file.url;
        link.download = file.filename;
        link.click();
      }
    } catch (err) {
      if (activeRef.current) setError(err.message || 'Could not generate this PDF.');
    } finally {
      busyRef.current = false;
      if (activeRef.current) setBusy(false);
    }
  }

  const patch = (field, value) => { save({ ...saved, [field]: value }); setError(''); };
  const select = (name, key, choices) => <label className="pdf-studio-field"><span>{name}</span>
    <select value={options[key]} onChange={(e) => patch(key, e.target.value)}>
      {choices.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select></label>;
  const color = (name, key) => <label className="pdf-studio-field"><span>{name}</span><input type="color" value={options[key]} onChange={(e) => patch(key, e.target.value)} /></label>;

  return <dialog className="pdf-studio" ref={dialogRef} aria-labelledby="pdf-studio-title" onCancel={(e) => { e.preventDefault(); onClose(); }}>
    <header><div><p className="eyebrow">Document export</p><h2 id="pdf-studio-title">PDF Studio</h2><p>{model.title} / {brand.name}</p></div>
      <Button variant="icon" type="button" autoFocus aria-label="Close PDF Studio" title="Close PDF Studio" onClick={onClose}><X size={19} /></Button></header>
    <div className="pdf-studio-body">
      <fieldset disabled={isBusy}>
        <legend>Document format</legend>
        {select('Paper size', 'paper', [['a4', 'A4'], ['letter', 'US Letter'], ['a3', 'A3']])}
        {select('Orientation', 'orientation', [['portrait', 'Portrait'], ['landscape', 'Landscape']])}
        {select('Layout', 'style', [['editorial', 'Accent line'], ['banner', 'Color banner'], ['plain', 'Ink saver']])}
        {select('Spacing', 'density', [['comfortable', 'Comfortable'], ['compact', 'Compact']])}
        <div className="pdf-studio-colors">
          {options.style !== 'plain' && color('Accent color', 'accent')}
          {options.style === 'banner' && color('Banner color', 'header')}
        </div>
        <label className="pdf-studio-check"><input type="checkbox" checked={options.showLogo} onChange={(e) => patch('showLogo', e.target.checked)} /> Company mark</label>
        <label className="pdf-studio-check"><input type="checkbox" checked={options.showFooter} onChange={(e) => patch('showFooter', e.target.checked)} /> Footer and page numbers</label>
        <Button variant="secondary" type="button" onClick={() => { save({}); setError(''); }}><RotateCcw size={15} /> Reset format</Button>
      </fieldset>
      <section className="pdf-preview" aria-label="PDF preview" aria-busy={isBusy}>
        {previewReady ? <iframe src={preview.url} title="Generated PDF preview" /> :
          <div className="pdf-preview-empty"><FileText size={30} /><strong>{isBusy ? 'Rendering PDF...' : preview ? 'Format changed' : 'Preview not generated'}</strong></div>}
      </section>
    </div>
    {error && <p className="pdf-error" role="alert">{error}</p>}
    <footer><span role="status">{previewReady ? preview.pages + (preview.pages === 1 ? ' page ready' : ' pages ready') : ''}</span>
      {previewReady && <a href={preview.url} target="_blank" rel="noreferrer">Open preview in new tab</a>}
      <Button variant="secondary" type="button" disabled={isBusy} onClick={() => prepare(false)}><Eye size={16} /> Preview PDF</Button>
      <Button variant="primary" type="button" className="pdf-primary" disabled={isBusy} onClick={() => prepare(true)}><Download size={16} /> Download PDF</Button>
    </footer>
  </dialog>;
}

import React, { createContext, lazy, Suspense, useContext, useMemo, useState } from 'react';

const PdfContext = createContext(null);
const PdfStudio = lazy(() => import('./PdfStudio'));

export function usePdfExport() {
  return useContext(PdfContext);
}

export function PdfExportProvider({ brand, owner, children }) {
  const [model, setModel] = useState(null);
  const [revision, setRevision] = useState(0);
  const value = useMemo(() => (next) => {
    setModel({ ...next, generated: new Date().toLocaleDateString() });
    setRevision((n) => n + 1);
  }, []);
  return <PdfContext.Provider value={value}>
    {children}
    {model && <Suspense fallback={<div className="app-message" role="status">Opening PDF Studio...</div>}>
      <PdfStudio key={revision} model={model} brand={brand} owner={owner} onClose={() => setModel(null)} />
    </Suspense>}
  </PdfContext.Provider>;
}

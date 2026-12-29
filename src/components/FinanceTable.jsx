import React from 'react';

const numeric = new Set(['Debit','Credit','Debits','Credits','Opening','Closing','Balance','Amount','Qty','Price','Discount','Net','Rate','Tax','Total','Remaining']);

export function FinanceTable({headers, children}) {
  return <div className="table-shell" tabIndex={0}>
    <table>
      <thead><tr>{headers.map(label =>
        <th key={label} scope="col" className={numeric.has(label) ? 'numeric' : undefined}>{label}</th>
      )}</tr></thead>
      <tbody>{children}</tbody>
    </table>
  </div>;
}

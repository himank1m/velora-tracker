# TAXONOMY | Audit and implementation plan

## Repository and linked schema audit

* Inventory holds individual vehicles and grouped stock. ATLAS tracks assets and places. Neither is a service catalogue. No SKU or service master exists in the linked public, books, atlas or synchrony schemas. Introduce one reusable product and service identity without a second stock balance.
* Orders store one description, quantity and price total. Procurement stores item type, quantity, supplier, vehicle specifications and receipt IDs. The arrival RPC writes vehicle stock. Preserve legacy inputs and attach versioned determinations to these same records. Reuse existing customer and supplier keys.
* The commercial PDF in main.jsx and the posted voucher in Finance are separate. The latter already checks series, duplicates, stock, source, permissions, reversals and immutable calculations. Extend books.calculate and keep its accounting controls. Books currently posts INR only. Never relabel foreign totals as INR.
* Tax Workbench is an assumption-based planner. It and Customs Workbench share market metadata. Reuse the same currencies and government links. Separate duty lookup from domestic tax decisions. Existing country and print settings are company defaults. Branch codes come from Finance series, not unscoped location names.
* Session roles and company_memberships gate access. Existing operational data is company scoped. Restrict new branch settings, registrations, approvals and determinations behind an authenticated, scoped API. Use the existing Synchrony inbox and its action keys, plus append-only audit events.

## Sequence and acceptance gates

1. A. Add private versioned records, scoped permissions, regional settings preview and explicit confirmation. Keep current data untouched.
2. B. Add a catalogue, code hierarchy, bounded search and explained recommendations. Require evidence and explicit verification and approval.
3. C. Extend Orders and Procurement with opt-in line editing, receipt links, immutable snapshots and commercial and accounting invoice inheritance.
4. D. Resolve approved, date-effective rules on the server. Require applicable context and reject ambiguous or unsupported outcomes. Test multiple components, concessions and inclusive pricing.
5. E. Preserve original amounts, approved exchange evidence, display preferences and rounded equivalents. Guard legacy ledger units.
6. F. Expose coverage, import preview, batch review, updates, exceptions, actionable notifications and history in HALO.
7. G. Exercise disposable PostgreSQL and browser workflows, five regional scenarios, tampering, isolation, earlier modules and the production build. Ship no assumed tax rates or statutory certification. Keep company data and regional activation unchanged during tests.

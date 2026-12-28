# Velora Finance · gap analysis and delivery plan

## Audit before implementation

The comparison uses the [BUSY product catalogue](https://busy.in/busy-software-products/) and [edition comparison](https://busy.in/pricing/). Basic covers the books, billing and years. Standard expands inventory, ordering and specialist workflows. Enterprise adds branch, registration and approval capabilities. The roadmap follows dependencies across those editions. [NCERT's accounting process](https://www.ncert.nic.in/textbook/pdf/keac201.pdf) provides the double-entry and reporting baseline.

| Domain | Existing implementation inspected | Gap and integration decision |
| --- | --- | --- |
| Workspace | React 19 and Vite in src/main.jsx, HALO controls, Supabase JS, guest storage and company switching. Legacy SQL bootstrap files plus six versioned ATLAS and Synchrony migrations. | Lazy-load accounting inside Finance. Gate all accounting data by the authenticated company on the server. Keep real journals out of browser storage, AI payloads, guest backups and company snapshots. |
| Finance and Reports | finance_records contains sale summaries and transaction rows. Finance CRUD, CSV imports, payment states and margins are editable. Reports aggregates operating rows, PDFs and CSV. | No chart, balanced postings, period controls or journal register in the linked database. Keep the profit centre as operational data. Explicitly link a reviewed source when drafting a journal. Never infer opening balances, paid amounts or posting intent. |
| Sales | Quotes, customers, contacts, credit terms, orders, timeline, printable invoice and Synchrony quote lock. Text business keys coexist with UUID references. | Add typed bill headers, lines, terms, discounts and allocations on the ledger. Preserve customer and order identifiers. No automatic posting of sales forecasts. |
| Purchasing and logistics | Suppliers, requests, procurement_orders, shipment events, carrier fields, customs and freight calculators. | Link supplier invoices to actual receipts and landed costs. Calculators produce proposals. Add variance and return entries with controlled reversals. |
| Inventory | vehicles is aggregate stock. ATLAS journals serial identities, places, movements, custody, audits and deletion. Synchrony tracks holds and issue. | Add SKU, UOM, batch and cost layers, opening valuation and stock-to-ledger reconciliation. Avoid another physical location master. |
| People | HR, employees, cycles, payslips, salary history, deductions and bonuses. Payroll records have a company and employee. | Post approved aggregate salary liabilities and disbursements with protected drill-down. Keep personal salary details outside general journal data. |
| Coordination | synchrony.capture watches eight operational tables. The JWT-protected delivery function projects actions into system_notifications. AI assistant is separate. | New postings must eventually publish only confirmed facts through the existing ordered journal. Never count a summary and a posting twice. No AI posting capability. |
| Controls | Company memberships and profiles are separate. Existing finance_records has a restrictive membership boundary alongside broad member policies. Role gating in the UI is narrower. No dedicated branch table. | Use private journal tables, deny direct API access, check roles and company grants in every RPC. Review legacy member policies and dependent reads separately. Do not assume locations are accounting branches. |

## Delivery order and exit criteria

1. Establish INR books, chart and groups, continuous years, opening entries, manual journals, optional independent approvals, immutable posting, reversal, period lock, trial balance, ledger, audit and CSV. Verify database rollback, duplicate submission, permission boundaries, exact decimal arithmetic, opening and closing totals and browser journeys.
2. Expand the same journal to numbered vouchers, customer and supplier controls, sales and purchase billing, returns, order conversion, supporting documents and bill subledgers. Check invoice postings, references and variance.
3. Apply receipts and payments to bills, handle credits and advances, calculate ageing and add bank imports, explicit reconciliation, cheques and matching history. Test partial, duplicate and mismatched payments.
4. Connect ATLAS transfers, inventory and landed cost layers, FIFO and weighted average, returns, adjustments and reorder workflows. Verify quantity, value conservation and negative-stock controls.
5. Validate effective-dated Indian tax rules against current official specifications. Add GST, ITC matching, returns preparation, TDS and TCS, challans, IRN and e-way bill adapters. Require authorised credentials and sandbox acceptance before any filing claim.
6. Add fixed assets and depreciation, optional manufacturing and job work, payroll journals, branch permissions, intercompany balancing, consolidation, multiple GST registrations and approval limits. Test isolation and approvals before enabling any branch reporting.
7. Derive full statements, year closing, cash-flow classifications, comparisons, MIS, ageing actions and Radar from posted facts. Reconcile statements and ensure Synchrony closes settled actions. Add optional human-reviewed document extraction and governed sharing.
8. Run acceptance tests across all modules, restore drills, external integration tests, performance and security reviews. Verify HALO accessibility, mobile layouts, backup scope and migration upgrades.

## Stage 1 delivery report

See [Stage 2 transactions](finance-transactions.md) for subsequent changes to the register, stock and approvals.

**Status · Tested in isolated PostgreSQL and Chromium.** The linked Supabase migration and grants were verified separately. A live employee posting, statutory compliance, and production financial accuracy have not been certified. The frontend is in the workspace.

### Operator guide

1. Sign in to the target company. Select **Finance → Accounting**. A CEO or Company Manager with active Owner, Admin or Manager membership opens the first financial year. Check the proposed date before confirming. Years are consecutive 12-month intervals. The initial date cannot be moved back through the app.
2. In **Chart of accounts**, add groups or posting accounts under the appropriate classification. Each child inherits the parent's classification. Codes are permanent, unique within the company and independent of other companies. There are 22 starter groups and accounts. The initial state contains no amounts.
3. In **Financial years**, grant eligible company members access to the books. The account must already have an eligible profile and active membership. The new profile constraint accepts Finance Manager and Company Manager. Existing CEO-controlled profile updates are the promotion path. No users were promoted by the migration. A separate administrator must be available to approve a maker's work when independent approval is enabled. A sole administrator can approve a different operator's proposal.
4. In **Journals**, select a year and **New journal**. Opening entries are available only on the first day of the initial year for balance sheet accounts. Record the supporting reference and narration. Optional finance links capture a source snapshot. Review the actual source document before choosing amounts. A linked record is provenance only. No amount or exchange rate is inferred.
5. Save a balanced draft with 2–100 lines. Review before posting. Cancel incorrect proposals with a reason. A posted original can be countered once by a new reversal draft in an open year on or after the original date. The reversal has no financial effect until posted and follows the approval rules. Record any replacement as a new journal with its own reference. Previously posted originals remain visible.
6. **Trial balance** shows opening, activity and closing balances. Toggle nested group totals or select an account to drill down. **General ledger** includes running balances. The journal number opens the source snapshot and history. Initial opening amounts are included in the opening column. Opening details are available in the journal register. Trial CSV covers posting accounts. Ledger and register CSV cover the displayed page of up to 50 rows. Numeric exports use debit-positive signed balances.
7. Lock years in chronological order after posting or cancelling outstanding drafts. Reopen in reverse order with a reason. A lock prevents posting. It does not post closing transfers. All posted balances roll forward continuously. Year-end income and expense transfers currently require explicit reviewed journals.

### Backend, integration and security

Migration **20261228142014_finance_books.sql** was applied. Seven private RLS tables hold configuration, operator grants, periods, accounts, journals, lines and audit events. No direct table access is granted to browsers. The Supabase advisor reports RLS without policies by design. Existing authenticated users reach a security-invoker RPC, **public.finance_books**, which checks active membership and accounting authority in the private implementation. The internal write helper is inaccessible to the browser. Each command is committed with its audit record. A company lock protects numbering, idempotency and period changes. The database rejects imbalanced drafts and rechecks posted totals. Currency uses decimal amounts and the UI uses integer paise. No service credentials, new Edge Function or background service are involved.

**src/components/Accounting.jsx**, **accounting.css** and **src/services/books.mjs** extend the Finance route. Operational records retain their original CRUD and Synchrony workflows. Ledger figures are separate from operational profit estimates. A single finance source can back one non-cancelled original proposal, including when that original has subsequently been reversed. Source deletion leaves the journal's snapshot intact. A manual reference is unique per year while active. The chart is append-only through the API. Changing the business meaning of a code requires a replacement account.

No postings were backfilled. No new ATLAS stock issue, Synchrony delivery event, payroll mutation, invoice, tax filing, external message or AI extraction occurs from these manual journals. Do not use a manual journal to confirm physical fulfilment or collect payment. No branch column is accepted by the RPC. The current release isolates companies only. Guest mode does not support company books.

### Evidence and open acceptance criteria

| Verification | Actual result |
| --- | --- |
| Build and regressions | Production build passed. 48 Node tests passed including accounting arithmetic, grouping, CSV, ATLAS and Synchrony. HALO smoke passed five public paths and forty workspace modules, guest sign-in/out, tablet and phone. |
| PostgreSQL | Applied the migration on a legacy-role fixture. Tested profile restrictions, anonymous and member denial, grants, revocation, two companies, invalid parents, decimal precision, imbalance, idempotent retries, conflicting references, approval, source ownership, posting, cancellation, lock, reopening, reversal across years, audit immutability, rollback on forced audit failure, and running balances across 51 entries. PGlite serialises requests. This does not establish multi-connection load performance. |
| Browser | A simulated CEO session sent real app RPC requests into isolated PostgreSQL. Year setup, account creation, one-paise error, posting, trial CSV download, group roll-up, ledger drill-down, reversal and mobile overflow checks passed. |
| Linked project | Confirmed the migration version, role constraint, RLS on seven tables, authenticated RPC grant and denial of anonymous calls, direct journal access and direct internal writes. Zero configured companies and zero journals immediately after migration. |
| Brief acceptance items | 11, 12, 14, 17 and 18 tested for manual journals. 10 and 13 partially covered by ledger reconciliation and company isolation. Existing ATLAS and Synchrony tests do not verify accounting integration. Items 1–9 and financial aspects of 15–16 remain open. |

Run the tests with Node 22, Playwright Chromium and test-only @electric-sql/pglite 0.6.4 available via NODE_PATH. Use `node tests/finance-db.cjs`, then `node tests/finance-browser.cjs` against Vite preview on 127.0.0.1 port 4184. The browser harness intercepts remote requests. Run `node --test --test-concurrency=1 tests/*.test.mjs` and `tests/halo-smoke.cjs` with HALO_TEST_URL set to that preview origin.

### Remaining delivery

At the Stage 1 checkpoint, stages 2–8 were **Not Started** beyond the pre-existing systems, Stage 1 controls, register and report primitives. Start with typed vouchers and bill allocations using the same company lock and journal, then add settlements before inventory and compliance. External GST, IRN, e-way bill and messaging providers need authorisation, up-to-date official validation and tested responses. No government service is connected.

Before real financial rollout, review the legacy role policies and source links, validate multi-user approval and concurrency with real company accounts, and reconcile opening balances with reviewed source books. Include the private books schema in protected database backups along with company and profile dependencies. Restore into an isolated environment and compare journal counts, references, per-company trial balances, access grants and event history before cutover. Existing frontend exports are insufficient for database recovery. No restore drill was run.

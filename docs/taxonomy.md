# Project TAXONOMY delivery report

## Release boundary

The application and schema support reviewed classifications and server-calculated taxes in five markets. **All five are partially implemented.** No company has been enrolled automatically. No official rate schedule, exchange rate, registration, product assignment or default tax rule ships with the migration. Classification coverage starts with the products and services that an organisation has expressly registered.

The feature can be evaluated with authorised company data. A qualified reviewer must check the current legal basis, transaction circumstances and document requirements before operational use. The commercial documents are not statutory filings.

## How to use it

1. Sign in to the right company. Open **Settings → Regional & Tax Configuration**. Start with MAIN or enter a branch code that matches a Finance series. Set the market, jurisdiction, registration, regime, default framework, three currency choices and formatting. Submit, verify, preview the impact, then confirm. Use a later version of the latest configuration to change countries.
2. Open **Intelligence → Taxonomy → Classification registry**. Record the issuing authority, reference, official wording, dates and hierarchy. Import a CSV or enter codes individually. Verify evidence and approve before use.
3. In **Products & services**, create an SKU once, choose its markets and ask for suggestions. After the item is approved, use **Classify for** in each market. Enter a treatment key agreed with Finance. Approve each assignment for the relevant branch.
4. In **Tax rules**, enter the same treatment key, regime, jurisdiction, party status, supply and sourcing conditions. Specify the pricing components in calculation order and verify the official basis. Approve dated manual rates in **Exchange rates** where required.
5. In **Orders**, choose **Add classified order lines**, select the registered customer, and supply the actual transaction details. Add each vehicle, accessory, part or service by SKU. Review the server calculation before saving. **Invoice** prepares a commercial PDF. **Bill order** opens the Finance workflow.
6. In **Procurement**, choose **Add classified purchase item**. Compare the supplier code with the approved code. Request review for differences. Confirm a vehicle receipt through the usual arrival workflow. See **Tax details** on the request and stock rows. Billing the linked request or purchase order uses the approved calculation.
7. Check **Coverage**, **Exceptions**, **History** and the Synchrony inbox. Use **New version** for regulatory changes. Correct issued accounting documents through authorised Finance adjustments and reversals.

## 1. Architecture audited

The [audit and staged plan](./taxonomy-plan.md) covers the operational tables, existing tax and customs planners, invoices, Finance, authentication and Synchrony. The app had vehicle stock, ATLAS assets, customers and suppliers, with no shared SKU and service master. One company catalogue now serves both product types. It carries no independent inventory quantities. The Tax Workbench remains a scenario planner. Its market metadata and the Customs Workbench references are reused.

## 2. Database changes

[Migration 20261231034647](../supabase/migrations/20261231034647_taxonomy.sql) adds a private taxon schema with four tables. Entry holds proposals, evidence and versions. Event records actions. Issue tracks review requests. Document holds the original calculation. A scoped taxonomy RPC handles reads, decisions, preview and import. Nullable pointers extend orders, procurement requests, purchase orders and vehicles.

The migration checks the installed definitions before extending receive_procurement, books.calculate, books.transactions and synchrony.inbox. Run it after the existing procurement and Finance migrations. If an upstream function changes, review the corresponding hooks before upgrading. No historical records are recalculated or backfilled. No changes were made to hosting or storage.

## 3. Classification registry

Company, market, framework, code and version distinguish the records. Listings support prefix or exact lookup, word search, category, status, effective date, type, parent and framework filters. Open **Children** to browse an approved parent. Full-text, prefix, rule, timeline and version indexes support the queries. The UI requests 50 records and a single look-ahead row. Counts are cached for up to 20 seconds within the view and refreshed after changes. **Refresh** invalidates the view.

## 4–5. Market profiles and source evidence

| Market | Status | Implemented and exercised with test fixtures | Remaining work |
| --- | --- | --- | --- |
| India | Partially implemented | INR, HSN and SAC profiles, domestic component checks, CGST and SGST versus IGST, mixed order and posted invoice | Authoritative code and rate loading, special supply cases, return preparation, e-invoicing and filing |
| Brazil | Partially implemented | BRL available, NCM and NBS, jurisdiction and regime matching, ICMS, IBS and CBS component scenarios and effective-date transition | Legislative data, state and municipal variation, detailed tax bases, credits, transition schedules and fiscal documents |
| UAE | Partially implemented | AED available, HS and local references, VAT, zero-rated export and reverse-charge test, registration capture | Verified tariff and VAT data, assessment of import value, registration checks and production invoice validation |
| UK | Partially implemented | GBP, commodity and service records, VAT independently required, government report adapter, preserved FX across billing | Full catalogue, VAT eligibility, place-of-supply edge cases, customs measures and reporting |
| USA | Partially implemented | USD available, HTSUS and separate taxability keys, state, local, district, use, exemption and sourcing tests | Authoritative state and local feeds, nexus, address boundaries, certificate verification and filing |

**External integration is pending in each market.** No complete verified national dataset is installed. Three chapter 87 rows from the [UK government commodity dataset](https://www.api.gov.uk/dbt/uk-global-tariff-commodities/) passed the local parser and PostgreSQL validation preview. The test did not activate those rows or establish their tax treatment. The UI links to official sources, including [India’s GST lookup](https://tutorial.gst.gov.in/userguide/taxpayersdashboard/Search_HSN_SAC_Tax_Rates_manual.htm), [Brazil’s NBS references](https://www.gov.br/mdic/pt-br/assuntos/sdic/comercio-e-servicos/nbs-nomenclatura-brasileira-de-servicos/nbs-capa/) and [USITC downloads](https://hts.usitc.gov/download).

## 6–7. Automotive products and services

The catalogue offers 16 goods categories and nine service categories. Brand, model, function, attributes, keywords and description contribute to explained suggestions. The percentage measures matching terms. It is not a legal probability. Only a person can approve a proposed code and assignment. Goods and services use separate allowed frameworks. Internal service and product taxability labels are local references unless the reviewer supplies an applicable legal source. Replacing an item or code makes earlier assignments stale on the new effective date.

## 8. Sales, Orders and invoices

One existing order can contain up to 40 classified lines. The operating register retains the aggregate quantity, summary and INR reporting total. Each line preserves classification, verification, rule, source, component amounts and version. Registered parties are checked in the active company. Missing, stale or conflicting determinations block confirmation. The server recalculates and compares the reviewed context before attaching the snapshot. Billing uses the original amounts even if someone changes the submitted manual prices or tax fields. The existing Finance checks still cover party, stock, credit, delivery, duplicates, approvals and posting.

## 9. Procurement, receipts and Customs

Each request supports one SKU with a quantity, consistent with the current form. A matching linked purchase order inherits the snapshot. Conflicting supplier codes block pricing until an authorised reviewer records a decision to keep Velora’s approved classification. Use a new approved profile if Velora’s code needs correction. The supplier value is retained separately.

The existing receipt and inventory IDs act as the goods receipt record. Multiple vehicle IDs receive the same reference. Finance allocates rounded INR cents over those IDs without receiving stock twice. A classified purchase invoice supports at most 40 individual stock rows. The Customs Workbench can retrieve an approved MAIN goods code for its scenario date and country. Duties still require separate review.

## 10. Determination engine

PostgreSQL resolves the company, date, branch, market, operating registration, existing party, buyer and seller status, flow, place, counterparty location, sourcing, regime, treatment and optional special conditions. A transaction must match one effective approved rule per line. A classification by itself cannot generate a tax. The engine checks the domestic India component combination against the declared place of supply. Jurisdiction and location identifiers must use consistent spelling.

Decimal calculations cover inclusive and exclusive prices, line discounts, proportional document discounts, net and sequential compound components, reduced, zero-rated, exempt and outside-scope modes. A reverse charge is shown separately. Finance blocks automatic posting where the reverse amount is nonzero. Returns and credit adjustments use the existing limits against the original voucher. Additional charges on classified invoices require a separately reviewed line or correction.

## 11–12. Regional settings and currencies

MAIN is the company default. Every additional branch needs its own approved configuration and assignments. A proposed change shows the reviewed settings, affected counts, missing and stale profiles, missing rule coverage, incompatible regimes and a bounded set of affected SKUs. It requires confirmation against the current preview. Coverage measures approved eligible items with an effective matching assignment and code. Rule coverage is a separate initial check. It cannot guarantee a match for every future customer or transaction.

INR, BRL, AED, GBP and USD are supported independently of the selected jurisdiction. The rate is the number of base units per transaction unit. The effective start date is the manual rate date. Set an end date if the rate must expire. Each conversion records the original, base and display amounts, relevant rate identifiers, rate evidence and rounding adjustments. An unavailable optional display conversion is identified in the UI. A missing required base conversion blocks calculation.

The existing ledger and order reports use INR. Foreign sales require a separate approved direct rate to INR when the selected base is another currency. The INR equivalent is fixed when the order is confirmed. Vehicle receipts and purchase posting retain the existing INR limits. Foreign receipt accounting, FX gains or losses, revaluation and independent foreign ledgers remain outside this release.

## 13. Regulatory updates and bulk operations

Use **Bulk import, assignment and review → CSV template** in the relevant register. Keep codes as text, use ISO calendar dates and provide JSON arrays for markets and rule components. Use the previous version ID for a replacement. Approve items and codes before importing their assignments. For the UK DBT commodity report, choose UK goods codes, download the report from the official link and supply a chapter 87 prefix of at least four digits. The adapter retains upstream hierarchy references in notes. Internal parent links require a reviewed parent.

The parser limits input to 12 million characters. The server accepts 1–250 changes with a request size limit. Validation runs in a rolled-back subtransaction and reports row errors. Commit requires the matching user, company, branch, action and unchanged input within 30 minutes. Committed batches run validation again and apply atomically. Selected-page verification and approval also require preview. Exports cover one filtered page at a time. Registration settings are excluded from bulk actions. Updates are manually submitted, compared, verified and approved. There is no background regulatory synchronisation.

## 14. History

The server stores the classification, official wording, evidence, rule version and source, tax components, jurisdiction, currencies, exchange context, amounts and calculation timestamp. A posted voucher retains that snapshot. Changing the active regime, rate or code does not reprice a document. Operational status can change without replacing locked price or classification data. Use the issue log and Finance’s adjustment processes for disputes. No new amendment document type was introduced.

## 15. Synchrony

The existing inbox generates role-scoped tasks on refresh for verification, approval, upcoming or expiring changes, missing MAIN profiles, unresolved review requests and missing configuration in branches with approved activity. Notifications use stable keys, link to the relevant workspace and resolve as conditions change. There is a cap of 80 current tasks per recipient. Synchrony cannot approve records or post invoices. Validation failures appear at the point of entry. Explicit review requests persist them for follow-up.

## 16. Permissions and security

| Role | Taxonomy access |
| --- | --- |
| CEO and Company Manager | All company branches, proposals, registration, verification, approval, rejection, activation and decisions |
| Finance Manager | MAIN, catalogue, assignments, rules, FX, import, evidence verification and issue decisions |
| Inventory Manager | MAIN, catalogue and assignment proposals, imports, classified purchases and receipt details |
| Sales Executive | MAIN, classified orders, sales details, read access and requests for correction |
| Logistics Manager | MAIN, reference lookup and issue reporting |
| Guest | Regional reference only |

The RPC checks active company membership and role. Codes and SKUs are company-wide. Profiles, rules, FX and documents are scoped to branch. Only executives can work outside MAIN. The signed-in client has no direct privileges on the four private RLS tables. Operational rows store a pointer, market, branch and party ID, without the full tax registration. Sales and Inventory document views exclude registration and stored counterparty evidence. Authorised Finance documents retain their original evidence. Use reference IDs for supporting material and avoid copying sensitive data into free-text fields.

[Migration 20261231123406](../supabase/migrations/20261231123406_taxonomy_department_roles.sql) aligns the linked profile constraint with Inventory Manager and Logistics Manager. It preserves all previous labels and blocks self-assignment of both department roles on profile creation. The CEO can assign a department in **User Management**. Sign-in and User Management now use the same role list, including Sales Executive. No users were reassigned. The existing CEO update policy and company memberships remain unchanged. There is no arbitrary user-to-branch assignment or mandatory separation between maker and approver in this release.

## 17. Acceptance checks

| Scenario | Result in disposable PostgreSQL or local browser |
| --- | --- |
| A. India | Passed goods, service, domestic split, interstate treatment and posted invoice |
| B. Brazil | Passed goods, service, configured components and effective-date replacement |
| C. UAE | Passed VAT, export, registration and separately reported reverse charge |
| D. UK | Passed classification without VAT rule rejection, subsequent VAT decision and structured data preview |
| E. USA | Passed state, local, district, use, exemption and invalid sourcing cases |
| F. Inheritance | Passed four-line order, invoice posting, supplier conflict, two-vehicle receipt, PO linkage and purchase posting |
| G. Switching | Passed MAIN change from India to UK, stale activation rejection, coverage and historical retention |
| H. Currency | Passed USD conversion, GBP sale, historical INR bill and a subsequent changed rate |
| I. Integrity | Passed stale profile rejection and original posted snapshot comparison after code and rule replacement |
| J. Controls | Passed unauthorised submissions, department self-assignment denial, registration redaction, company and branch isolation, invalid frameworks and components, changed import preview, duplicate rollback, tampered totals, required policy and notification deduplication |

**Test evidence.** The Node suite passed 81 of 81 tests with no skips, including the local DBT file. The Taxonomy database and browser suites passed. The browser used the production build and routed its test requests to disposable PostgreSQL. It covered classification review and approval, order pricing, Finance inheritance, a classified purchase arrival, regional settings and a 390-pixel layout. All transaction rates, identities and codes used to simulate laws were isolated fixtures. The results test software behaviour, not statutory accuracy.

## 18–19. Regression and build

The existing Finance, transaction, Treasury and Synchrony database suites passed, as did the Synchrony inbox, procurement receipt, inventory/procurement, record IDs, transactions browser, tax planner, customs and HALO unified UI suites. The final browser run also checked a restricted Sales Executive session and 41 mobile subviews. The production Vite build passed. No runtime package was added. Git whitespace checks passed.

The linked database recorded migrations 20261231034647 and 20261231123406. Follow-up checks confirmed four protected tables, four operational links, four triggers, invoice, PO, receipt and inbox hooks, authenticated API execution, denial of anonymous execution, the extended role list and the restrictive profile creation policy. The registry, document and event tables contained zero rows at verification. Supabase security advisor counts were unchanged. Existing findings on other objects and authentication remain. No test orders or accounting entries were created in the linked project.

For repeat testing, use the existing test environment with PGlite and Playwright available. Set TAXONOMY_DBT to a local official report to include the optional import test. Run `node --test --test-concurrency=1 tests/*.test.mjs`, `node tests/taxonomy-db.cjs`, and `npm run build`. With Vite preview on 127.0.0.1 port 4184, run `node tests/taxonomy-browser.cjs`.

## 20–21. Operational limits

* Existing unclassified rows stay usable. New operational records remain optional until an authorised administrator activates **Required** in MAIN. Review legacy imports and automated sources before enabling it. Standalone manual Finance records keep their existing workflow.
* Reviewed tax inheritance applies to classified sources. Orders use whole aggregate quantities. Purchasing uses one SKU per request. The receipt workflow does not add an independent goods-received-note module. An adjustment or reversal does not itself rewrite the classified source.
* Reference lookups, declarations and uploaded evidence need human review. The engine does not independently determine an address, validate registration numbers, certify exemptions or establish tax liability. Component names available in the editor exceed those exercised in country tests.
* The country table identifies remaining work. National datasets, automated regulatory feeds, local statutory invoice certification, return generation, filing and full native-currency accounting remain pending. No market is cleared for unattended statutory use.

# Project Synchrony · Command 01

For the current notification and assignment workflow, see [Synchrony 2.0](project-synchrony-2.md).

## Using the first release

Open **Workspace → Synchrony** or select **Journey** on a quote, order, procurement request, shipment, customer, inventory or finance row. Multiple matches open a filtered Radar. The dashboard separates forecast value from confirmed order value. Neither number represents recognized revenue or cash collected.

1. Create a quote with the same brand and model used in Inventory. Selling price and purchase cost are already whole-quote amounts. Draft creates potential work. Sent is treated as probable. Accepted still requires an executive decision.
2. Open its Journey. Review availability and missing information. Under **Requirements & customer link**, select the actual active customer ID, route, terms and optional estimate. Save a reason. Match the quote customer spelling to the selected record.
3. For an unexpired accepted quote with a positive amount and quantity, review the current revision. A CEO or Company Manager can select a stock row and quantity, explicitly authorize the order, and choose **Lock sale**. A later reservation can use another matching row. A stale decision requires a refresh.
4. Review **Department readiness**. Follow a record back to its source or prepare a purchase request for outstanding demand, a linked shipment, a freight comparison or customs documentation. Inspect and submit drafts in their owning modules. These actions do not send orders to suppliers, book carriers or clear customs.
5. Record supplier status, receipt, shipment progress, payment and delivery in their source modules. A delivered order with held stock requires a final issue confirmation and receipt reference. This deducts the committed quantity. A revised quote does not rewrite a confirmed order.
6. Configure company defaults and parallel preparation rules under the Radar. Choose the trigger, department, prerequisite and instruction. Versions remain in history. Shared instructions are visible across the company, so keep confidential amounts out of them. **Manage task** records reviews and active employee assignments. Review never verifies a source fact.

## Architecture inspection

| Owner | Authoritative facts and integration |
| --- | --- |
| Quotes and Orders | Quote key is quote_id. Order key is a text ID. Existing customer fields are names. An explicit plan links a customer ID. A unique lock links the quote to the generated UUID-formatted order ID. Legacy orders remain independent unless explicitly linked by their own records. |
| Inventory and ATLAS | Inventory owns aggregate units. ATLAS owns serial identities and physical transfers. Matching brand and model suggests candidate stock. Reservations use exact stock IDs. Shipment references on ATLAS moves connect movement IDs, stages and asset groups. GPS and general ATLAS notes stay outside the journal. |
| Procurement | Requests use procurement_id and linked_order_id. Purchase orders also connect through request_id or procurement_id. Multiple requests and orders can progress independently. Supplier suggestions use observed procurement history for the model. |
| Shipment, Freight and Customs | Shipment business IDs connect to ATLAS and order IDs connect to sales. Recorded carrier, route, freight cost, ETA and clearance state inform dependencies. The two existing planners are local calculators, so their drafts remain estimates. |
| Finance | The linked database contains a transaction ledger. The existing UI expects sale summaries. Additive compatibility fields retain both formats and text references alongside UUID columns. Expenses are excluded from customer payments. The higher of the reported summary and eligible INR receipts is used to avoid double counting. Conflicting sources need review. |
| Reports, Notifications and AI COO | Reports show separately labelled figures and observed durations. The in-app department inbox shows current relevant actions. AI COO displays a deterministic explanation with references. Follow-up prompts can include the briefing through the existing assistant. No automated approval or execution endpoint is provided to AI. |

## Delivery, security and recovery

The linked database has both migrations. The local filenames match Supabase migration history.

- `20261228034353_synchrony.sql` creates the private company revision clock, ordered event journal, sale links and stock holds. Nine source triggers append events in the writing transaction. Existing records have a baseline marker. History before installation cannot be reconstructed from current rows.
- `20261228034644_synchrony_source_compatibility.sql` adds missing vehicle and finance columns without changing existing ledger amounts. Two stock checks protect externally assigned rows and prevent conflicts with Synchrony holds.
- The signed-in API is `public.synchrony_sync`. Its private implementation checks active membership and profile role. Anonymous execution and direct authenticated journal reads are denied. The four private RLS tables intentionally have no client policies. Advisor notices for these tables reflect that arrangement.
- Company and sequence identify an event. Source type and ID identify the record. A context uses the origin type and ID. Prior versions are reconstructed by replay. Journal records carry actor, time and selected facts. Baseline and service writes can lack a human actor.
- The client fetches ordered pages of up to 500 revisions, tolerates gaps from role filtering and advances its cursor only after successful reads. The refresh action and a visible-screen timer retry reads. Commands use the latest company revision and never auto-resubmit on failure. After an ambiguous network result, refresh and inspect the journal before acting.
- `src/services/synchrony.mjs` projects contexts, parallel tasks, dependencies, exceptions and aggregates from that journal. Stable task identity uses context, department and step. Review state is scoped to its inputs. A changed requirement can reopen work. Conditional tasks disappear from the active view when obsolete. Human decisions remain in the journal.
- Guest demonstration records are local to browser storage. The guest path is not a production authorization boundary or a multi-user concurrency test.

## Verification

The Node suite covers the five-unit quotation, three-unit edit, accepted versus locked states, two available units, supplier delay, cancellation, multiple purchase and shipment branches, ATLAS receipt, workflow versioning, payment reconciliation and failed-consumer retry. The isolated PostgreSQL suite exercises the actual migrations with fixture tables and simulated identities, including duplicate locks, stale commands, role restrictions, tenant boundaries, rollback, settlement, redaction and 502-event pagination. Chromium exercises the guest UI, prefilled forms, AI explanation and mobile layout. The HALO smoke test checks all 40 guest modules, public routes and guest sign-in and sign-out.

Run from the repository with Node 22, project dependencies and Playwright Chromium installed. Start the preview in another terminal after building.

```powershell
npm.cmd run build
node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 4184 --strictPort
```

```powershell
node --test --test-concurrency=1 tests/*.test.mjs
npm.cmd install --prefix "$env:TEMP/sync-tools" @electric-sql/pglite@0.6.4
$env:NODE_PATH="$env:TEMP/sync-tools/node_modules"
node tests/synchrony-db.cjs
node tests/synchrony-browser.cjs
$env:HALO_TEST_URL='http://127.0.0.1:4184'
node tests/halo-smoke.cjs
```

## Boundaries and next work

- Source capture is transactional. Evaluation and inbox presentation run on demand. There is no unattended worker, external notification delivery or persisted row for every inferred task. Initial load replays company history. Add snapshots, targeted projections and load testing before high-volume deployment.
- Configurable preparation rules extend the supplied workflows. They do not define arbitrary new transaction types or override approvals. Readiness gates advise operators. They do not prevent every direct edit in legacy source screens. Build backend dispatch and settlement policies after confirming the business rules.
- Matching uses model labels for discovery only. Stock reservations cover aggregate units for Synchrony-confirmed sales. Individual VIN allocation, partial receipt reconciliation, splitting shared freight costs and executive release of committed stock after cancellation need further work.
- Use consistent shipment references. Allow for legacy text IDs that do not fit UUID-only procurement references. Missing links remain separate. Forecast amounts use the app's INR convention. Supplier dates are taken from records. No invented freight rates or transit times are used.
- Signed-in staging with two simultaneous employees, real provider responses, ledger reconciliation and historical migration validation are outstanding. No live customer transaction was created for testing.

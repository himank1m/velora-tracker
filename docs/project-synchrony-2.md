# Synchrony 2.0

## Where to start

Open the bell from any workspace module. Filter by department, priority, unread status or required work. **Review action** opens the relevant journey and highlights the task. A source button opens the owning module when the employee has access. Reading an alert leaves the requirement open. Only low and medium recommendations can be dismissed or muted. History includes dismissed and resolved entries.

In **Synchrony**, select a category on Enterprise Radar, then select an action. Review its source, prerequisites and deadline before changing anything. Use **Manage task** to record progress. Executives can assign, change or remove an individual owner. A review can close a recommendation. Completion of a required source operation still depends on the underlying record.

## Audit and implementation plan

The [original audit and operating guide](project-synchrony.md) describes the source keys, approval procedure, reservation model and ledger compatibility. The second inspection found three gaps.

1. The existing ordered journal captured transactions atomically, but the browser calculated next steps only while Synchrony was open. Retain transaction guards, add typed changes and asset history, and share one evaluator between the workspace and delivery function.
2. The old bell opened a page of regenerated reminders alongside a separate department list. The existing system_notifications table lacked a stable action identity and personal change tracking. Extend that table, restrict access and use one shared bell and page.
3. Existing employee IDs, login IDs and company memberships were distinct. Route through active company roles and allow a personal override only for a unique active employee with a confirmed matching login. Add explicit fallback and escalation. Connect the result to Radar, source records, Reports and AI COO.

## What happens after a change

- The company revision identifies a journal entry. The evaluator classifies creations, status changes, removals, changes in quantity, payments, clearance, transfers and other recorded decisions. The journey combines event snapshots, recorded actors, source IDs and dependencies. Historical imports are baselines.
- Draft and sent quotes generate preparation work. Accepted quotes still require customer, validity, price, terms and human confirmation. Locking creates a sale. Stock, sourcing, payment, carrier and customs checks can run in parallel. Missing allocation can block shipment readiness. Preparing a draft does not dispatch a shipment.
- Inventory Manager covers stock and procurement. Logistics Manager covers shipping, freight and customs. Finance Manager covers finance. Company Manager covers sales. A missing eligible owner is flagged to executives. Overdue actions and approvals also reach executives. If nobody eligible exists, delivery waits for a membership change.
- The web app checks for changes on activity, focus, opening the bell and every 30 seconds in a visible workspace. A JWT-verified function checks the caller and requests 500-event pages through a service-only RPC. A single transaction compares the revision, date and roster before publishing for all recipients. A failed attempt leaves the cursor unchanged for retry. Stale action rows are hidden while delivery is pending.
- A company, recipient and task identify one notification. Substantive changes reset read and dismissal state. Personal edits require the latest edition. Obsolete rows close and can reopen. History shows the latest edition per task. The journal preserves source changes and assignment decisions, including transitions between delivery runs.
- The AI COO briefing cites records and a revision. Recommendations and forecasts require review. It has no approval, payment, stock issue or dispatch authority.

## Deployment and verification

Migration **20261228041730_synchrony_action_inbox.sql** was applied to the linked project. Deploy **synchrony-deliver** with both shared modules whenever the evaluator changes. Keep JWT verification enabled. Private tables have RLS enabled without client policies by design. The security advisor reports these tables. Browser access goes through scoped RPCs.

Run the Node test suite with `node --test --test-concurrency=1 tests/*.test.mjs`. The PostgreSQL fixtures in tests/synchrony-db.cjs and tests/synchrony-inbox.cjs require @electric-sql/pglite on the Node module path. Build the app and serve Vite preview on 127.0.0.1 port 4184 for synchrony-browser.cjs, synchrony-session.cjs, atlas-browser.cjs and atlas-employee.cjs. Set HALO_TEST_URL to that origin for halo-smoke.cjs. The session and employee tests intercept Supabase requests. The live checks covered the migration, grants, deployment and unauthenticated rejection. No real employee workflow was executed.

## Boundaries

- There is no unattended scheduler, external push or email delivery. Source events persist while everyone is offline. Delivery resumes at the next workspace sync. Large companies should benchmark full journal replay and inbox history before rollout.
- Guest state and legacy health and alert reminders use browser storage. Shared Synchrony actions use the database. A confirmed user email must match the employee record for personal assignment. Shared rule instructions are visible company-wide.
- Only explicitly linked transfers supply serial asset history. Aggregate reservations do not identify individual cars. Purchase orders without a dedicated editor show snapshots in the journey. Freight and customs calculator drafts remain estimates. Unlinked records cannot reliably be attributed to a sale.
- Role-filtered journeys can conservatively show a finance review when the underlying receipts are hidden. The server evaluates delivery with the complete ledger. Readiness is advisory outside the existing transaction guards. The system does not enforce dispatch gates on every external integration.

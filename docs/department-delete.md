# Delete all

Use **Delete all** beside the list you want to clear. Finish editing the current row first. Check the company, list name and count before typing `DELETE` and pressing the final button. Cancel or press Escape to leave without making changes.

The count covers every page and ignores filters, search and sort order. Clearing procurement requests leaves suppliers in place. Clearing vehicle inventory leaves ATLAS assets and locations in place. Historical references in other lists can still show earlier names or IDs.

## Who can clear each list

The CEO and Company Manager can clear all 18 lists. The following roles can also clear the indicated lists in a company where they have an active membership.

| Role | Lists |
| --- | --- |
| Inventory Manager | Inventory, Procurement requests, Suppliers |
| Logistics Manager | Shipments, Logistics partners |
| Finance Manager | Quotes, Finance → Profit center records |

Orders, Customers, the six Employees lists, Documents, ATLAS Assets and ATLAS Locations require the CEO or Company Manager. The Employees lists are Employees, Departments, Payroll, Attendance, Leave and Performance.

## Recovery and safeguards

- **ATLAS** keeps history and IDs. Open **Deleted** to restore a record. Restore parent locations before their children, then restore assets. An open movement or related audit can block a sweep. Locations with assets are protected.
- **Documents** moves the shared vault entries to **Document Vault trash**. Company managers and the CEO can restore individual files there. The files stay in storage.
- **Other lists** permanently remove the selected records. Export any records you need first. Locked sales, reserved vehicles and linked HR or payroll history can block deletion. Profit center deletion leaves posted accounting entries intact.
- A stale review or a protected row stops the operation. Refresh the list and review it again. After a network error, refresh to check the result before retrying.
- Guest changes are confined to this browser. Signed-in sweeps use one database transaction scoped to the chosen company.

## Verification

The schema change is in `supabase/migrations/20261229150046_department_bulk_delete.sql`. Tests use disposable records. The browser test intercepts external requests, including the simulated signed-in session.

- Run `node --test tests/department-delete.test.mjs` for guest and permission checks.
- With `@electric-sql/pglite` available, run `node tests/department-delete-db.cjs` and `node tests/atlas-db.cjs`.
- With `@playwright/test` and Chromium available, run `node tests/department-delete.cjs` against a local preview on port 4184 or set `HALO_TEST_URL` to its local URL.

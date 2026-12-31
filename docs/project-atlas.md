# Project ATLAS implementation and acceptance report

## First journey

Open Inventory → Open ATLAS or choose ATLAS under Supply chain. Create two active locations, optionally with a parent and coordinates. Register each serialized unit at its starting location. Create a movement, choose the origin and destination, select units and enter a reason and optional ETA. Approval is on by default. Approve, dispatch, record receipt, then choose Completed and confirm the location change. Open the asset to inspect its history. Repeat from the new site.

Guest mode uses browser storage keyed by company and saves attachment metadata only. Clearing site data removes guest journeys. Signed-in mode requires a working company membership and Supabase connection. It does not silently fall back to guest storage.

## Import assets from CSV

Open **ATLAS → Assets → Import assets** as CEO, Company Manager or Inventory Manager. Download the [template](./atlas-assets-template.csv), fill in one physical item per row, then choose **Upload CSV**. The importer accepts UTF-8 CSV files with **up to 5,000 asset rows and 5 MB per file**. The header does not count toward the row limit. Split larger files into separate batches.

Review the proposed IDs and locations before confirming. The preview, error list and asset register display 100 rows per page. Confirmation imports the whole file, including rows on other pages. Search checks the entire register. Files with unusually long custom field names may need splitting if their expanded data exceeds the request size limit.

Only **name**, **category** and **location** are required. Use an active location ID or a unique location name. The **location_id** and **location_name** headers are accepted alternatives to **location**. Use only one of these headers. The location values below are illustrative. Replace them with your own ATLAS locations.

```csv
id,name,category,location,serial,vin,purchase_date,price,custodian
TOOLS-01,"Tools, workshop",Equipment,YARD,000082,,2026-01-18,1250.50,Workshop
,Laptop,Electronics,OFFICE,000083,,,,Operations
```

* IDs are uppercased. A blank ID generates the same A-prefixed identifier as manual registration. Status defaults to Available. Use a stable ID, serial number or VIN to prevent duplicate imports. Uploading a row without any of those identifiers again creates another unit.
* Keep serial numbers and VINs as text. Use YYYY-MM-DD for purchase dates and plain nonnegative numbers for prices. Use **stock** for an optional existing Inventory ID. This links a record without changing its stock quantity. For a custom category field, add a column such as **attribute · Engine number** using the exact configured field name.
* The asset register report is accepted. Its **Since** value is ignored. Imported assets start a new journey at registration time. Existing assets are never updated. IDs, VINs and serial numbers of deleted assets remain reserved.
* Fix any reported errors and upload the corrected file. No rows are saved until confirmation. A failed batch rolls back as a unit. If the workspace has changed, refresh ATLAS and preview the file again. Guest mode requires sufficient space in the browser’s local storage. Signed-in imports use the [company journal](../supabase/migrations/20261231144550_atlas_import_assets.sql) and [large import migration](../supabase/migrations/20261231150621_atlas_large_imports.sql). The server locks one revision range and records a separate registration event for each asset.

## Vehicle stock locations

Create an active site in **ATLAS → New location**, then return to **Inventory**. The location filter and Add or Edit vehicle form use the same company's active sites. Nested sites show their parent path and ID. New stock can stay unassigned. Inactive, archived and deleted sites are excluded from new choices.

Inventory stores the ATLAS ID and readable name together in the existing vehicle location field. It resolves that ID against the current directory so a renamed site still matches the filter. Older name-only records keep their text and match a site only when its name is unique. Edit the vehicle to reassign it. Selecting a stock location does not create or move serialized ATLAS assets.

CSV imports accept a location ID or unique active name in `location_name`. A blank cell leaves the vehicle unassigned. An unknown, ambiguous or unavailable location stops the import before the first vehicle is written. Use site IDs when names repeat.

## Architecture inspection and integration decisions

- Velora is a React 19 and Vite application with workspace navigation, permissions, Spotlight, company context, document upload and CSV export coordinated in `src/main.jsx`. ATLAS is a lazy workspace module. It reuses the HALO controls and CSS variables, the existing confirmation dialog, role gate, export service and Document Vault permissions.
- Existing Supabase vehicle records represent stock quantities. A row can represent multiple units. Existing location records have names and departmental notes without the tenant-scoped hierarchy and movement reservations required here. No reliable automatic mapping from a stock quantity to physical identities was available.
- Register individual units explicitly. Existing inventory and shipment IDs are optional references. There is no automatic conversion, stock adjustment, shipment status change or legacy location rewrite. These references are informational and can become stale.
- `src/components/AtlasCenter.jsx` owns the workspace, forms, scans, evidence and reports. `src/services/atlas.mjs` rebuilds state from ordered events and performs local validation. `src/components/AtlasMap.jsx` uses a local Natural Earth outline with attribution alongside the SVG. QR and Code 128 labels load the barcode library on demand.
- The linked Supabase project already has migration `20261227165143_atlas_asset_journeys.sql`. Its local filename matches the registered version. The earlier 20261227140003 filename is the same SQL and must not be applied again. No business rows were inserted for acceptance testing in the linked database.

## Integrity and permissions

Eight private tables separate workspace revisions, places, assets, transfers, items, audits, events and tracking observations. Company-scoped keys, foreign keys and indexes enforce location, reservation and identity relationships. The event payload retains the full submitted details, including category definitions, stage decisions, custody and audit results. Actor and time come from the server. App users cannot edit or delete journal rows.

Authenticated clients call `atlas_sync` with the current company, last revision and optional command. The database checks active membership and profile role. It locks one company revision per write, rejects stale commands and reserves each unit for one open transfer. Refresh and review a conflict before resubmitting. Rejection or cancellation releases reservations. Receipt preserves the origin until confirmed completion atomically changes all reserved units and appends history. A manager can correct an unreserved location with a reason and confirmation.

| Active member role | Operations |
| --- | --- |
| CEO or Company Manager | All ATLAS operations including approvals, rejections, corrections and workflow settings |
| Inventory Manager | Manage sites, categories, assets and custody, plus operational movements, verification, audits and exceptions |
| Logistics Manager | Operational movements, verification, audits, exceptions and custody acknowledgement |
| Other roles, anonymous users or nonmembers | No ATLAS access |

Approval settings apply to new movements. There is no per-site authorization matrix or mandatory separation of requester and approver. Document access follows the existing Vault independently. RLS is enabled on all eight tables with no direct client policies. The resulting no-policy advisor findings are intentional. Restricted functions mediate access. Database administrators still control retention and backups.

## What the workspace shows

- Asset profiles support category-specific text fields, VIN and serial uniqueness, ownership, warranty, costs, employee, custody, evidence and an expandable journey. Spotlight forwards a query to the register. Keyboard scanners and manual entry work with the ID field. Camera scanning requires a supported browser and permission.
- The overview summarizes inventory and outstanding work. Locations support custom types, nesting, active, inactive and archived states, capacity and stay limits. The map groups overlapping sites. Lines connect movement endpoints and do not represent driven routes.
- Recorded location, last verification, unexpected observations and custody are separate. An audit snapshots the exact site's expected units at opening. Closing flags missing checks. Unexpected scans generate discrepancies without relocation. Audits do not freeze movement.
- Overdue arrivals, verification intervals and stay limits are evaluated while the workspace is open. Rejections, mismatches, missing checks and manual issues can also be reviewed. Timed conditions disappear when the underlying condition clears. Review events remain in history. No background notification service runs.
- Reports include the asset register, location inventory, movement history and duration, delays, verification, discrepancies, custody, journeys, activity and audit results. CSV export uses the existing download flow. Activity counts do not measure utilization hours.

## Tracking boundary

Manual entries and scans are operational. No GPS device, provider, road routing or continuous tracking feed is connected. A trusted integration can insert observations into the private observation table. The authorized `atlas_positions` reader returns the latest observations. Signed-in asset and location views poll every minute while visible. Coordinates never change recorded inventory. A synthetic observation was tested only in isolated PostgreSQL.

## Verification

| Scenario | Result and scope |
| --- | --- |
| A and B | Chromium guest flow created a port, yard and nested showroom with custom types, moved a car twice and inspected 14 journey entries. Clustered map pins and search were exercised. |
| C | Car and laptop moved together. Only the car continued. PostgreSQL replay confirmed separate final locations. |
| D | Past ETA produced two alerts. Resolving one left the other open. |
| E | Guest audit identified one expected, one verified and one unexpected unit. A Node test checked missing verification. |
| F | Isolated PostgreSQL with simulated identity and memberships exercised role denial, cross-company denial, direct journal protection and observation access. |
| G | Duplicate, stale and conflicting commands failed. Forced journal failure left both assets at origin. Successful retry moved both. This was a single-instance test, not a concurrent load test. |
| H | Production build passed. HALO smoke passed five public paths, guest sign-in and sign-out, 39 modules including Inventory, Spotlight, widget order, theme, density, focus and mobile layouts. Live sign-in, authenticated uploads and full legacy inventory CRUD remain unverified. |

32 Node tests passed. The browser workflow also exercised guest attachment metadata, custody, CSV download, reload and phone width. All 22 browser commands replayed successfully against the migration in an isolated second company alongside a separate 23-event database scenario. Hardware scans and camera capture were not tested.

### Reproduction in PowerShell

Use Node 22 with project dependencies and Playwright Chromium installed. Run the preview in a separate terminal after building. PGlite is an isolated test dependency.

```powershell
npm.cmd run build
node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 4184 --strictPort
```

```powershell
node --test --test-concurrency=1 tests/*.test.mjs
$env:HALO_TEST_URL='http://127.0.0.1:4184'
node tests/halo-smoke.cjs
$env:ATLAS_REPLAY="$env:TEMP/atlas-test-commands.json"
node tests/atlas-browser.cjs
npm.cmd install --prefix "$env:TEMP/atlas-tools" @electric-sql/pglite@0.6.4
$env:NODE_PATH="$env:TEMP/atlas-tools/node_modules"
node tests/atlas-db.cjs
```

## Recommended next steps

1. Run signed-in staging tests with two companies, separate operators, concurrent sessions, Vault uploads and a full legacy inventory regression. Confirm backup restoration and retention before operational rollout.
2. Agree on stock reconciliation and approval rules before importing physical units. Add site-specific access and independent approvals where required.
3. Benchmark realistic journal sizes. Initial sync reads full history and writes serialize per company. Introduce paged history and server snapshots before large deployments.
4. Connect a chosen tracking provider through a trusted ingestion service, validate device assignment and timestamps, and test stale readings before enabling tracking alerts.

## QR journey links

Generate and print the QR from the stable hosted Velora address. The QR encodes a link to /app with company and asset identifiers. The browser requests current history under the viewer's permissions. The link grants no access by itself. Codes printed from localhost point back to the scanning device. Guest labels are limited to the same browser and origin. Already printed ID-only codes still work inside ATLAS. Reprint them to enable direct phone links.

A phone camera can open the link. Sign in if prompted and select the indicated company if necessary. The journey appears newest first. Expand an event for details. Opening a link never records receipt or verification. In contrast, scanning inside an open audit submits a check. Code 128 still encodes the plain ID. Internal scanners accept legacy IDs and matching same-origin, same-company QR links.

The browser test decoded QR pixels, checked sign-in through guest mode, verified 16 events after subsequent updates and reload, and rejected a mismatched workspace. To repeat the decoding step, install jsqr@1.4.0 under the PGlite test prefix, set NODE_PATH as above and set $env:ATLAS_DECODE='1' before running tests/atlas-browser.cjs. Check the production Supabase OAuth redirect allowlist and test a physical phone with an authorized account on the deployed domain before printing batches.

## Employee QR view

Migration 20261227172841_atlas_employee_journey.sql adds a read-only, single-asset lookup. The linked project has this migration. Existing ATLAS roles continue to require active company membership. Employees without ATLAS access must also have an active HR record in that company whose email matches their confirmed sign-in address. HR records alone do not create logins. Keep employee emails and statuses current, especially when reassigning addresses.

This grants those employees read access to individual asset IDs they know, including recorded prices, serial numbers, references, notes, custody, actor IDs and journey details. IDs are identifiers, not secrets. Batch event lists are restricted to the scanned unit. The lookup does not grant general inventory queries, GPS readings, file downloads or movement commands. Existing Vault and tracking permissions still apply separately.

The mobile reader opens the current profile and all recorded asset events expanded. History and Asset details jump to the corresponding sections. Existing ATLAS users can open the operational workspace separately. Existing URL-based QR labels need no changes.

Run node tests/atlas-employee.cjs against the production preview for simulated employee access and denial with intercepted requests. The separate PostgreSQL tests verify scope, authorization and journal replay. Check the deployed view on a physical phone with a real employee account before rollout.

## Delete and restore

A CEO or Company Manager can open an asset or location, select **Delete asset** or **Delete location**, and confirm. ATLAS removes the record from current lists, maps, work queues and inventory reports. Existing QR links show a deleted label and the historical journey. IDs, serial numbers and VINs stay reserved. Inventory quantities and past movements are unchanged.

Finish or cancel open movements and close related audits first. Move or remove remaining assets and sub-locations before deleting a location. In **ATLAS → Deleted**, restore the parent location, then the child location, then any assets. The journal records who made each change and when.

Apply **20261228043833_atlas_reversible_deletion.sql** after the Synchrony inbox migration.

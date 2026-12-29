# HALO Command 03 · Unified experience

## Before implementation

Reviewed the frontend inventory, shared primitives, appearance service, desktop and mobile capture sets and the layout, smoke and theme harnesses. The pre-change Chromium guest run visited all 40 module landing screens at 1366 × 840 in Velora Light. Compared the existing 1440 contact sheet and individual mobile and desktop captures with live renders. The guest data is synthetic. Restricted areas require a separate authenticated fixture.

| Area | Findings before changes |
| --- | --- |
| Foundation | Layout rules in styles.css, halo.css and workspace.css specify different widths, radii, toolbar grids and component measurements. Deferred styles can still override layered rules. Unlayered system.css handles some contracts, yet leaves duplicate declarations and gaps. Seven of eight presets ship partly transparent panel and navigation colours. |
| Shell and dashboard | White dashboard title and health score disappear on a light background. The score, cards and navigation still request blur. Mobile demo label is absolutely positioned below the header. Badge protrudes from the bell. Legacy hero art rules survive under workspace layouts. The activated nav row needs space for focus. |
| Sales, inventory and procurement | Inventory and Finance show Journey buttons touching the next column. Wrapped IDs and controls can exceed table cells. Single actions take entire filter rows. Several selects say only All. Search fields depend on placeholders. Wide tables scroll with pagination and the footer can disappear. |
| Finance and reports | Mixed numeric alignment, generic table headers, cramped filter rows, right-drifting tab strip. A four-column six-metric group leaves a half row. Narrow views need local scrolling and labelled financial amounts. |
| People and collaboration | HR has a right-aligned search and two stacked full-width dropdowns on desktop. Five metrics leave a single orphan card. Several modules duplicate field and header patterns. Project column fills and payroll hover labels need contrast checks. |
| Logistics, intelligence and settings | Marketplace filter tracks exceed their panel. Workbench header geometry differs from page headers. Chart legends use series colour for text, multiple hero variants include their own gradients. Settings tabs and internal navigation differ in padding and active treatment. |
| Dialogs and access | Mixed scrims, card and drawer limits, default focus treatment, popover positioning, placeholder and disabled states. Sign-in has a useful compact hierarchy worth retaining. Card shadow, list, empty, loading and error styles vary by module. |

Automated measurements are diagnostic. In particular, interpreting CSS color(srgb …) channels as 8-bit RGB generates false positives. Inspect rendered pixels and resolve computed colours before treating a suspected contrast failure as real.

## Implemented system

- **Shared source of truth.** The existing system.css contract defines typography, spacing, input and icon measurements, focus, borders, elevation, status tones, navigation width, density and gutter behaviour. Module CSS stays in the layout cascade layer. Removed superseded toolbar grids, hover lifts, blur, dashboard photo styles and several light-only surface overrides.
- **Surface hierarchy.** The application uses surface-base, primary content uses surface-card, secondary blocks use surface-secondary, controls use surface-field and raised actions use surface-raised. Dialog content uses surface-overlay with a common shadow. The scrim deliberately dims the underlying page. Status tints, interaction feedback, charts, route maps, brand previews and marketing imagery retain their specific purpose. All eight presets now supply solid panels and navigation.
- **Type and spacing.** The existing system UI family and type scale remain. Page headings use the responsive page size, followed by section and card headings, body text, labels, metadata and tabular figures. The shared page width caps at 1728 px. Density changes section padding, grid gaps, row spacing, field gaps and metric height. Controls use 32, 40 and 48 px minimum heights, with larger targets on narrow or touch screens. The small structural controls are distinct from form actions.
- **Components.** Shared Field and PageHeader serve core records, Employees and Payroll. DateRange keeps From and Through together on procurement, shipment ETA, finance, document and report filters. A shared FinanceTable replaces two table renderers. Treasury reuses the numeric cell contract and retains its own configurable report columns. Search and filter controls have explicit names. Primary, secondary, outline, ghost/tertiary, success, destructive and icon actions share disabled, pressed, loading, focus and hover rules.
- **Shell and navigation.** Desktop sidebar and rail, topbar actions, unread indicator, popovers, drawers, tabs and mobile navigation share sizing rules. The mobile sidebar moves focus to Close, prevents interaction with content underneath and restores focus on dismissal. The existing Spotlight results now measure their content and preserve usable icon space. Loading and validation feedback share semantics and visual treatment.
- **Tables.** Wide data stays horizontally scrollable inside the table container. Core table containers are keyboard-focusable, action cells preserve table layout and button widths contribute to the column size. Numeric headings and figures use end alignment and tabular numerals. The pager stays at the visible edge during horizontal scrolling. In the old 1366 px inventory capture, a Journey button ended about 20 px beyond its cell. After fixing intrinsic widths it ended 16 px inside.
- **Performance.** No new runtime dependency, network service, image generator, data migration or business calculation. The existing lazy page boundaries remain. No blur filter is required for typical content or overlays. Movement honours the reduced-motion setting. Automated browser runs use local fixtures and sequential suites to limit memory pressure.

## Module coverage

| Group | Specific work and shared contracts |
| --- | --- |
| Command Center, Synchrony, Alerts Center, Notifications | Readable light hero and score, metric rows, header spacing, prioritised status text, bell and inbox drawer. |
| Orders, Quotes, Customers, Procurement, Inventory, ATLAS, Shipments, Timeline | Shared filter sizing, explicit options, local table scrolling and contained actions, disclosure forms, date ranges and ATLAS navigation. |
| Finance, Reports, Tax Workbench, Customs Workbench, Freight Planner, Vehicle Import Desk | Financial tables, visible date labels, workbench headings, tab groups, cash and credit summaries. The report title and filters precede Synchrony. The operational summary remains separate from the date-filtered financial totals. |
| Employees, Payroll, Projects, Communication, Knowledge Hub, Documents | Shared employee and payroll forms and headers, metric groups, field names, action columns and readable cards. |
| Portals, Ecosystem, Marketplace | Party selectors, secondary lists, modal surfaces and flexible marketplace filter columns. |
| AI COO, AIOS, Digital Twin, Time Machine, Strategic War Room | Page headings, chart text, KPI containers, Digital Twin filter names and responsive search. Visualisation-specific geometry remains local. |
| Settings, Launch Readiness, Backup & Recovery, Audit Logs, Onboarding, Product Tour, Showcase, Release Notes | Navigation, settings layouts, readiness score, content panels, typography and common controls. |
| Access and public pages | Shared action, focus, field, card and surface rules. Product imagery remains on public promotional pages. |


## Design reference

| Category | Shared rules |
| --- | --- |
| Type | System UI with Segoe UI fallback. At a 16 px root, 11 px captions, 12 px metadata, 13 px labels, 14 px body text, 16 px lead text, 18 px section headings and 22–28 px page headings. Larger values and display text use separate tokens. Weights range from 400 to 700. |
| Rhythm | The spacing scale starts at 2 and 4 px. Most layout uses 8, 12, 16, 20 and 24 px. Compact, Comfortable and Executive grid gaps are 12, 16 and 20 px on desktop. Gutters adapt from 12 px on phones up to 36 px on large screens. |
| Shell and shape | Expanded navigation is 244 px wide and the rail is 76 px. A 1 px stroke separates sections. Small tags, controls, cards and panels have 4, 8, 12 and 16 px radii. Custom outline colour and width remain configurable. |
| Icons and movement | Lucide icons share a 1.8 stroke. Default controls use 16 px glyphs, navigation uses 18 px and large actions use 20 px. Action feedback uses a 140 ms transition. Loading indicators respect reduced motion. |
| Colour and elevation | Theme foreground and muted text, subtle through strong borders, disabled text and fills, focus, hover, selection and four status tones share semantic tokens. Accent text adjusts against multiple surfaces. Selected tabs show an outline and active text. Cards use shallow elevation, overlays use a stronger shadow. |

## Responsive and accessibility checks

Desktop content keeps bounded line lengths. The shell switches to a drawer below 901 px. Toolbars wrap, related dates stay paired and the entry grid changes from four to two to one column. Mobile KPIs use two columns where space permits. On very narrow screens, the principal KPI grids collapse to one. Tables retain information density with local scrolling. The account menu and command palette have viewport limits. Select values in filters retain their original data while the default visible choices identify the field.

Keyboard focus indicators use the theme's readable accent. Inputs no longer depend solely on placeholder text in the audited toolbars. The mobile navigation exposes its state and controls, the page skeleton reports busy status, pagination announces updates and tabular figures stay aligned. Charts use ordinary foreground text for legends and keep series identifiers. The contrast test covers accent fills and the rendered dashboard heading and score, without certifying every possible text and background pair.

## Visual inspection record

Reviewed desktop contact sheets for the guest modules and inspected individual renders at larger scale. Screens reviewed in detail during the audit and refinement included Command Center, Inventory and vehicle entry, Orders, Procurement, Customers, ATLAS, Employees, Payroll, Finance, Reports, Freight Planner, Digital Twin, Ecosystem, Launch Readiness, Settings and Appearance. Also inspected the product and sign-in pages, Spotlight, the notification drawer, working capital, receivables and a mobile statement. Local browser measurements supplemented these reviews.

The cross-module comparison used Chromium at 1920, 1440, 1280, 1024, 820 and 390 px. The layout test covers 40 guest module entry screens at each width, with Velora Light at 1440 and 1280 and dark screens at the narrower sizes. It checks document overflow, table cell clipping, numeric alignment, action heights, accessible toolbar names, main panel opacity and selected dashboard contrast. The entry routes /, /demo, /showcase, /privacy and /app were also checked at 1440 and 390 px.

## Additional findings and fixes during verification

- **User Management** is restricted to the CEO and absent from guest navigation. A local CEO fixture exercised the 41st module at the same six widths. Its users table now uses the shared keyboard-accessible scroll container and column headings. Its role selectors include the person's name or email in each accessible label. The checks do not save any role changes.
- In the first 390 px drawer capture, the department and priority labels ran under the select arrows. The notifications list now sizes the filter grid to its container. On the phone the two filters on the first row and the priority and refresh controls on the second row fit. A regression check measures the selected text against the space available inside each native select.
- In Employees and Payroll, the fifth card left half a row empty on mobile. It now spans the row with a horizontal layout, and the eight tabs form two even columns. Intermediate widths use a three-card row followed by two wider cards. Hover used to look like a second selected tab. The selected item now keeps the accent outline and the hover state uses a separate fill. An empty approval queue in Payroll now explains that no cycles need action.

## Automated verification

| Check | Outcome |
| --- | --- |
| Unit tests | 51 passed. These include CSS token references, opaque preset surfaces, no background blur and existing domain logic. |
| Smoke and geometry | Five entry routes, guest sign-in and sign-out, 40 guest modules × six widths, plus the CEO-only page × six widths. Total of 246 module and width pairs. |
| Focused UI regression | Table cells, vehicle entry, Spotlight, account, report summary, theme settings, mobile focus return, notifications, six mobile landing pages and 40 mobile tab visits in eight modules. |
| Theme matrix | 8,640 rendered dashboard cases spanning eight presets, three densities, four dashboard styles, three outline modes, three line widths, five branding modes and two widths. Accent and outline samples varied within the matrix. A separate loop checked 45 workspace preference combinations. |
| Accent foreground | All 16,777,216 RGB fills passed the black or white foreground calculation. Minimum contrast was 4.5825 to 1. This check evaluates the foreground formula numerically. |
| Sign-in | New, member, existing, guest and CEO cases passed with mock authentication, including profile setup validation and recovery from a simulated error. |
| Workflow and database suites | Passed Calculator, Customer Master, Customs, Freight, Tax, Vehicle Imports, ATLAS, employee QR, Synchrony session and inbox, Accounting, Transactions and Treasury checks. These used guest records, mocked requests and local PostgreSQL fixtures. No live tenant was updated. |

**Screen-level follow-up.** The final review included the light and dark mobile layouts, the restricted User Management screen at desktop and phone sizes, the mobile payroll and HR tabs, ATLAS assets and reports, AI COO performance, Settings, notification filters and the finance guest access message. The role field on the phone originally collapsed to its arrow. The revised table retains the intrinsic width of the field, and the owner test measures option text and scrolls the field into view. Payroll was rechecked at all six widths after the approval empty state was added. The tab hover, notification labels and keyboard checks ran again after their respective fixes.

**Production build.** npm run build passed. The main entry chunk was 486.86 kB minified and 129.89 kB compressed with gzip. No new package or separate design framework was added. Local build timings include CSS processing. Production rendering speed needs separate measurement.

## Remaining limitations and visual risks

- No unresolved page-wide overflow, table-cell intrusion or clipping of the tested default notification choices was reproduced in the final targeted checks. Dense records still need a horizontal scroll inside their own panel. On small screens the navigation breadcrumb and long company names can end in an ellipsis. A native select can still shorten unusually long user-entered option text.
- The 246 checks cover module entry screens. Keyboard and workflow tests cover selected deeper paths, including the 40 mobile tab visits. The campaign did not inspect every combination of permissions, long production records, chart labels, translated content, dialog state, PDF and print layout. The theme combinations were exercised on the dashboard, separately from the cross-module sweep.
- The review used local Chromium, synthetic accounts and browser viewport emulation. Physical devices, Safari, Firefox, screen readers and production multi-account load remain unverified. The credentialed load suite was excluded. No CPU or RAM benchmark for a live tenant was performed. The browser test runs were staged to limit memory pressure on the development machine.

## Repeatable checks

The rendered layout and interaction checks are in [presentation-layout.cjs](../tests/presentation-layout.cjs) and [halo-unified.cjs](../tests/halo-unified.cjs). Set HALO_TEST_URL to a local app preview for both. The layout test prints the temporary screenshot directory. HALO_PROOF enables additional captures in the interaction, treasury and sign-in suites. The [sign-in fixture](../tests/first-sign-in.cjs) uses a separate local Vite instance with dummy configuration. The [theme matrix](../tests/theme-matrix.cjs) runs against the development server because it needs the appearance source module.

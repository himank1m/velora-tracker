# Project HALO

## Architecture

Velora OS uses React and Vite. Public URLs enter through the path gate in
`src/main.jsx`; signed-in modules are selected by the existing role-filtered
page switch. Server Control Center remains inside Settings. HALO does not
introduce a second router, permission model, data provider or database migration.

## Interface

The shared shell keeps navigation separate from each module's business state.
The rail supports compact, grouped and mobile drawer views. Spotlight uses the
existing permission-filtered record index and includes every allowed module.
Both Ctrl/Cmd+K and the previous Ctrl/Cmd+Space shortcut open it. Focus mode
removes the rail while preserving Spotlight, notifications where allowed, AI,
and account controls.

`src/halo.css` consumes the existing theme engine's color variables and defines
surface, radius, spacing and row-height tokens. The graphite, light and neutral
presets share those rules with custom workspace accents. Density and appearance
use the existing settings store. Focus mode is local per user; dashboard order
is local per user and company. Clearing browser storage resets these preferences.
Section ordering does not alter metrics or record ordering.

The named business modules retain their original forms and workflows. The
production build now emits separate chunks for 13 module entry points. React,
charts and Supabase still have shared vendor bundles; route splitting does not
make the initial chart library free. There are no new runtime dependencies.

## Local validation

1. Run `npm run build`.
2. Start `npm run preview -- --port 4182`.
3. In PowerShell, set `$env:HALO_TEST_URL='http://127.0.0.1:4182'`.
4. Run `node tests/halo-smoke.cjs` with the project's Playwright Chromium installed.

The test uses a new browser context and blocks external requests. It visits
public paths and guest-visible modules, checks the palette, rail, theme and
density selectors, dashboard ordering, focus persistence, mobile navigation,
overflow and sign-out. It fails on uncaught browser errors. It is not a
replacement for authenticated staging tests with real role policies, uploads,
AI functions, database writes or native packages. The frontend is JSX and has
no configured TypeScript checking script.

## Design System 2.0 (Command 02)

The visual source of truth is [system.css](../src/system.css). The 20 layout
stylesheets, including lazy module styles, use the named CSS layer
`layout`. Unlayered shared control contracts therefore work regardless of
module load order. Keep page grids, breakpoints and component positioning
in that layer. Extend the shared contract for a new control family. Avoid
page-specific overrides and specificity escalation.

### Audit and migration

The pre-migration scan found 71 font-size values, 21 weights, 30 radius
values, 124 padding combinations, 33 gaps and 38 shadow values. The old
HALO and workspace rules selected different title sizes and font families.
Some module buttons fell through to browser defaults. Fixed dark fills
behind tabs and analytics rows reduced legibility on light backgrounds.
Workforce and payroll had duplicate metric and status implementations.

All public routes and the 39 internal views use the shared entry styles.
The desktop and mobile contact sheets cover the guest-visible subset only.
Role administration, persisted user customisations and real tenant data
require authenticated checks.

### Usage

- Use the system UI stack for script fallback and tabular numbers. The
  caption, meta, label, body, lead, section, title and value roles map to
  11, 12, 13, 14, 16, 18, 20 and 24 CSS pixels at default zoom. Page,
  headline, display and hero are fluid with maxima of 28, 34, 48 and 64.
  Weights are 400, 500, 600 and 700. Use title, dense, body and prose
  leading with tight or label tracking as appropriate.
- Use the 4px spacing grid. The 2px step separates tightly related items.
  The gutter, content maximum, HALO spacing and row variables account for
  screen size and density. Small, control, card and panel corners use
  4, 8, 12 and 16px. Reserve fully rounded shapes for indicators, avatars
  and progress tracks. The user’s outline colour and width take priority
  for surfaces. Fields and focus rings remain independent.
- Use [Button](../src/components/Button.jsx) for actions. Choose primary
  for submission, secondary for standard operations, outline for alternate
  access, ghost for low-emphasis actions, destructive for removal, success
  for explicit positive confirmation and icon for named compact commands.
  Use sm for rows, md for normal actions and lg for access. Minimum heights
  are 32, 40 and 48px with a touch minimum of 44px. Text can wrap. Provide
  aria-label for icons, type="button" for non-submit actions inside forms
  and loading from the existing pending state. Keep native form semantics.
- Keep nav groups, tabs, selectable records, chart nodes, backdrops and
  result rows as structural buttons. These need their own hit geometry,
  selected states or multi-line content. Reuse common focus and icon rules.
  Use WorkspacePrimitives for shared workforce metrics and status pills.
- Use numeric on corresponding table headers and cells. Keep wide data
  grids in local scrolling wrappers. Use theme tokens for surfaces, text,
  accent and semantic feedback. Chart geometry, masks, progress and brand
  artwork can retain intrinsic dimensions. PDF formatting is independent.
- Elevation is reserved for cards and overlays. Use the named stacking
  levels for sticky headers, popovers, drawers, scrims, floating controls,
  assistants, dialogs, palettes, confirmations and blocking UI. Preserve
  reduced motion and keyboard focus return.

### Regression checks

Run `node --test --test-concurrency=1 tests/*.test.mjs` for business rules
and token checks. Build and preview on 127.0.0.1 port 4184. Set HALO_TEST_URL
to that origin and run `node tests/halo-smoke.cjs`, then
`node tests/presentation-layout.cjs`. The latter prints a temporary directory
for contact sheets, checks document overflow, named actions and minimum
heights and exercises six widths. Run the five *-browser.cjs tests serially
against the same preview. Use [first-sign-in.md](first-sign-in.md) for
the isolated setup fixture. These checks do not certify assistive technology,
real uploads, tenant permissions or all custom theme combinations.

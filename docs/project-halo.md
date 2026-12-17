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

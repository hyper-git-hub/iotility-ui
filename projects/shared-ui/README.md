# @iotility/shared-ui

The design system every IoTility app uses: FleetPoint, Twinscape and the IoTility shell. If two apps
need the same piece of UI, it lives here once, so the apps look and behave alike.

## Where things go

| Layer | Holds | Rule |
| --- | --- | --- |
| `shared-ui/src/styles` | Tokens (`theme.css`), controls, shared classes, motion | Apps use tokens: no hard-coded colours, radii or z-indexes |
| `shared-ui/src/lib` | Generic components (`ui-*`, `shared-*`) | No HttpClient, no app stores, no routes, no business terms: data comes in through inputs, outputs and slots |
| `<app>/src/app/shared` | Domain components (fleet map, trip replay, floor plan, camera feed) and the app's API services | Anything without domain imports, or needed by a second app, moves to shared-ui |
| `<app>/src/app/pages` | Pages built from the pieces above | Follow the page patterns below |

`npm run lint:boundaries` checks the import rules: shared-ui never imports app code or HttpClient, apps
never import each other, apps use `@iotility/shared-ui` (not a path into its source), and the `ui-` and
`shared-` selector prefixes are reserved for shared-ui.

Changes here reach every app. Keep them additive (new inputs, new components): when one remote is
deployed on its own it runs against the host's copy of shared-ui.

## Page patterns

**Every page starts with `ui-page-header`.**

```html
<ui-page-header title="Vehicles">
  <p page-subtitle>{{ total() }} vehicles · {{ online() }} online</p>
  <button page-actions type="button" class="ui-btn ui-btn-secondary">Export</button>
  <button page-actions type="button" class="ui-btn ui-btn-primary">Add vehicle</button>
  <div page-context>…filters or pickers the page is scoped by…</div>
</ui-page-header>
```

- The breadcrumb is built from the URL by the app's `PAGE_TRAIL` (provided once on the app layout).
  FleetPoint builds it from its sidebar menu; a detail page gets "Section › Record" with no extra code.
  Pass `[breadcrumbs]` only for a trail the URL cannot tell.
- `subtitle` for plain text, `[page-subtitle]` for one with bindings or skeletons.
- `[page-title-extra]`: a status chip next to the title. `[page-actions]`: at most one
  `ui-btn-primary` (the main create action); the rest are `ui-btn-secondary` or `ui-btn-ghost`.
- It draws as a white band across the content area in every app (`variant="inline"` opts out).
  Pages pad themselves with `--page-pad-x/-top/-bottom` (or `.ui-page`); an app whose pages are
  padded sets `--page-bleed-x/-top` on its layout so the band reaches past that padding (FleetPoint).

**Lists.** A full-page list is `shared-data-table`. Clicking a row opens the record: its detail page
when it has one, otherwise a `ui-drawer` with the details. Edit and delete live in the row's actions
menu and in the drawer's footer. Inside a drawer, the header is `.ui-drawer-title` (name, one line,
status chip) and the details are a `<dl class="ui-facts">`.

**Forms.** Create and edit open in `ui-modal` (a step wizard marks its step rail with `data-wizard`);
deleting asks for confirmation first.

**States.** Loading shows skeletons in the shape of the content (`ui-skeleton`, the table and
stat-card skeletons, `[loading]` on `ui-stat-card`). An empty result shows `.ui-empty`.

**Figures.** Summary numbers are `ui-stat-card`s. Use a tone only when colour means something
(status, severity); counts and totals are `neutral`. A card can link to its filtered page (`link`).

## Components

| Selector | Use |
| --- | --- |
| `ui-page-header` | Page title, breadcrumb, subtitle, actions, context row |
| `ui-drawer` | Side sheet for a record's details (`[drawer-header]`, body, `[drawer-footer]`) |
| `ui-modal` | Dialog for forms (`[modal-header]`, body, `[modal-footer]`) |
| `ui-stat-card` | Summary figure with label, icon, tone, unit, sub line, optional link |
| `ui-segmented` | Small set of mutually exclusive views (period, layer, list/map) |
| `ui-switch` | On/off setting |
| `ui-toaster` + `Toaster` | Toasts; place `<ui-toaster />` once in the app layout, call `toaster.success(…)` |
| `shared-data-table`, `shared-data-table-pagination` | Full-page lists |
| `shared-dropdown`, `shared-input`, `shared-date-time-picker`, `shared-filter-bar` | Form controls |
| `shared-status-badge`, `[tooltip]`, `ui-skeleton`, charts, `shared-export-menu` | Display |

Motion helpers: `lingerWhileClosing` keeps a drawer's or modal's content on screen while it animates
shut; `[uiCountUp]` counts a number to its new value.

## Shared classes (`styles/components.css`)

| Class | Use |
| --- | --- |
| `ui-btn` + `ui-btn-primary` / `-secondary` / `-ghost` / `-danger`, `ui-btn-sm` | Buttons |
| `ui-icon-btn` | Icon-only button |
| `ui-card`, `ui-card-head`, `ui-card-title`, `ui-card-sub` | A surface and its header row |
| `ui-eyebrow` | Small uppercase label |
| `ui-drawer-title` | A drawer's header text: `h2`, `p`, chips |
| `ui-facts` | `<dl>` of label/value rows for record details |
| `ui-field`, `ui-hint`, `ui-error` | Form field label and messages (controls are `.ui-control`) |
| `ui-chip[data-tone]` | Small status label |
| `ui-empty` | Empty state |
| `ui-page` | Page frame (max width and the `--page-pad-*` padding) |
| `ui-stagger`, `ui-leave-fade`, `ui-leave-collapse` | Entrance and exit motion |

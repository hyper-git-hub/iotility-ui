# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm start                       # all three dev servers: host :4200, fleetpoint :4201, twinscape :4202
ng serve <iotility|fleetpoint|twinscape>   # one app (remotes must be up for the host to load them)
npm run build                   # production build: fleetpoint → twinscape → host, into dist/<app>/browser
ng build <app> --configuration development # faster single-app compile, the quickest full type check
npm run lint:boundaries         # the only linter: micro-frontend import rules (see below)
```

Tests (Karma + Jasmine). Only Twinscape has specs: iotility and fleetpoint generate no tests (`skipTests` in
`angular.json`). Run one spec file headless:

```bash
npx ng test twinscape --watch=false --browsers=ChromeHeadless --include='**/floor-map.viewport.spec.ts'
```

Generators. Their outputs are committed, so rerun the generator instead of editing the output:
- `npm run icons:twinscape`: writes `projects/twinscape/src/app/shared/ui/icons.ts` from Phosphor. To add an
  icon, add it to `MAP` in `projects/twinscape/scripts/build-icons.mjs`, then rerun. Never hand-edit `icons.ts`.
- `npm run build:map-styles`: builds FleetPoint's light and dark basemap styles from `scripts/map-styles/liberty-base.json`.
- `node scripts/fleet-car/build.mjs projects/fleetpoint/public/assets/trip-vehicles/car.glb`: the 3D trip-replay car.

No ESLint or Prettier is installed. Follow the Prettier settings in `package.json` by hand: 100-column lines,
single quotes, and the `angular` parser for HTML.

## Architecture

An Angular 20 workspace of micro-frontends wired together with Native Federation (`@angular-architects/native-federation-v4`).

**Host and remotes.** `iotility` is the host shell: auth with MFA, layout, home, users, settings, billing and
help. `fleetpoint` and `twinscape` are remotes. Each remote's `federation.config.mjs` exposes only `./Routes`
(its `app.routes.ts`), and the host mounts them lazily at `/fleetpoint` and `/twinscape` behind `authGuard`
(`projects/iotility/src/app/app.routes.ts`). The host reads remote URLs from
`projects/iotility/public/federation.manifest.json`, which lists localhost ports. CI rewrites them to
`/fleetpoint/` and `/twinscape/` subpaths and deploys everything as one Azure Web App. A push to the `qpmc`
branch deploys (`.github/workflows/`). `shared/federation.ts` in the host waits for remotes that are still
compiling and retries a route whose remote came up late.

**Root providers come from the host.** A remote's `app.config.ts` is used only when the remote runs standalone.
Inside the portal, only its routes are loaded, so it runs on the host's root injector. In practice that means
`HttpClient` with the host's `apiInterceptor` (`projects/iotility/src/app/shared/interceptors/api.interceptor.ts`). That
interceptor adds the `Authorization` token and platform headers. It also retries transient GET failures, logs the
user out on 401 and 403, and normalizes every error so pages can show `error.error.message`. It only touches
requests whose URL starts with one of the host environment's `apiBaseUrl`, `userMsBaseUrl` or `fleetBaseUrl`.

**shared-ui is source, not a built library.** `@iotility/shared-ui` is a tsconfig path alias to
`projects/shared-ui/src/public-api.ts`, and it has no entry in `angular.json`. At runtime federation shares it
like any other package, so all apps run on the host's copy. A remote deployed on its own therefore runs against
whatever shared-ui the host shipped. Keep shared-ui changes additive (new inputs, new components), and export
new pieces from `public-api.ts`. `projects/shared-ui/README.md` is the design-system guide. Read it before
building UI. It covers the page patterns (`ui-page-header` on every page, `shared-data-table` lists, `ui-drawer`
details, `ui-modal` forms, skeleton loading states), the component and class catalogue, and the rule against
hard-coded colours, radii or z-indexes (use the tokens in `styles/theme.css`).

**Boundaries** (`scripts/check-boundaries.mjs`; accepted exceptions sit in its `ALLOWED` map):
1. shared-ui imports no app code and never uses `HttpClient`. Data access belongs to the apps.
2. Apps never import each other. Shared code moves into shared-ui.
3. Apps import `@iotility/shared-ui`, never a relative path into its source. Stylesheets are the exception.
4. The `ui-` and `shared-` selector prefixes are reserved for shared-ui. Twinscape's own reusable components use `ts-`.

**Talking across apps** happens without imports:
- The session lives in localStorage through shared-ui's `secureStorage`, which encrypts `token`,
  `userMS-token`, `user`, `menuaccess` and `roleAccess`. The host writes it at login and the remotes read it.
- Remotes signal the host with window `CustomEvent`s, which the host handles in `projects/iotility/src/app/app.ts`.
  `iotility:logout` logs the user out. `iotility:feedback-dialog` opens the host's confirm dialog: the host
  sets `detail.handled = true` and answers through `detail.respond()`. A remote running standalone has no host to
  answer, so senders fall back to `window.confirm` (see `projects/twinscape/src/app/shared/host/return-to-host.ts`).

**Shared versus bundled dependencies.** `shareAll` makes every dependency a strict-version singleton. Heavy
libraries are listed under `skip` in each `federation.config.mjs` (MapLibre, ECharts, deck.gl, pdfjs), so the
app that uses them bundles them and loads them lazily. FleetPoint also skips `firebase/app` and
`firebase/database`, because sharing them splits Firebase's registry; the comment in its config explains why.
When you add a heavy library that only one app uses, add it to that app's `skip` list.

**Assets resolve against the host's origin.** Remote code runs on the host's page, so FleetPoint assets are
referenced as `assets/fleetpoint/...`. For each app that serves them, `angular.json` copies
`projects/fleetpoint/public/assets`, the RTL-text plugin and the pdfjs worker (`assets/twinscape/pdf`) into its
build. A new asset source or vendor file needs adding to the asset globs of every app that serves it, and to the
`test` target too if specs load it.

**Dev-server plumbing.** `npm start` first runs `scripts/watch-shared-ui.mjs`, which patches Native Federation
in `node_modules` so that shared-ui template and style changes trigger rebuilds. `npm install` undoes the patch,
and the next `npm start` puts it back. The host's `shared/dev-reload.ts` reloads the page when a remote or
shared-ui rebuilds.

### Per-app notes

- **Environments:** `iotility` and `fleetpoint` swap `src/environments/environment.ts` for `environment.production.ts`
  in production builds. `twinscape` has no environment files.
- **FleetPoint:** API access lives in `shared/services/*-api.service.ts`. Maps use MapLibre with deck.gl
  overlays (3D vehicles in trip replay). Live data comes over SignalR, SSE and the Firebase realtime database.
- **Twinscape** has no backend yet. Each vertical keeps its data in a signal store seeded from local seed files.
  Buildings live in `pages/buildings/workspace/sb-*` (`sb-store.ts`, `sb.seed.ts`, `sb.model.ts`) and indoor
  assets in `pages/assets/workspace/at-*`. Routes take the form `vertical/<buildings|assets>/:site/...`, guarded
  by `workspaceScopeGuard`. The specs cover pure geometry and logic (floor-map projection, viewport and layout;
  plan walls).

### Code conventions in use

- Standalone components only (no NgModules), signal `input()` and `output()`, and `@if`/`@for` control flow.
  Twinscape components are almost all `OnPush`.
- File names drop the `.component` suffix: `home-page.ts`, `home-page.html`, `home-page.css`.
- TypeScript runs with `strict` and `strictTemplates`, plus `noPropertyAccessFromIndexSignature`.
- Production budgets fail the build when one component's CSS passes 68 kB, or the initial bundle passes 1 MB.

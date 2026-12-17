#!/usr/bin/env node
/**
 * Keeps the micro-frontend layers apart (npm run lint:boundaries):
 *
 *   1. shared-ui imports no app code and makes no HTTP calls (no HttpClient): it is UI only.
 *   2. An app never imports another app's code; shared code goes through @iotility/shared-ui.
 *   3. Apps import shared-ui as @iotility/shared-ui, not by a relative path into its source
 *      (stylesheets are the exception: they @import shared-ui's styles by path).
 *   4. The `ui-` and `shared-` selector prefixes belong to shared-ui. An app component with one
 *      would be a second copy of a shared component.
 *
 * Exits 1 and lists every violation. Known, accepted exceptions are listed in ALLOWED below.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const PROJECTS = join(ROOT, 'projects');
const APPS = ['iotility', 'fleetpoint', 'twinscape'];

/** file (repo-relative, forward slashes) → import specifier allowed despite the rules. */
const ALLOWED = {
  // FleetPoint reads the host's API base URLs; move them to a shared config to drop this.
  'projects/fleetpoint/src/app/shared/services/profile-api.service.ts': ['../../../../../iotility/src/environments/environment'],
};

const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? (entry.name === 'node_modules' ? [] : walk(join(dir, entry.name))) : [join(dir, entry.name)],
  );
const repoPath = (file) => relative(ROOT, file).split(sep).join('/');
const projectOf = (file) => repoPath(file).split('/')[1];

const violations = [];
const report = (file, message) => violations.push(`${repoPath(file)}: ${message}`);

for (const file of walk(PROJECTS).filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'))) {
  const source = readFileSync(file, 'utf8');
  const owner = projectOf(file);
  const allowed = ALLOWED[repoPath(file)] ?? [];

  for (const [, specifier] of source.matchAll(/(?:import|export)[^'"]*?from\s+['"]([^'"]+)['"]/g)) {
    if (allowed.includes(specifier)) continue;
    if (specifier.startsWith('.')) {
      const target = projectOf(join(file, '..', specifier));
      if (target !== owner) {
        report(
          file,
          target === 'shared-ui'
            ? `imports shared-ui by path ('${specifier}'); use '@iotility/shared-ui'`
            : `imports ${target} code ('${specifier}'); apps must not depend on each other`,
        );
      }
    }
    if (owner === 'shared-ui' && specifier === '@iotility/shared-ui') {
      report(file, "imports '@iotility/shared-ui' from inside shared-ui; use a relative path");
    }
  }

  if (owner === 'shared-ui' && /\bHttpClient\b/.test(source)) {
    report(file, 'uses HttpClient; shared-ui is UI only, data access belongs to the apps');
  }

  if (APPS.includes(owner)) {
    for (const [, selector] of source.matchAll(/selector:\s*['"]([^'"]+)['"]/g)) {
      if (/^(ui|shared)-/.test(selector)) {
        report(file, `component selector '${selector}' uses a shared-ui prefix; reuse the shared component or rename it`);
      }
    }
  }
}

if (violations.length) {
  console.error(`Boundary check failed (${violations.length}):\n  ${violations.join('\n  ')}`);
  process.exit(1);
}
console.log('Boundary check passed.');

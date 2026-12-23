#!/usr/bin/env node
/**
 * Makes the dev servers pick up every shared-ui change (runs before `npm start`).
 *
 * Native Federation watches an app's whole folder, but only the TypeScript files of a shared
 * library, so a style or template change in shared-ui kept its old version until a restart. It has
 * no setting for this, so this adds the library's folder to its watcher, in node_modules. Safe to
 * run again: it does nothing once the line is there. Remove it when the package does this itself.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const FILE = new URL(
  '../node_modules/@angular-architects/native-federation-v4/src/builders/build/builder.js',
  import.meta.url,
);
const ANCHOR =
  'nfWatcher.addPaths(path.dirname(path.resolve(context.workspaceRoot, federationTsConfig)));';
const ADDED =
  'nfWatcher.addPaths(Object.keys(normalized.config.sharedMappings).map(entry => path.dirname(entry)));';

try {
  const source = readFileSync(FILE, 'utf8');
  if (!source.includes(ADDED)) {
    if (!source.includes(ANCHOR)) throw new Error('the package has changed');
    writeFileSync(FILE, source.replace(ANCHOR, `${ANCHOR}\n        ${ADDED}`));
    console.log('Dev servers now watch all of shared-ui.');
  }
} catch (error) {
  // Never block the apps from starting over this.
  console.warn(`shared-ui style and template changes may need a restart: ${error.message}`);
}

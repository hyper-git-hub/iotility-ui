import { initFederation, loadRemoteModule } from '@angular-architects/native-federation-v4';

export const FEDERATION_MANIFEST_URL = 'federation.manifest.json';

const remoteReadyAttempts = 40;
const remoteReadyDelayMs = 300;

const delay = (milliseconds: number) =>
  new Promise<void>((resolve) => globalThis.setTimeout(resolve, milliseconds));

export async function readFederationManifest(): Promise<Record<string, string>> {
  const response = await fetch(FEDERATION_MANIFEST_URL, { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(`Could not load ${FEDERATION_MANIFEST_URL}: HTTP ${response.status}`);
  }
  return (await response.json()) as Record<string, string>;
}

async function waitForRemote(
  remoteName: string,
  remoteEntryUrl: string,
  attempts = remoteReadyAttempts,
): Promise<void> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetch(remoteEntryUrl, { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      await response.clone().json();
      return;
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await delay(remoteReadyDelayMs);
    }
  }

  throw new Error(`Federation remote '${remoteName}' was not ready at ${remoteEntryUrl}.`, {
    cause: lastError,
  });
}

/**
 * Gives remotes that are still compiling their remoteEntry time to answer, then reports the ones
 * that never did. The manifest itself stays intact: `initFederation` maps shared dependencies for
 * every entry it is given, and skips a remote it cannot fetch on its own (strict remoteEntry is
 * off), so one unavailable app can no longer take the host's own chunks down with it.
 */
export async function waitUntilRemotesReady(remotes: Record<string, string>): Promise<void> {
  const entries = Object.entries(remotes);
  const results = await Promise.allSettled(
    entries.map(([remoteName, remoteEntryUrl]) => waitForRemote(remoteName, remoteEntryUrl)),
  );
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      console.error(`Remote '${entries[index][0]}' stayed unavailable.`, result.reason);
    }
  });
}

/** Readiness probe first, then one `initFederation` call covering the whole manifest. */
export async function initFederationWithReadiness(): Promise<void> {
  const remotes = await readFederationManifest();
  await waitUntilRemotesReady(remotes);
  await initFederation(remotes);
}

/**
 * Loads an exposed module from a remote. When the remote was missing while the app booted — it
 * came up late, or init was skipped — wait for it, re-run init and retry once, so the route heals
 * instead of failing with "Remote '…' is not initialized" until the next reload.
 */
export async function loadFederatedModule<T>(remoteName: string, exposedModule: string): Promise<T> {
  try {
    return await loadRemoteModule<T>(remoteName, exposedModule);
  } catch (error) {
    const remotes = await readFederationManifest();
    const remoteEntryUrl = remotes[remoteName];
    if (!remoteEntryUrl) throw error;
    console.warn(`Remote '${remoteName}' was not initialized; waiting for it and retrying.`);
    try {
      await waitForRemote(remoteName, remoteEntryUrl, 15);
      await initFederation(remotes);
      return await loadRemoteModule<T>(remoteName, exposedModule);
    } catch {
      throw error;
    }
  }
}

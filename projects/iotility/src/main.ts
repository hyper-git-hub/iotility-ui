import { reloadOnRebuild } from './app/shared/dev-reload';
import { initFederationWithReadiness } from './app/shared/federation';

const angularRuntime = globalThis as typeof globalThis & { ngDevMode?: boolean };
angularRuntime.ngDevMode ??= ['localhost', '127.0.0.1'].includes(globalThis.location.hostname);
if (angularRuntime.ngDevMode) reloadOnRebuild();

async function startApplication(): Promise<void> {
  try {
    await initFederationWithReadiness();
  } catch (error) {
    console.error('Federation initialization failed. Remote applications are unavailable.', error);
  }

  await import('./bootstrap');
}

void startApplication().catch((error) => console.error('IoTility bootstrap failed.', error));

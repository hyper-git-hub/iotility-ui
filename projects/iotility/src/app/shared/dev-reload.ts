import { readFederationManifest } from './federation';

/** Where each federation dev server announces its rebuilds (Native Federation's default). */
const BUILD_EVENTS_PATH = '/@angular-architects/native-federation:build-notifications';
/**
 * `connected` counts too: a rebuild that ends while the page is still loading is announced before
 * anyone listens, so the code is compared once more when the connection opens.
 */
const CHECK_ON = ['connected', 'federation-rebuild-complete'];

interface RemoteEntry {
  shared: { packageName: string; outFileName: string }[];
  exposes?: { outFileName: string }[];
}

/**
 * The code this page uses from a dev server: a remote's own files, or the host's copy of shared-ui
 * (the one every app runs on). A shared-ui change makes every server rebuild, seconds apart, so
 * comparing this refreshes the page once instead of after each of them. Changes to the host's own
 * code are left out: its dev server already refreshes the page for those.
 */
async function codeInUse(origin: string): Promise<string> {
  const read = async (file: string) =>
    (await fetch(`${origin}/${file}`, { cache: 'no-store' })).text();
  const entryText = await read('remoteEntry.json');
  const entry = JSON.parse(entryText) as RemoteEntry;
  if (origin === location.origin) {
    const shared = entry.shared.filter((item) => item.packageName.startsWith('@iotility/'));
    return (await Promise.all(shared.map((item) => read(item.outFileName)))).join();
  }
  // Chunk names carry a content hash, so these change with any file behind them.
  const exposed = await Promise.all((entry.exposes ?? []).map((item) => read(item.outFileName)));
  return [entryText, ...exposed].join();
}

/**
 * Local development only: refreshes the page when a remote or shared-ui has been rebuilt. The dev
 * server's own live reload covers just the host's code, so those changes needed a manual refresh.
 *
 * One tab listens and tells the rest: browsers allow six connections per server across all tabs,
 * and a listener in every tab would use them up.
 */
export function reloadOnRebuild(): void {
  const tabs = new BroadcastChannel('iotility-dev-reload');
  tabs.onmessage = () => location.reload();

  const listen = (origin: string) => {
    let current = codeInUse(origin).catch(() => '');
    new EventSource(origin + BUILD_EVENTS_PATH).onmessage = async (
      event: MessageEvent<string>,
    ) => {
      const { type } = JSON.parse(event.data) as { type: string };
      if (!CHECK_ON.includes(type)) return;
      const previous = current;
      current = codeInUse(origin).catch(() => '');
      if ((await previous) === (await current)) return;
      tabs.postMessage(null);
      location.reload();
    };
  };

  // Held until this tab closes or reloads; another tab then takes over.
  void navigator.locks.request('iotility-dev-reload', async () => {
    listen(location.origin);
    const remotes = await readFederationManifest().catch(() => ({}));
    Object.values<string>(remotes).forEach((url) => listen(new URL(url, location.href).origin));
    return new Promise<never>(() => undefined);
  });
}

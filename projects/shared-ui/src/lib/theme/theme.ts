/**
 * Light/dark theme: a `.dark` class on <html>, the user's choice saved under THEME_KEY.
 * With no saved choice the OS setting decides. Every app's index.html applies the same rule
 * in a small inline script before first paint (it can't import this file), so keep them in step.
 */
export const THEME_KEY = 'iotility-theme';

/** The saved choice, or null when the user hasn't picked one. */
export function savedTheme(): 'dark' | 'light' | null {
  try {
    const value = localStorage.getItem(THEME_KEY);
    return value === 'dark' || value === 'light' ? value : null;
  } catch {
    return null;
  }
}

/** Whether the app should be dark right now: the saved choice, otherwise the OS setting. */
export function prefersDarkTheme(): boolean {
  const saved = savedTheme();
  if (saved) return saved === 'dark';
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
}

/** Applies a theme and, when `save` is set, remembers it as the user's choice. */
export function applyTheme(dark: boolean, save = false, root: HTMLElement = document.documentElement): void {
  root.classList.toggle('dark', dark);
  if (!save) return;
  try {
    localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light');
  } catch {
    // Storage blocked: the theme still applies for this visit.
  }
}

type ViewTransitionDocument = Document & {
  startViewTransition?: (update: () => void) => { ready: Promise<void>; finished: Promise<void> };
};

let fadeTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Switches theme the way a person sees it: the new theme wipes outward in a circle from `origin`
 * (the toggle they pressed), over the whole page at once, charts and maps included, because it
 * reveals a snapshot rather than recolouring element by element. Browsers without view transitions
 * cross-fade colours instead, and with reduced motion the theme simply changes. Saves the choice.
 */
export function switchTheme(dark: boolean, origin?: { x: number; y: number }, root: HTMLElement = document.documentElement): void {
  const doc = root.ownerDocument as ViewTransitionDocument;
  const view = doc.defaultView;
  const reduce = view?.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  if (reduce) {
    applyTheme(dark, true, root);
    return;
  }
  if (!doc.startViewTransition || !view) {
    root.classList.add('theme-transition');
    applyTheme(dark, true, root);
    clearTimeout(fadeTimer);
    fadeTimer = setTimeout(() => root.classList.remove('theme-transition'), 400);
    return;
  }
  const x = origin?.x ?? view.innerWidth - 48;
  const y = origin?.y ?? 32;
  const radius = Math.hypot(Math.max(x, view.innerWidth - x), Math.max(y, view.innerHeight - y));
  root.classList.add('theme-wipe');
  const transition = doc.startViewTransition(() => applyTheme(dark, true, root));
  transition.ready
    .then(() =>
      root.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        { duration: 620, easing: 'cubic-bezier(0.65, 0, 0.35, 1)', pseudoElement: '::view-transition-new(root)' },
      ),
    )
    .catch(() => undefined);
  transition.finished.finally(() => root.classList.remove('theme-wipe'));
}

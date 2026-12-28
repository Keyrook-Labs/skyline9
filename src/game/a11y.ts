/**
 * Accessibility mode: the Okabe-Ito colorblind-safe palette plus reduced motion,
 * switched by the A11Y dock toggle (C) or `?cb=1`. Pure and DOM-free; the colour
 * tokens themselves live next to the default palette in renderer.ts.
 */
import type { KeyValueStore } from './leaderboard';

export const A11Y_STORAGE_KEY = 'skyline9.a11y.v1';

/** `?cb=1` asks for the accessible cabinet. */
export const a11yFlag = (search: string): boolean => new URLSearchParams(search).get('cb') === '1';

export function saveA11y(store: KeyValueStore, on: boolean): void {
  try {
    store.setItem(A11Y_STORAGE_KEY, on ? '1' : '0');
  } catch {
    /* storage full or blocked: the choice still holds until reload */
  }
}

/** `?cb=1` turns the mode on and remembers it; otherwise the saved choice applies. */
export function loadA11y(search: string, store: KeyValueStore): boolean {
  if (a11yFlag(search)) {
    saveA11y(store, true);
    return true;
  }
  try {
    return store.getItem(A11Y_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

/** Reduced motion keeps a hint of each impact: camera shake at 20%. */
export const SHAKE_DAMPING = 0.2;

export const shakeAmplitude = (px: number, reducedMotion: boolean): number => (reducedMotion ? px * SHAKE_DAMPING : px);

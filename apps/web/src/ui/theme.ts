import type { ThemeName } from '@driftless/board';
import { useSyncExternalStore } from 'react';

const KEY = 'driftless:theme';
const listeners = new Set<() => void>();
const system = matchMedia('(prefers-color-scheme: dark)');

function read(): ThemeName {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'day' || saved === 'night') return saved;
  } catch {
    // Storage is turned off, so follow the system.
  }
  return system.matches ? 'night' : 'day';
}

let current = read();
apply();
system.addEventListener('change', () => set(read()));

function apply(): void {
  document.documentElement.dataset.palette = current;
}

function set(theme: ThemeName): void {
  current = theme;
  apply();
  for (const listener of listeners) listener();
}

export function toggleTheme(): void {
  const next = current === 'day' ? 'night' : 'day';
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // It then lasts until the tab closes.
  }
  set(next);
}

export function useTheme(): ThemeName {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}

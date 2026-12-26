import { useSyncExternalStore } from 'react';

/**
 * Açık/koyu tema. Kişi seçmediyse cihazın ayarı izlenir; seçim bu tarayıcıda kalır. Sayfa ilk boyanmadan önce aynı kuralı
 * index.html'deki küçük betik uygular (anahtar ve değerler orada da yazılı).
 */
export type Theme = 'light' | 'dark';
export type ThemeChoice = Theme | 'system';

const KEY = 'tema';
const device = window.matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();
let picked: ThemeChoice | null = null;

function choice(): ThemeChoice {
  if (picked) return picked;
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

const theme = (): Theme => {
  const c = choice();
  return c === 'system' ? (device.matches ? 'dark' : 'light') : c;
};

function apply() {
  document.documentElement.dataset.theme = theme();
  listeners.forEach((l) => l());
}

device.addEventListener('change', apply);
window.addEventListener('storage', (e) => {
  if (e.key !== KEY) return;
  picked = null; // başka sekmede değişti
  apply();
});

export function setTheme(c: ThemeChoice) {
  picked = c;
  try {
    if (c === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, c);
  } catch {
    // depolama kapalıysa seçim bu sayfa açık kaldıkça geçerli
  }
  apply();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export const useTheme = () => useSyncExternalStore(subscribe, theme);
export const useThemeChoice = () => useSyncExternalStore(subscribe, choice);

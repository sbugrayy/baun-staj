import { Moon, Sun } from 'lucide-react';
import { setTheme, useTheme } from '../theme';

/** Açık ve koyu tema arasında geçer; "cihaza göre" seçeneği Hesabım sayfasındadır. */
export function ThemeButton({ className }: { className?: string }) {
  const dark = useTheme() === 'dark';
  return (
    <button type="button" className={className} onClick={() => setTheme(dark ? 'light' : 'dark')}>
      {dark ? <Sun aria-hidden /> : <Moon aria-hidden />}
      {dark ? 'Açık tema' : 'Koyu tema'}
    </button>
  );
}

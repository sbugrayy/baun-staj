import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

declare const __BUILD_ID__: string;

const CHECK_EVERY_MS = 30_000;
let lastCheck = 0;

/**
 * Deploy'dan önce açılmış bir sekme eski arayüzü çalıştırmaya devam eder (ör. yeni başvuru durumlarını
 * tanımaz, 2026-12-21'de "Ön değerlendirme yapılıyor" ancak yenileyince göründü). Sayfa değiştikçe ve sekmeye
 * dönülünce /version.json'a bakar; derleme değiştiyse sayfayı yeniden yükler. Geliştirmede (vite dev) çalışmaz.
 */
export function useReloadOnNewVersion(): void {
  const location = useLocation();
  useEffect(() => {
    if (import.meta.env.DEV) return;
    const check = async () => {
      if (Date.now() - lastCheck < CHECK_EVERY_MS) return;
      lastCheck = Date.now();
      try {
        const res = await fetch('/version.json', { cache: 'no-store' });
        if (!res.ok) return;
        const { build } = (await res.json()) as { build?: string };
        if (!build || build === __BUILD_ID__) return;
        // Yenilemeden sonra hâlâ eski derleme geliyorsa (ör. ara önbellek) döngüye girme: her yeni sürüm için bir kez
        if (sessionStorage.getItem('yenilenen-surum') === build) return;
        sessionStorage.setItem('yenilenen-surum', build);
        window.location.reload();
      } catch {
        // ağ hatası: bir sonraki kontrolde yeniden dener
      }
    };
    void check();
    const onVisible = () => document.visibilityState === 'visible' && void check();
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [location.pathname]);
}

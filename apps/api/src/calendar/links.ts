export interface TakvimBaglantisi {
  academicYear: string;
  url: string;
}

const YEAR_RE = /(20\d{2})\s*[-–/]\s*(20\d{2})/;

function decode(s: string): string {
  return s
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function validYear(m: RegExpExecArray | null): string | null {
  if (!m) return null;
  return Number(m[2]) === Number(m[1]) + 1 ? `${m[1]}-${m[2]}` : null;
}

/**
 * Akademik takvim sayfasından PDF bağlantılarını ve ait oldukları
 * eğitim-öğretim yılını çıkarır. Bağlantı metninde yıl yoksa bağlantıdan
 * önceki en yakın "YYYY-YYYY" ifadesi kullanılır. Aynı yıl için ilk bağlantı
 * esas alınır. Sonuç yeniden eskiye sıralıdır.
 */
export function takvimBaglantilariniBul(html: string, baseUrl: string): TakvimBaglantisi[] {
  const found = new Map<string, string>();
  const add = (year: string | null, href: string) => {
    if (!year || found.has(year)) return;
    try {
      found.set(year, new URL(href, baseUrl).toString());
    } catch {
      /* geçersiz bağlantı */
    }
  };

  const anchor = /<a\b[^>]*href\s*=\s*["']([^"']+\.pdf(?:\?[^"']*)?)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const seen = new Set<number>();
  for (let m; (m = anchor.exec(html)); ) {
    const href = m[1]!;
    let year = validYear(YEAR_RE.exec(decode(m[2]!)));
    if (!year) {
      const before = decode(html.slice(Math.max(0, m.index - 600), m.index));
      const all = [...before.matchAll(new RegExp(YEAR_RE.source, 'g'))];
      const last = all.at(-1);
      year = last ? validYear(last as unknown as RegExpExecArray) : null;
    }
    add(year, href);
    seen.add(m.index);
  }

  // Sayfa istemci tarafında çiziliyorsa bağlantılar JSON içinde düz metin olarak gelir.
  if (found.size === 0) {
    const bare = /(https?:\/\/[^\s"'<>]+?\.pdf)/gi;
    for (let m; (m = bare.exec(html)); ) {
      const around = decode(html.slice(Math.max(0, m.index - 400), m.index + m[0].length + 400));
      add(validYear(YEAR_RE.exec(around)), m[1]!);
    }
  }

  return [...found.entries()]
    .map(([academicYear, url]) => ({ academicYear, url }))
    .sort((a, b) => b.academicYear.localeCompare(a.academicYear));
}

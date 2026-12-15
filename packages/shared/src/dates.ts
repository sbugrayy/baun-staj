/**
 * Takvim yardımcıları. Tüm tarihler saat dilimi karmaşasından kaçınmak için
 * "YYYY-MM-DD" metni olarak tutulur ve UTC gece yarısı ile hesaplanır.
 */
export type IsoDate = string;

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseIso(d: IsoDate): Date {
  const m = ISO_RE.exec(d);
  if (!m) throw new Error(`Geçersiz tarih: ${d}`);
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (toIso(date) !== d) throw new Error(`Geçersiz tarih: ${d}`);
  return date;
}

export function isValidIso(d: string): boolean {
  try {
    parseIso(d);
    return true;
  } catch {
    return false;
  }
}

export function toIso(date: Date): IsoDate {
  return date.toISOString().slice(0, 10);
}

export function addDays(d: IsoDate, n: number): IsoDate {
  const date = parseIso(d);
  date.setUTCDate(date.getUTCDate() + n);
  return toIso(date);
}

/** 0 = Pazar, 1 = Pazartesi ... 6 = Cumartesi */
export function weekday(d: IsoDate): number {
  return parseIso(d).getUTCDay();
}

export const GUN_ADLARI = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'] as const;

export function gunAdi(d: IsoDate): string {
  return GUN_ADLARI[weekday(d)]!;
}

/** "2026-07-06" -> "06.07.2026" */
export function trDate(d: IsoDate): string {
  const [y, m, day] = d.split('-');
  return `${day}.${m}.${y}`;
}

/** "06.07.2026", "06-07-2026" veya "2026-07-06" -> IsoDate | null */
export function parseTrDate(s: string): IsoDate | null {
  const t = s.trim();
  if (ISO_RE.test(t)) return isValidIso(t) ? t : null;
  const m = /^(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4})$/.exec(t);
  if (!m) return null;
  const iso = `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  return isValidIso(iso) ? iso : null;
}

export function rangesOverlap(aStart: IsoDate, aEnd: IsoDate, bStart: IsoDate, bEnd: IsoDate): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

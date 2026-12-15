import type { IsoDate } from './dates.js';

export interface Holiday {
  date: IsoDate;
  name: string;
}

/**
 * Türkiye resmi tatilleri (2026–2027). Veritabanındaki `holidays` tablosunun
 * başlangıç verisidir; yönetici panelinden güncellenebilir.
 *
 * Bölüm kuralı: resmi tatil günü hiç sayılmaz, arife için yarım gün kuralı
 * yoktur. Arife günleri bu yüzden listede YOKTUR, normal iş günü sayılır.
 * Dini bayram tarihleri: Diyanet takvimine göre.
 */
export const DEFAULT_HOLIDAYS: Holiday[] = [
  // 2026
  { date: '2026-01-01', name: 'Yılbaşı' },
  { date: '2026-03-20', name: 'Ramazan Bayramı 1. gün' },
  { date: '2026-03-21', name: 'Ramazan Bayramı 2. gün' },
  { date: '2026-03-22', name: 'Ramazan Bayramı 3. gün' },
  { date: '2026-04-23', name: 'Ulusal Egemenlik ve Çocuk Bayramı' },
  { date: '2026-05-01', name: 'Emek ve Dayanışma Günü' },
  { date: '2026-05-19', name: "Atatürk'ü Anma, Gençlik ve Spor Bayramı" },
  { date: '2026-05-27', name: 'Kurban Bayramı 1. gün' },
  { date: '2026-05-28', name: 'Kurban Bayramı 2. gün' },
  { date: '2026-05-29', name: 'Kurban Bayramı 3. gün' },
  { date: '2026-05-30', name: 'Kurban Bayramı 4. gün' },
  { date: '2026-07-15', name: 'Demokrasi ve Millî Birlik Günü' },
  { date: '2026-08-30', name: 'Zafer Bayramı' },
  { date: '2026-10-29', name: 'Cumhuriyet Bayramı' },
  // 2027
  { date: '2027-01-01', name: 'Yılbaşı' },
  { date: '2027-03-09', name: 'Ramazan Bayramı 1. gün' },
  { date: '2027-03-10', name: 'Ramazan Bayramı 2. gün' },
  { date: '2027-03-11', name: 'Ramazan Bayramı 3. gün' },
  { date: '2027-04-23', name: 'Ulusal Egemenlik ve Çocuk Bayramı' },
  { date: '2027-05-01', name: 'Emek ve Dayanışma Günü' },
  { date: '2027-05-16', name: 'Kurban Bayramı 1. gün' },
  { date: '2027-05-17', name: 'Kurban Bayramı 2. gün' },
  { date: '2027-05-18', name: 'Kurban Bayramı 3. gün' },
  { date: '2027-05-19', name: "Kurban Bayramı 4. gün / Atatürk'ü Anma, Gençlik ve Spor Bayramı" },
  { date: '2027-07-15', name: 'Demokrasi ve Millî Birlik Günü' },
  { date: '2027-08-30', name: 'Zafer Bayramı' },
  { date: '2027-10-29', name: 'Cumhuriyet Bayramı' },
];

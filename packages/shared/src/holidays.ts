import type { IsoDate } from './dates.js';

export interface Holiday {
  date: IsoDate;
  name: string;
}

/**
 * Türkiye resmi tatilleri (2022–2027). Veritabanındaki `holidays` tablosunun
 * başlangıç verisidir; yönetici panelinden güncellenebilir.
 *
 * Bölüm kuralı: resmi tatil günü hiç sayılmaz, arife için yarım gün kuralı
 * yoktur. Arife günleri bu yüzden listede YOKTUR, normal iş günü sayılır.
 * Dini bayram tarihleri: Diyanet takvimine göre.
 */
export const DEFAULT_HOLIDAYS: Holiday[] = [
  // 2022–2025: denetim kurallarındaki geçmiş yıl belgeleri (madde 26) için
  { date: '2022-01-01', name: 'Yılbaşı' },
  { date: '2022-04-23', name: 'Ulusal Egemenlik ve Çocuk Bayramı' },
  { date: '2022-05-01', name: 'Emek ve Dayanışma Günü' },
  { date: '2022-05-02', name: 'Ramazan Bayramı 1. gün' },
  { date: '2022-05-03', name: 'Ramazan Bayramı 2. gün' },
  { date: '2022-05-04', name: 'Ramazan Bayramı 3. gün' },
  { date: '2022-05-19', name: "Atatürk'ü Anma, Gençlik ve Spor Bayramı" },
  { date: '2022-07-09', name: 'Kurban Bayramı 1. gün' },
  { date: '2022-07-10', name: 'Kurban Bayramı 2. gün' },
  { date: '2022-07-11', name: 'Kurban Bayramı 3. gün' },
  { date: '2022-07-12', name: 'Kurban Bayramı 4. gün' },
  { date: '2022-07-15', name: 'Demokrasi ve Millî Birlik Günü' },
  { date: '2022-08-30', name: 'Zafer Bayramı' },
  { date: '2022-10-29', name: 'Cumhuriyet Bayramı' },
  { date: '2023-01-01', name: 'Yılbaşı' },
  { date: '2023-04-21', name: 'Ramazan Bayramı 1. gün' },
  { date: '2023-04-22', name: 'Ramazan Bayramı 2. gün' },
  { date: '2023-04-23', name: 'Ramazan Bayramı 3. gün / Ulusal Egemenlik ve Çocuk Bayramı' },
  { date: '2023-05-01', name: 'Emek ve Dayanışma Günü' },
  { date: '2023-05-19', name: "Atatürk'ü Anma, Gençlik ve Spor Bayramı" },
  { date: '2023-06-28', name: 'Kurban Bayramı 1. gün' },
  { date: '2023-06-29', name: 'Kurban Bayramı 2. gün' },
  { date: '2023-06-30', name: 'Kurban Bayramı 3. gün' },
  { date: '2023-07-01', name: 'Kurban Bayramı 4. gün' },
  { date: '2023-07-15', name: 'Demokrasi ve Millî Birlik Günü' },
  { date: '2023-08-30', name: 'Zafer Bayramı' },
  { date: '2023-10-29', name: 'Cumhuriyet Bayramı' },
  { date: '2024-01-01', name: 'Yılbaşı' },
  { date: '2024-04-10', name: 'Ramazan Bayramı 1. gün' },
  { date: '2024-04-11', name: 'Ramazan Bayramı 2. gün' },
  { date: '2024-04-12', name: 'Ramazan Bayramı 3. gün' },
  { date: '2024-04-23', name: 'Ulusal Egemenlik ve Çocuk Bayramı' },
  { date: '2024-05-01', name: 'Emek ve Dayanışma Günü' },
  { date: '2024-05-19', name: "Atatürk'ü Anma, Gençlik ve Spor Bayramı" },
  { date: '2024-06-16', name: 'Kurban Bayramı 1. gün' },
  { date: '2024-06-17', name: 'Kurban Bayramı 2. gün' },
  { date: '2024-06-18', name: 'Kurban Bayramı 3. gün' },
  { date: '2024-06-19', name: 'Kurban Bayramı 4. gün' },
  { date: '2024-07-15', name: 'Demokrasi ve Millî Birlik Günü' },
  { date: '2024-08-30', name: 'Zafer Bayramı' },
  { date: '2024-10-29', name: 'Cumhuriyet Bayramı' },
  { date: '2025-01-01', name: 'Yılbaşı' },
  { date: '2025-03-30', name: 'Ramazan Bayramı 1. gün' },
  { date: '2025-03-31', name: 'Ramazan Bayramı 2. gün' },
  { date: '2025-04-01', name: 'Ramazan Bayramı 3. gün' },
  { date: '2025-04-23', name: 'Ulusal Egemenlik ve Çocuk Bayramı' },
  { date: '2025-05-01', name: 'Emek ve Dayanışma Günü' },
  { date: '2025-05-19', name: "Atatürk'ü Anma, Gençlik ve Spor Bayramı" },
  { date: '2025-06-06', name: 'Kurban Bayramı 1. gün' },
  { date: '2025-06-07', name: 'Kurban Bayramı 2. gün' },
  { date: '2025-06-08', name: 'Kurban Bayramı 3. gün' },
  { date: '2025-06-09', name: 'Kurban Bayramı 4. gün' },
  { date: '2025-07-15', name: 'Demokrasi ve Millî Birlik Günü' },
  { date: '2025-08-30', name: 'Zafer Bayramı' },
  { date: '2025-10-29', name: 'Cumhuriyet Bayramı' },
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

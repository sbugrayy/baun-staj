import type { AkademikTakvim } from './academic-calendar.js';

/**
 * Balıkesir Üniversitesi akademik takvimlerinden çıkarılan gerçek tarihler.
 * Kaynak: https://oidb.balikesir.edu.tr/akademik-takvim
 *
 * Seed ve testlerde kullanılır. Çalışan sistemde bu veriler zamanlanmış iş
 * tarafından PDF'ten yeniden çıkarılır; komisyon panelinden düzeltilebilir.
 */

/** "Tüm Akademik Birimler" tablosu (29.08.2025 Senato kararıyla güncellenen sürüm). */
export const TAKVIM_2025_2026: AkademikTakvim = {
  academicYear: '2025-2026',
  guz: { start: '2025-09-22', end: '2026-01-09' },
  guzAraSinav: { start: '2025-11-10', end: '2025-11-18' },
  guzFinal: { start: '2026-01-12', end: '2026-01-23' },
  guzButunleme: { start: '2026-02-02', end: '2026-02-06' },
  bahar: { start: '2026-02-16', end: '2026-06-16' },
  baharAraSinav: { start: '2026-04-06', end: '2026-04-14' },
  baharFinal: { start: '2026-06-17', end: '2026-06-30' },
  baharButunleme: { start: '2026-07-08', end: '2026-07-14' },
  yazOkulu: { start: '2026-07-27', end: '2026-08-28' },
  yazOkuluSinav: { start: '2026-08-31', end: '2026-09-02' },
  tekDers: ['2025-09-17', '2026-02-13', '2026-07-20'],
};
export const TAKVIM_2025_2026_PDF = 'https://baunwebapi.balikesir.edu.tr/uploads/1756475840822.pdf';

/** EK-2 tablosu (Mühendislik Fakültesi bu tabloda). */
export const TAKVIM_2026_2027: AkademikTakvim = {
  academicYear: '2026-2027',
  guz: { start: '2026-09-14', end: '2027-01-03' },
  guzAraSinav: { start: '2026-10-31', end: '2026-11-08' },
  guzFinal: { start: '2027-01-04', end: '2027-01-15' },
  guzButunleme: { start: '2027-01-25', end: '2027-01-29' },
  bahar: { start: '2027-02-08', end: '2027-06-09' },
  baharAraSinav: { start: '2027-04-05', end: '2027-04-13' },
  baharFinal: { start: '2027-06-10', end: '2027-06-18' },
  baharButunleme: { start: '2027-06-28', end: '2027-07-02' },
  yazOkulu: { start: '2027-07-19', end: '2027-08-20' },
  yazOkuluSinav: { start: '2027-08-23', end: '2027-08-25' },
  tekDers: ['2026-09-22', '2027-02-05', '2027-07-09'],
};
export const TAKVIM_2026_2027_PDF = 'https://baunwebapi.balikesir.edu.tr/uploads/1787731251412.pdf';

/** Bölümün gerçekte uyguladığı yaz stajı başvuru tarihleri (bölüm duyurusu). */
export const BOLUM_YAZ_BASVURU_GOZLEMLERI = [
  {
    academicYear: '2025-2026',
    acilis: '2026-06-01',
    kapanis: '2026-07-15',
    kaynak: 'Bölüm staj duyurusu, ceng.balikesir.edu.tr/staj (2026 yaz: 1 Haziran–15 Temmuz)',
  },
] as const;

import { DEFAULT_HOLIDAYS } from '@baun-staj/shared';
import type { Sql } from '../db.js';

/**
 * Sahte test verisi. Gerçek kişilerle ilgisi yoktur.
 * Akademik takvim kayıtları örnek amaçlıdır (source = 'seed'); gerçek tarihler
 * oidb.balikesir.edu.tr/akademik-takvim'den çekilerek ya da yönetici panelinden girilir.
 */
export const SEED_USERS = [
  { email: 'ayse.yilmaz@ogr.balikesir.edu.tr', fullName: 'Ayşe Yılmaz', role: 'ogrenci', studentNo: '202113709001' },
  { email: 'mehmet.kaya@ogr.balikesir.edu.tr', fullName: 'Mehmet Kaya', role: 'ogrenci', studentNo: '202113709002' },
  { email: 'zeynep.demir@ogr.balikesir.edu.tr', fullName: 'Zeynep Demir', role: 'ogrenci', studentNo: '202213709003' },
  { email: 'can.ozturk@ogr.balikesir.edu.tr', fullName: 'Can Öztürk', role: 'ogrenci', studentNo: '202213709004' },
  { email: 'elif.sahin@ogr.balikesir.edu.tr', fullName: 'Elif Şahin', role: 'ogrenci', studentNo: '202313709005' },
  { email: 'komisyon@balikesir.edu.tr', fullName: 'Dr. Öğr. Üyesi Komisyon Üyesi', role: 'komisyon', studentNo: null },
  { email: 'komisyon2@balikesir.edu.tr', fullName: 'Arş. Gör. Komisyon Yardımcısı', role: 'komisyon', studentNo: null },
  { email: 'danisman@balikesir.edu.tr', fullName: 'Doç. Dr. Danışman Hoca', role: 'danisman', studentNo: null },
  { email: 'stajburosu@balikesir.edu.tr', fullName: 'Fakülte Staj Bürosu', role: 'staj_burosu', studentNo: null },
] as const;

export const SEED_CALENDAR = [
  // 2025-2026 (örnek)
  { year: '2025-2026', kind: 'guz_donemi', title: 'Güz yarıyılı', start: '2025-09-22', end: '2026-01-02' },
  { year: '2025-2026', kind: 'ara_sinav', title: 'Güz ara sınavları', start: '2025-11-10', end: '2025-11-16' },
  { year: '2025-2026', kind: 'final', title: 'Güz yarıyıl sonu sınavları', start: '2026-01-05', end: '2026-01-18' },
  { year: '2025-2026', kind: 'butunleme', title: 'Güz bütünleme sınavları', start: '2026-01-26', end: '2026-02-01' },
  { year: '2025-2026', kind: 'bahar_donemi', title: 'Bahar yarıyılı', start: '2026-02-16', end: '2026-05-29' },
  { year: '2025-2026', kind: 'ara_sinav', title: 'Bahar ara sınavları', start: '2026-04-06', end: '2026-04-12' },
  { year: '2025-2026', kind: 'final', title: 'Bahar yarıyıl sonu sınavları', start: '2026-06-01', end: '2026-06-14' },
  { year: '2025-2026', kind: 'butunleme', title: 'Bahar bütünleme sınavları', start: '2026-06-22', end: '2026-06-28' },
  { year: '2025-2026', kind: 'yaz_okulu', title: 'Yaz okulu', start: '2026-07-06', end: '2026-08-21' },
  // 2026-2027 (örnek)
  { year: '2026-2027', kind: 'guz_donemi', title: 'Güz yarıyılı', start: '2026-09-21', end: '2027-01-01' },
  { year: '2026-2027', kind: 'final', title: 'Güz yarıyıl sonu sınavları', start: '2027-01-04', end: '2027-01-17' },
  { year: '2026-2027', kind: 'butunleme', title: 'Güz bütünleme sınavları', start: '2027-01-25', end: '2027-01-31' },
  { year: '2026-2027', kind: 'bahar_donemi', title: 'Bahar yarıyılı', start: '2027-02-15', end: '2027-05-28' },
  { year: '2026-2027', kind: 'ara_sinav', title: 'Bahar ara sınavları', start: '2027-04-05', end: '2027-04-11' },
  { year: '2026-2027', kind: 'final', title: 'Bahar yarıyıl sonu sınavları', start: '2027-05-31', end: '2027-06-13' },
  { year: '2026-2027', kind: 'butunleme', title: 'Bahar bütünleme sınavları', start: '2027-06-21', end: '2027-06-27' },
] as const;

export async function seed(sql: Sql): Promise<void> {
  await sql.begin(async (tx) => {
    for (const u of SEED_USERS) {
      await tx`
        INSERT INTO users (email, full_name, role, student_no)
        VALUES (${u.email}, ${u.fullName}, ${u.role}, ${u.studentNo})
        ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name, role = EXCLUDED.role`;
    }
    for (const h of DEFAULT_HOLIDAYS) {
      await tx`INSERT INTO holidays (date, name) VALUES (${h.date}, ${h.name}) ON CONFLICT (date) DO NOTHING`;
    }
    const [row] = await tx<{ count: number }[]>`
      SELECT count(*)::int AS count FROM academic_calendar_events WHERE source = 'seed'`;
    if (row?.count === 0) {
      for (const e of SEED_CALENDAR) {
        await tx`
          INSERT INTO academic_calendar_events (academic_year, kind, title, start_date, end_date, source)
          VALUES (${e.year}, ${e.kind}, ${e.title}, ${e.start}, ${e.end}, 'seed')`;
      }
    }
    await tx`
      INSERT INTO settings (key, value) VALUES ('staj_burosu_email', ${tx.json('stajburosu@balikesir.edu.tr')})
      ON CONFLICT (key) DO NOTHING`;
  });
}

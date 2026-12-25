import {
  BOLUM_YAZ_BASVURU_GOZLEMLERI,
  DEFAULT_HOLIDAYS,
  TAKVIM_2025_2026,
  TAKVIM_2025_2026_PDF,
  TAKVIM_2026_2027,
  TAKVIM_2026_2027_PDF,
} from '@baun-staj/shared';
import { recompute } from '../calendar/service.js';
import type { Sql } from '../db.js';

/**
 * Sahte test verisi. Gerçek kişilerle ilgisi yoktur.
 * Akademik takvimler gerçek PDF'lerden çıkarılmış tarihlerdir; 2025-2026 onaylı,
 * 2026-2027 komisyon onayı bekler. Komisyon "Takvimi şimdi çek" deyince bu yılın takvimi
 * oidb.balikesir.edu.tr/akademik-takvim'den yeniden okunur.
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


export async function seed(sql: Sql): Promise<void> {
  await sql.begin(async (tx) => {
    for (const u of SEED_USERS) {
      await tx`
        INSERT INTO users (email, full_name, role, student_no)
        VALUES (${u.email}, ${u.fullName}, ${u.role}, ${u.studentNo})
        ON CONFLICT DO NOTHING`; // her dağıtımda çalışır: yöneticinin panelde yaptığı değişiklik ezilmesin
    }
    for (const h of DEFAULT_HOLIDAYS) {
      await tx`INSERT INTO holidays (date, name) VALUES (${h.date}, ${h.name}) ON CONFLICT (date) DO NOTHING`;
    }
    const seedCalendars = [
      { data: TAKVIM_2025_2026, url: TAKVIM_2025_2026_PDF, status: 'onaylandi' },
      { data: TAKVIM_2026_2027, url: TAKVIM_2026_2027_PDF, status: 'taslak' },
    ];
    for (const c of seedCalendars) {
      await tx`
        INSERT INTO academic_calendars (academic_year, source_url, data, extraction, status, approved_at)
        VALUES (${c.data.academicYear}, ${c.url}, ${tx.json(c.data as never)}, 'seed', ${c.status},
                ${c.status === 'onaylandi' ? tx`now()` : null})
        ON CONFLICT (academic_year) DO NOTHING`;
    }
    for (const o of BOLUM_YAZ_BASVURU_GOZLEMLERI) {
      await tx`
        INSERT INTO calendar_observations (academic_year, kind, start_date, end_date, source)
        VALUES (${o.academicYear}, 'yaz_basvuru', ${o.acilis}, ${o.kapanis}, ${o.kaynak})
        ON CONFLICT (academic_year, kind) DO NOTHING`;
    }
    await tx`
      INSERT INTO settings (key, value) VALUES ('staj_burosu_email', ${tx.json('stajburosu@balikesir.edu.tr')})
      ON CONFLICT (key) DO NOTHING`;
  });
  await recompute(sql);
}

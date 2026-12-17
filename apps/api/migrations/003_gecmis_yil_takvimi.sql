-- Geçmiş yıl (2025-2026) takvimi ve bölümün o yılki uygulaması: kural bunlardan öğrenilir.
-- Geçmiş yılın takvimi AI ile yeniden okunmaz ve onay beklemez; burada doğrulanmış
-- tarihler yüklenir. Komisyonun elle düzelttiği kayıt korunur.
INSERT INTO academic_calendars (academic_year, source_url, data, extraction, status, approved_at)
VALUES ('2025-2026', 'https://baunwebapi.balikesir.edu.tr/uploads/1756475840822.pdf', '{"academicYear":"2025-2026","guz":{"start":"2025-09-22","end":"2026-01-09"},"guzAraSinav":{"start":"2025-11-10","end":"2025-11-18"},"guzFinal":{"start":"2026-01-12","end":"2026-01-23"},"guzButunleme":{"start":"2026-02-02","end":"2026-02-06"},"bahar":{"start":"2026-02-16","end":"2026-06-16"},"baharAraSinav":{"start":"2026-04-06","end":"2026-04-14"},"baharFinal":{"start":"2026-06-17","end":"2026-06-30"},"baharButunleme":{"start":"2026-07-08","end":"2026-07-14"},"yazOkulu":{"start":"2026-07-27","end":"2026-08-28"},"yazOkuluSinav":{"start":"2026-08-31","end":"2026-09-02"},"tekDers":["2025-09-17","2026-02-13","2026-07-20"]}'::jsonb, 'seed', 'onaylandi', now())
ON CONFLICT (academic_year) DO UPDATE SET
  data = EXCLUDED.data, extraction = 'seed', source_url = EXCLUDED.source_url, status = 'onaylandi',
  approved_at = COALESCE(academic_calendars.approved_at, now()), updated_at = now()
WHERE academic_calendars.extraction <> 'elle';

INSERT INTO calendar_observations (academic_year, kind, start_date, end_date, source)
VALUES ('2025-2026', 'yaz_basvuru', '2026-06-01', '2026-07-15', 'Bölüm staj duyurusu, ceng.balikesir.edu.tr/staj (2026 yaz: 1 Haziran–15 Temmuz)')
ON CONFLICT (academic_year, kind) DO NOTHING;

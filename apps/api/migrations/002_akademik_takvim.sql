-- Akademik takvim modülü: PDF'ten çıkarılan takvimler, bölüm uygulaması
-- gözlemleri ve komisyon onayı.

-- Her eğitim-öğretim yılının takvimi (PDF'ten çıkarılan ya da elle girilen tarihler).
CREATE TABLE academic_calendars (
  academic_year  text PRIMARY KEY,                     -- '2026-2027'
  source_url     text,
  pdf_sha256     text,
  data           jsonb NOT NULL,                       -- AkademikTakvim
  extraction     text NOT NULL CHECK (extraction IN ('ai', 'elle', 'seed')),
  -- Türetilen pencereler ve öğrenilen kural (komisyon ekranında gösterilir)
  derived        jsonb,
  status         text NOT NULL DEFAULT 'taslak' CHECK (status IN ('taslak', 'onaylandi')),
  fetched_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  approved_by    uuid REFERENCES users(id),
  approved_at    timestamptz
);

-- Bölümün bir yıl gerçekte uyguladığı başvuru tarihleri (ör. bölüm duyurusu).
-- Kural, önceki yılların takvimi bu gözlemlerle eşleştirilerek öğrenilir.
CREATE TABLE calendar_observations (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  academic_year  text NOT NULL,
  kind           text NOT NULL DEFAULT 'yaz_basvuru' CHECK (kind IN ('yaz_basvuru')),
  start_date     date NOT NULL,
  end_date       date NOT NULL,
  source         text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (academic_year, kind),
  CHECK (end_date >= start_date)
);

-- Zamanlanmış takvim senkronunun son durumu
CREATE TABLE calendar_sync_runs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at  timestamptz NOT NULL DEFAULT now(),
  ok          boolean NOT NULL,
  message     text NOT NULL
);

ALTER TABLE academic_calendar_events DROP CONSTRAINT academic_calendar_events_kind_check;
ALTER TABLE academic_calendar_events ADD CONSTRAINT academic_calendar_events_kind_check CHECK (kind IN (
  'guz_donemi', 'bahar_donemi', 'yaz_okulu',
  'ara_sinav', 'final', 'butunleme', 'tek_ders',
  'staj_basvuru_yaz', 'staj_yaz_donemi', 'staj_basvuru_donem_ici'));
-- Türetilen kayıtlar komisyon onaylayana kadar öğrenci kontrollerinde kullanılmaz.
ALTER TABLE academic_calendar_events ADD COLUMN approved boolean NOT NULL DEFAULT true;
-- Komisyon türetilen tarihi elle değiştirdiyse yeniden hesaplamada korunur.
ALTER TABLE academic_calendar_events ADD COLUMN overridden boolean NOT NULL DEFAULT false;
CREATE INDEX academic_calendar_events_year ON academic_calendar_events (academic_year, kind);

-- Staj yönetim sistemi: ilk şema

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE users (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email        text NOT NULL UNIQUE,
  full_name    text NOT NULL,
  role         text NOT NULL CHECK (role IN ('ogrenci', 'komisyon', 'danisman', 'staj_burosu')),
  student_no   text UNIQUE,
  department   text NOT NULL DEFAULT 'Bilgisayar Mühendisliği',
  telegram_chat_id text,
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- Resmi tatiller: hiç iş günü sayılmaz. Arife ayrı tutulmaz (yarım gün kuralı yok).
CREATE TABLE holidays (
  date  date PRIMARY KEY,
  name  text NOT NULL
);

-- Akademik takvim olayları (oidb.balikesir.edu.tr/akademik-takvim'den çekilir ya da elle girilir).
CREATE TABLE academic_calendar_events (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  academic_year text NOT NULL,              -- '2026-2027'
  kind          text NOT NULL CHECK (kind IN (
                  'guz_donemi', 'bahar_donemi', 'yaz_okulu',
                  'ara_sinav', 'final', 'butunleme', 'tek_ders',
                  'staj_basvuru_yaz', 'staj_basvuru_donem_ici')),
  title         text NOT NULL,
  start_date    date NOT NULL,
  end_date      date NOT NULL,
  source        text NOT NULL DEFAULT 'elle' CHECK (source IN ('elle', 'takvim', 'turetilmis', 'seed')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date)
);
CREATE INDEX academic_calendar_events_range ON academic_calendar_events (start_date, end_date);

CREATE TABLE applications (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id       uuid NOT NULL REFERENCES users(id),
  status           text NOT NULL DEFAULT 'taslak' CHECK (status IN (
                     'taslak', 'ai_geri_cevirdi', 'komisyon_bekliyor', 'duzeltme_istendi',
                     'komisyon_onayladi', 'komisyon_reddetti')),
  form             jsonb NOT NULL,
  internship_type  text NOT NULL CHECK (internship_type IN ('yaz', 'donem_ici')),
  start_date       date NOT NULL,
  end_date         date NOT NULL,
  kvkk_consent_at  timestamptz NOT NULL,
  -- AI geri çevirmesine rağmen öğrencinin gönderme gerekçesi
  insist_reason    text,
  submitted_at     timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX applications_student ON applications (student_id);
CREATE INDEX applications_status ON applications (status);

CREATE TABLE application_documents (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id  uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  kind            text NOT NULL CHECK (kind IN ('ek1', 'ek1a', 'ek2', 'ek3', 'transkript')),
  original_name   text NOT NULL,
  mime_type       text NOT NULL,
  size_bytes      integer NOT NULL,
  storage_path    text NOT NULL,
  uploaded_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (application_id, kind)
);

-- AI ön kontrol çalıştırmaları
CREATE TABLE check_runs (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id  uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  verdict         text NOT NULL CHECK (verdict IN ('gecti', 'geri_cevrildi')),
  report          jsonb NOT NULL,
  model           text,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX check_runs_application ON check_runs (application_id, created_at DESC);

-- Denetim izi: kim, ne zaman, ne yaptı
CREATE TABLE application_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id  uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  actor_id        uuid REFERENCES users(id),
  type            text NOT NULL,
  note            text,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX application_events_application ON application_events (application_id, created_at);

-- Sistem içi bildirimler (Telegram aynı kaydı ayrıca iletir)
CREATE TABLE notifications (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       text NOT NULL,
  body        text NOT NULL,
  link        text,
  read_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user ON notifications (user_id, created_at DESC);

CREATE TABLE settings (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- 1) Defter ve sicil fişi AI incelemesi arka planda: iş kaydı satırın kendisidir (ön kontrol gibi, bkz. 011).
--    review_requested_at doluysa inceleme bekliyor ya da sürüyor; bitince NULL olur.
ALTER TABLE logbooks
  ADD COLUMN review_requested_at timestamptz,
  ADD COLUMN review_started_at   timestamptz,
  ADD COLUMN review_attempts     integer NOT NULL DEFAULT 0,
  ADD COLUMN review_error        text,
  -- Yeni yüklenen defterin incelemesi bitince öğrenciye ve komisyona haber gider; "Yeniden incele"de gitmez
  ADD COLUMN review_notify       boolean NOT NULL DEFAULT false;
CREATE INDEX logbooks_review_queue ON logbooks (review_requested_at) WHERE review_requested_at IS NOT NULL;

ALTER TABLE evaluation_forms
  ADD COLUMN review_requested_at timestamptz,
  ADD COLUMN review_started_at   timestamptz,
  ADD COLUMN review_attempts     integer NOT NULL DEFAULT 0,
  ADD COLUMN review_error        text;
CREATE INDEX evaluation_forms_review_queue ON evaluation_forms (review_requested_at) WHERE review_requested_at IS NOT NULL;

-- Eski sürümde sunucu inceleme sürerken kapandıysa rapor hiç oluşmadı: bunları kuyruğa al
UPDATE logbooks l SET review_requested_at = now(), review_notify = (l.status = 'komisyon_bekliyor')
  WHERE NOT EXISTS (SELECT 1 FROM logbook_reviews r WHERE r.logbook_id = l.id AND r.version = l.version);
UPDATE evaluation_forms SET review_requested_at = now() WHERE ai_report IS NULL;

-- 2) Öğrenci komisyona ulaşmış başvurusunu geri çekebilir
ALTER TABLE applications DROP CONSTRAINT applications_status_check;
ALTER TABLE applications
  ADD CONSTRAINT applications_status_check CHECK (status IN (
    'taslak', 'on_kontrolde', 'on_kontrol_hatasi', 'ai_geri_cevirdi', 'komisyon_bekliyor', 'duzeltme_istendi',
    'komisyon_onayladi', 'komisyon_reddetti', 'geri_cekildi'));

-- 3) Komisyonun kalıcı sildiği başvuruların izi: kim, ne zaman, neden. Başvurunun içeriği saklanmaz.
CREATE TABLE deletion_log (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id  uuid NOT NULL,
  student_id      uuid REFERENCES users(id) ON DELETE SET NULL,
  start_date      date NOT NULL,
  status          text NOT NULL,
  reason          text NOT NULL,
  deleted_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  deleted_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX deletion_log_student ON deletion_log (student_id, start_date);

-- Örnek belge şablonları: Staj Komisyonu'nun yüklediği örnek belgelerden kişisel bilgiler ayıklanarak
-- çıkarılan yapı ve bundan üretilen sahte PDF'lerin yolları saklanır. Yüklenen ham dosya ve özgün
-- dosya adı hiçbir zaman veritabanına ya da diske kalıcı olarak yazılmaz.
CREATE TABLE sample_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('ek1', 'ek1a', 'ek3', 'defter', 'sicil', 'diger')),
  title text NOT NULL,
  source_mime text NOT NULL,
  structure jsonb NOT NULL,
  pii_removed integer NOT NULL DEFAULT 0,
  guard_replaced integer NOT NULL DEFAULT 0,
  digital_path text NOT NULL,
  scanned_path text,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX sample_templates_created_at_idx ON sample_templates (created_at DESC);

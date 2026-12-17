-- EK-1 denetim kuralları (madde 19, 20, 22): PDF içinde sayfadan ayrı eklenmiş resimlerin
-- özetleri. Aynı kaşe/imza görüntüsünün başka başvurularda birebir tekrar edip etmediğine bakılır.
CREATE TABLE document_image_hashes (
  application_id  uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  kind            text NOT NULL,
  page            integer NOT NULL,
  sha256          text NOT NULL,
  width           integer NOT NULL,
  height          integer NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (application_id, kind, sha256, page)
);
CREATE INDEX document_image_hashes_sha ON document_image_hashes (sha256);

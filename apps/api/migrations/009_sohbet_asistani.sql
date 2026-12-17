-- Sohbet asistanı (RAG): bilgi tabanı parçaları, komisyonun yazdığı SSS ve sohbet geçmişi.

-- pgvector varsa (docker-compose'daki pgvector/pgvector imajı) vektör araması veritabanında yapılır.
-- Yoksa gömmeler real[] olarak saklanır ve benzerlik uygulamada hesaplanır; göç yine de çalışır.
DO $$
BEGIN
  BEGIN
    CREATE EXTENSION IF NOT EXISTS vector;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pgvector eklentisi kurulamadı, gömmeler real[] olarak saklanacak: %', SQLERRM;
  END;
END $$;

-- Komisyonun arayüzden eklediği soru-cevaplar; bilgi tabanına ayrı parça olarak girer.
CREATE TABLE kb_faq (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question    text NOT NULL CHECK (length(question) BETWEEN 5 AND 500),
  answer      text NOT NULL CHECK (length(answer) BETWEEN 2 AND 4000),
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Arama birimi. key = kaynak türü:kaynak#sıra; içerik değişince content_hash değişir ve yeniden gömülür.
CREATE TABLE kb_chunks (
  key              text PRIMARY KEY,
  source_kind      text NOT NULL CHECK (source_kind IN ('dosya', 'kontrol', 'sss')),
  source_id        text NOT NULL,
  source_title     text NOT NULL,
  source_url       text,
  heading          text NOT NULL,
  content          text NOT NULL,
  content_hash     text NOT NULL,
  -- Türkçe karakterleri sadeleştirilmiş metin ("basvuru" ile "başvuru" eşleşsin diye)
  search_text      text NOT NULL,
  tsv              tsvector GENERATED ALWAYS AS (to_tsvector('simple', search_text)) STORED,
  embedding_model  text,
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX kb_chunks_tsv ON kb_chunks USING gin (tsv);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') THEN
    -- Boyut sabitlenmez: gömme modeli değişirse (ör. mock → qwen3-embedding-8b) tablo yeniden gömülür.
    EXECUTE 'ALTER TABLE kb_chunks ADD COLUMN embedding vector';
  ELSE
    EXECUTE 'ALTER TABLE kb_chunks ADD COLUMN embedding real[]';
  END IF;
END $$;

CREATE TABLE assistant_messages (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role        text NOT NULL CHECK (role IN ('user', 'assistant')),
  content     text NOT NULL,
  -- assistant için: kaynaklar, hesaplar, model, cevapsız mı, tarih uyarısı
  meta        jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- 1: işe yaradı, -1: yaramadı (öğrenci işaretler; komisyon SSS eklemek için bakar)
  feedback    smallint CHECK (feedback IN (-1, 1)),
  -- Kullanıcı "sohbeti temizle" dediğinde gizlenir; komisyon istatistiği için kayıt kalır.
  cleared_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assistant_messages_user ON assistant_messages (user_id, created_at DESC);

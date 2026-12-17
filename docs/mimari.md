# Mimari

Dosya ve sembol konumları için önce `graphify` komutlarını kullan (CLAUDE.md); bu belge kodun söylemediği kararları tutar.

## Yapı

pnpm monorepo, TypeScript, Node 22.

| Yer | İçerik |
| --- | --- |
| `apps/api` | Fastify 5 + `postgres` (porsager), Zod. Kural motoru `src/checklist/`, LLM katmanı `src/llm/`, takvim `src/calendar/`, defter/sicil `src/logbook/`, staj bürosu e-postası `src/mail/`, Telegram `src/telegram/`, Sheets `src/sheets/`, rotalar `src/routes/` |
| `apps/api/migrations` | Düz SQL göçleri, açılışta sırayla uygulanır |
| `apps/web` | React 19 + Vite + React Router; sayfalar `src/pages/` |
| `packages/shared` | Ortak tipler ve saf fonksiyonlar: iş günü, tatiller, akademik takvim kuralı, defter denetimi, doğrulayıcılar, evrak listesi |
| `config/kontrol-listesi.yaml` | Ön kontrol maddeleri, koddan bağımsız |
| `infra/`, `docker-compose*.yml`, `Dockerfile` | Caddy + Docker Compose dağıtımı |

İlke: kesin hesap (tarih, iş günü, biçim, eşleşme) `packages/shared`'de saf fonksiyon olarak yazılır ve test edilir;
LLM yalnız belge okur/özetler. Yeni bir kural önce shared'e, sonra API'ye.

## Göçler

- Göçler tam dosya adıyla (`schema_migrations.name`) izlenir ve ada göre sıralanır; `main`'de iki `009_` var
  (`009_belge_denetimi`, `009_sohbet_asistani`) ve çalışıyor, adlarını değiştirme. Yeni göçler benzersiz numara alır.
  Açık PR'lar aynı numarayı alabiliyor (geçmişte 007/008/009 çakıştı); yeni göç eklemeden
  önce `origin/main` ve açık PR'lardaki `apps/api/migrations/` dosyalarına bak, birleştirmeden önce yeniden numarala.
- Göç dosyası yeniden adlandırılırsa veritabanında uygulanmış kaydı da düşün (VPS'te eski ad uygulanmış olabilir).

## Yapay zekâ: Evren LLM API

- OpenAI uyumlu, base `https://evren-llmapi.ssyz.org.tr/v1`, `Authorization: Bearer evren_llm_...` (ya da `X-API-Key`).
- İlk kullanımda şartlar onaylanmalı (`GET /v1/terms/status` → `POST /v1/terms/accept {"version": N}`), yoksa 403.
  VPS'teki anahtar onaylı, `LLM_PROVIDER=openai`.
- Hafta içi 09:00–18:00 fiyatlar ×2.
- `evren.*` ve `*.balikesir.edu.tr` bulut konteynerden **engelli**; doğrulama gerekirse Buğra'nın bilgisayarındaki
  tarayıcıdan ya da VPS'ten yapılır. Bulutta testler `LLM_PROVIDER=mock` ile çalışır.
- Sağlayıcı `LlmProvider` arayüzünün arkasında; başka OpenAI uyumlu servise geçmek için `LLM_BASE_URL` + model adları.

| Görev | Model |
| --- | --- |
| Belge kontrolü (görsel), defter/sicil okuma, sohbet | `gemma-4-31b` (yedek `qwen3-vl-30b`) |
| RAG gömme / yeniden sıralama | `qwen3-embedding-8b` / `qwen3-reranker-8b` |
| OCR (gerekirse) | `dots-ocr` (`/v1/ocr`) |

Seçim gerekçeleri README'deki "Model seçimi" tablosunda.

## Modül notları

- **Takvim** (`apps/api/src/calendar/`, `packages/shared/src/academic-calendar.ts`): PDF `pdftotext` ile metne,
  LLM ile JSON'a; şema + tutarlılık kontrolünden geçmezse kaydedilmez. Aynı PDF iki kez işlenmez.
- **Ön kontrol**: kural motoru (`checklist/rules.ts`) + belge başına tek LLM isteği (sayfa görüntüsü + form bilgisi).
- **Telegram**: `notify()` kaydı `telegram_status` kuyruğuna koyar, `TelegramWorker` iletir; long polling, webhook yok.
  Token yoksa `STORAGE_DIR/telegram-outbox.jsonl` + arayüzde "benzet".
- **E-posta**: `SMTP_HOST` yoksa `.eml` `STORAGE_DIR/outbox`'a yazılır.
- **Sheets**: servis hesabı JWT; `GOOGLE_SHEETS_ID` + `GOOGLE_SERVICE_ACCOUNT_JSON` yoksa deneme modu (`sheets-outbox`).
- **Evrak**: `shared/evrak.ts`; EK-1/1A/2'nin ayrı indirme bağlantısı yok, kalite.balikesir.edu.tr/formlar'da doküman koduyla aranır.
- **Ön kontrol v1.0** (PR #12): model EK-1 alanlarını okur, karar `packages/shared/src/denetim.ts` + `checklist/rules.ts`
  ile kodla verilir; PDF incelemesi `lib/pdf-inspect.ts` (`pdfinfo`/`pdfimages`).
- **RAG asistan** (PR #11): bilgi tabanı `config/bilgi-tabani/*.md` + kontrol maddeleri + `kb_faq`; IDF tsvector +
  pgvector (yoksa `real[]`), RRF, rerank. Tarih soruları `shared/soru-tarihleri.ts` ile hesaplanır, LLM'e yalnız
  sonuç gider; yalnız onaylı takvim olayları kullanılır.

## Yerel geliştirme

- Postgres: `service postgresql start`, kullanıcı/parola `staj/staj`, veritabanları `staj` ve `staj_test` elle açılır.
- pgvector: `apt-get install postgresql-16-pgvector`. PDF araçları: `poppler-utils`.

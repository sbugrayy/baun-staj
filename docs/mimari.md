# Mimari

Dosya ve sembol konumları için önce `graphify` komutlarını kullan (CLAUDE.md); bu belge kodun söylemediği kararları tutar.

## Yapı

pnpm monorepo, TypeScript, Node 22.

| Yer | İçerik |
| --- | --- |
| `apps/api` | Fastify 5 + `postgres` (porsager), Zod. Kural motoru `src/checklist/`, LLM katmanı `src/llm/`, takvim `src/calendar/`, defter/sicil `src/logbook/`, staj bürosu e-postası `src/mail/`, Telegram `src/telegram/`, Sheets `src/sheets/`, rotalar `src/routes/` |
| `apps/api/migrations` | Düz SQL göçleri, açılışta sırayla uygulanır |
| `apps/web` | React 19 + Vite + React Router; sayfalar `src/pages/`, giriş yapmamış kişinin gördüğü açılış sayfası `src/landing/`. Tasarım kuralları: aşağıda "Arayüz" |
| `packages/shared` | Ortak tipler ve saf fonksiyonlar: iş günü, tatiller, akademik takvim kuralı, defter denetimi, doğrulayıcılar, evrak listesi |
| `config/kontrol-listesi.yaml` | Ön kontrol maddeleri, koddan bağımsız |
| `infra/`, `docker-compose*.yml`, `Dockerfile` | Caddy + Docker Compose dağıtımı. Caddy `/assets/*`'i kalıcı, `index.html` ve `version.json`'u `no-cache` sunar; web her sayfa geçişinde ve sekmeye dönüşte `version.json`'a bakıp yeni derlemede kendini yeniler (`apps/web/src/version.ts`). API yanıtları `no-store`. |

İlke: kesin hesap (tarih, iş günü, biçim, eşleşme) `packages/shared`'de saf fonksiyon olarak yazılır ve test edilir;
LLM yalnız belge okur/özetler. Yeni bir kural önce shared'e, sonra API'ye.

## Arayüz

- **Dil:** tükenmez kalem mavisi (`--pen`), otokopi pembesi ve sarısı, tek yazı ailesi Archivo (repodan sunulur, dış
  istek yok). Renkler ve ölçüler `apps/web/src/styles.css` başındaki değişkenlerde. Komisyon kararı damga olarak görünür.
  Üniversite logosu `components/Logo.tsx`; dosyasını Buğra verdi (2026-12-25).
- **Boylar:** ≥1024 px solda sabit menü, altında üst çubuk + açılır menü, ≤640 px'te ayrıca alt çubuk (`components/Nav.tsx`).
  Tablo `DataTable` ile yazılır: ≤820 px'te her satır karta döner, etiketleri başlık satırından alır.
- **Hareket:** yalnız açılış sayfasında. three.js takvimi (`calendar-scene.ts`) ve GSAP ScrollTrigger (`effects.ts`) giriş
  formundan sonra ayrı paket olarak iner. "Hareketi azalt" açıksa hiç yüklenmez; WebGL yoksa düz takvim görünür. Takvimdeki
  günler `packages/shared`'in iş günü hesabından gelir.
- **Açılış takvimi, dar ekran:** takvim, metnin üstünde ayrılmış gerçek bir boşluğa (`.calc-flat`) iner ve orada sayfayla
  birlikte kayar (`effects.ts` `dockCalendar`). Yeri ekran yüksekliğine oranla verme: adres çubuğu açık telefonda yazıya biner.
- **Tema:** açık/koyu renkler `styles.css` başındaki değişkenlerde (`:root` ve `:root[data-theme='dark']`); bileşende sabit renk
  yazma. Seçim `theme.ts`'te (`localStorage` `tema`; yoksa cihazın ayarı), ilk boyamadan önce `public/tema.js` uygular (satır içi betik değil: CSP yalnız kendi dosyalarımıza izin verir).
  3D takvimin renkleri `calendar-scene.ts` `PALETTE`.
- **Site rehberi** (`src/tour/`): adımlar role göre `steps.ts`'te, hedefler CSS seçicisidir. Menüye sayfa eklenir ya da bir bölümün
  sınıfı değişirse adımı da güncelle; `e2e/tema-rehber.spec.ts` yeri bulunamayan adımda düşer. Bildirimler sayfası bilerek
  açılmaz, çünkü açılınca bildirimler okundu sayılır.
- **Staj asistanı** (`components/AssistantWidget.tsx`, `pages/Assistant.tsx`): soru mavi balonda, cevap doğrudan kâğıtta; sistemin
  hesabı ve kaynaklar altında açılır. Yeni cevapta sohbet sorunun başına kayar. Telefonda panel bütün ekranı kaplar ve klavye
  kendiliğinden açılmaz. Sohbeti temizlemek onay ister.
- **Dışarıdan alınan parçalar** `components/ucuncu-taraf/` altında, kaynağı ve lisansı dosya başında: ScrollReveal (React
  Bits), Marquee (Magic UI).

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
- Zaman aşımı iki kademeli: sohbet `LLM_TIMEOUT_MS` (180 sn), belge okuyan çağrılar (EK-1 denetimi, defter özeti,
  sicil fişi, sayfa okuma) `LLM_DOCUMENT_TIMEOUT_MS` (300 sn). 2026-12-20 canlı testinde `gemma-4-31b` ile defter
  özeti ve sicil fişi incelemesi 90 sn'de kesilip hep "AI özeti üretilemedi"ye düşüyordu; EK-1 ön kontrolü 2,5–3 dk sürdü. 2026-12-21: asistan da 90 sn'de kesiliyordu; sohbet sınırı 180 sn yapıldı.

| Görev | Model |
| --- | --- |
| Belge kontrolü (görsel), defter/sicil okuma, sohbet | `gemma-4-31b` (yedek `qwen3-vl-30b`) |
| RAG gömme / yeniden sıralama | `qwen3-embedding-8b` / `qwen3-reranker-8b` |
| OCR (gerekirse) | `dots-ocr` (`/v1/ocr`) |

Seçim gerekçeleri README'deki "Model seçimi" tablosunda.

## Modül notları

- **Giriş ve yönetici** (göç `014_giris_ve_yonetici`, `auth.ts`, `lib/password.ts`, `lib/accounts.ts`, `routes/admin.ts`):
  parola scrypt özeti; oturum çerezinde 256 bit rastgele anahtar, `sessions` tablosunda yalnız SHA-256'sı (12 saat). Bu
  yüzden imza anahtarı (`SESSION_SECRET`) yoktur. Çıkış, parola değişikliği ve hesap kapatma oturumu sunucuda bitirir.
  Deneme sınırı bellekte (`lib/rate-limit.ts`): 15 dakikada adres + hesap başına 8, adres başına 150,
  hesap başına 50 (hesabın son 90 günde giriş yaptığı adresler sayılmaz). GET dışı isteklerde
  `Origin` adresle aynı olmalı. Yönetici `role = 'komisyon'` + `is_admin`'dir: `requireUser(req, 'komisyon')` onu da
  kapsar, panel uçları `requireAdmin` kullanır. Yöneticiyi yalnız `dist/scripts/yonetici.js` açar; ikinci yöneticiyi
  veritabanı reddeder. `AUTH_MODE=mock` (parolasız kullanıcı seçimi) yalnız geliştirme ve testtedir, `NODE_ENV=production`
  iken sunucu açılmaz; Compose her zaman `production` + `password` verir. Yalnız `active` kullanıcılar girer ve bildirim alır.
- **Kayıt, davet, parola yenileme** (göç `015_ogrenci_kaydi`, `016_her_epostayla_kayit`, `auth.ts`, `mail/account-mail.ts`): `numara@baun.edu.tr` adresinde
  numara adresten alınır, başka adreste son adımda istenir. `registrations` anahtar özeti + adres (+ biliniyorsa numara) tutar, `users` satırı bağlantı kullanılınca açılır. Yanıt, numara
  ya da e-posta kayıtlı olsun olmasın aynıdır. Bağlantılar yalnız `PUBLIC_URL`'den kurulur (Host başlığına güvenilmez); `PUBLIC_URL`
  ya da üretimde SMTP yoksa bu uçlar 503 verir, giriş ekranı düğmeleri göstermez (`/api/auth/config` → `email`). Sınırlar: adres başına
  saatte 3, IP başına saatte 100 (kampüs tek IP olabilir), toplam günde 300 (Gmail ~500; staj bürosuna pay kalsın). Hesabın
  e-postası değişince bekleyen parola bağlantısı silinir.
- **Takvim** (`apps/api/src/calendar/`, `packages/shared/src/academic-calendar.ts`): PDF `pdftotext` ile metne,
  LLM ile JSON'a; şema + tutarlılık kontrolünden geçmezse kaydedilmez. Aynı PDF iki kez işlenmez.
- **Ön kontrol**: kural motoru (`checklist/rules.ts`) + belge başına tek LLM isteği (sayfa görüntüsü + form bilgisi).
  Arka plan işi olarak çalışır (`checklist/queue.ts`, `CheckQueue`, göç `011_arka_plan_on_kontrol`): iş kaydı
  `applications` satırının kendisidir (`status = 'on_kontrolde'`, `check_requested_at/started_at/attempts/error`),
  pg-boss gerekmedi. `POST /submit` 202 döner ve `app.checks.kick()` çağırır; işçi satırı `FOR UPDATE SKIP LOCKED` ile
  alır, `CHECK_CONCURRENCY` (2) kadar paralel çalışır. Sonuç yalnız `check_started_at` değişmemişse yazılır (zaman
  aşımına uğrayan işin geç sonucu yok sayılır). `server.ts` açılışta `app.checks.start()` ile yarım kalanları alır.
  Sunucu düzgün kapanırken (deploy) süren işi kuyruğa bırakır, yenisi beklemeden alır; zorla kapanırsa ~32 dk sonra alınır.
  Testlerde `submitAndWait()` (gönder + `app.checks.idle()`).
- **Defter ve sicil fişi incelemesi** (göç `013`): aynı düzen, `logbook/queue.ts` `ReviewQueue` (`app.reviews`); iş kaydı
  `logbooks` / `evaluation_forms` satırıdır (`review_requested_at` dolu = bekliyor ya da sürüyor). İki kuyruğun ortak
  tabanı `lib/job-queue.ts` `JobQueue`; süre ve paralellik ayarları ortaktır, her kuyruk ayrı sayar. Seed aynı incelemeyi
  kuyruksuz, `reviewLogbook` / `reviewEvaluation` ile yapar. Testlerde `app.reviews.idle()`.
- **Yüklenen dosyayı okuma:** poppler araçları yalnız `lib/poppler.ts` `runPoppler` ile (süre, bellek ve dosya sınırı), Office
  dosyaları yalnız `lib/xlsx.ts` `openXlsx` / `openOfficeZip` ile açılır (boyut sınırı; exceljs süre ve bellek sınırlı ayrı iş
  parçacığında). Yüklenen dosyada `execFile` ya da `ExcelJS` doğrudan çağrılmaz. Sınırı aşan dosya 413 alır.
- **Konteyner:** API `node` kullanıcısıyla (uid 1000) çalışır; `depo-izni` servisi `storage` biriminin sahibini her `up`'ta ona
  verir. CSP `infra/site.caddy`'de, yalnız `/api` dışı yollarda; dışarıdan betik, yazı tipi ya da istek eklenirse orası da değişir.
- **Silme / geri çekme** (`lib/remove-application.ts`, göç `013`): önce başvuru satırı kilitlenir (`FOR UPDATE`), sonra
  gönderim durumuna bakılır; `createDispatch` da aynı satırları kilitler, böylece geri çekilen başvuru büroya gitmez.
  Dosyalar kayıt silindikten sonra kaldırılır. Yüklemeler `lib/files.ts` `storeFile` ile yazılır (kayıt açılamazsa dosya kalmaz).
- **Yedek** (`infra/yedek`, Compose `yedek` servisi): bash + `pg_dump`; uygulamadan bağımsız çalışır. `test/backup.test.ts`
  yedek → geri yükleme turunu gerçek PostgreSQL'de dener. Kullanımı: `docs/kurulum.md` → "Yedekler".
- **Telegram**: `notify()` kaydı `telegram_status` kuyruğuna koyar, `TelegramWorker` iletir; long polling, webhook yok.
  Token yoksa `STORAGE_DIR/telegram-outbox.jsonl` + arayüzde "benzet".
- **E-posta**: `SMTP_HOST` yoksa `.eml` `STORAGE_DIR/outbox`'a yazılır. Büro gönderimi sürerken sunucu kapanırsa açılışta
  `recoverDispatches` toparlar: e-postası kesin çıkmamışsa başvurular bekleyenlere döner, belirsizse gönderim `hata` olur.
- **Dosya yükleme ve CSV**: yükleme uçları `lib/upload.ts` `readUpload` (Türkçe 400/413), CSV çıktıları `lib/csv.ts`
  `csvCell` kullanır (öğrencinin yazdığı metin Excel'de formül olarak çalışmasın).
- **Sheets**: servis hesabı JWT; `GOOGLE_SHEETS_ID` + `GOOGLE_SERVICE_ACCOUNT_JSON` yoksa deneme modu (`sheets-outbox`).
- **Evrak**: `shared/evrak.ts`; EK-1/1A/2'nin ayrı indirme bağlantısı yok, kalite.balikesir.edu.tr/formlar'da doküman koduyla aranır.
- **Ön kontrol v1.0** (PR #12): model EK-1 alanlarını okur, karar `packages/shared/src/denetim.ts` + `checklist/rules.ts`
  ile kodla verilir; PDF incelemesi `lib/pdf-inspect.ts` (`pdfinfo`/`pdfimages`).
- **RAG asistan** (PR #11): bilgi tabanı `config/bilgi-tabani/*.md` + kontrol maddeleri + `kb_faq`; IDF tsvector +
  pgvector (yoksa `real[]`), RRF, rerank. Tarih soruları `shared/soru-tarihleri.ts` ile hesaplanır, LLM'e yalnız
  sonuç gider; yalnız onaylı takvim olayları kullanılır. Defter/sicil sorusunda (`defter` niyeti) son teslim komisyonun
  ayarından (`settings.defter_son_teslim`) ve öğrencinin uzatmasından hesaplanır; evrak süresi ön kontrolle aynı
  (`TESLIM_EN_AZ_GUN`, 20 gün).
- **Kayıtlı dosyalar** (`lib/files.ts`): indirme uçları dosyayı `storedFileStream` ile açar; kaydı olup diskte olmayan
  dosya 500 yerine anlaşılır 404 verir, staj bürosu gönderimi kimin EK-1'i eksikse 409 ile söyler. `seed.js` örnek
  başvuruların kaybolan dosyalarını yeniden yazar.
- **İmzalı EK-1** (göç `010_imzali_ek1`): `application_documents.kind = 'ek1_imzali'`; `DOCUMENT_KINDS`'a eklenmez,
  öğrenci rotaları bu türü kabul etmez. Yükleme `mail/signed-ek1.ts` (`POST /api/applications/:id/signed-ek1`,
  komisyon + staj bürosu), indirme `GET /api/applications/:id/signed-ek1`; başvuru yanıtında `signedEk1` alanı.
- **Sahte örnek belgeler** (`lib/sample-docs.ts`): pdf-lib + Roboto (`apps/api/assets/fonts`, Apache 2.0) ile resmi
  şablon düzeninde EK-1 (KDYS.FR.0296) / EK-1A (KDYS.FR.0297), kapaklı staj defteri (her iş günü bir sayfa, tarih
  yalnız sayfanın ilk satırında; `extractEntries` buna dayanır) ve sicil fişi. `scanPdf` sayfaları `pdftoppm` ile gri
  JPEG'e çevirip metin katmansız, hafif eğik, spiral ciltli PDF yapar (`pdftoppm` yoksa `null`). Seed EK-1'leri taranmış,
  defter ve sicil fişini dijital üretir; dosya adında `-v2` olmayan eski seed dosyaları yenilenir.
  `pnpm --filter @baun-staj/api ornek-belgeler <klasör>` elle/e2e yükleme için tüm seti yazar.
- **Örnek belge şablonları** (göç `012_ornek_sablonlar`, `sample-templates/`, `/ornek-belgeler`, yalnız komisyon):
  yüklenen PDF/DOCX/XLSX yalnız bellekte işlenir (PDF için geçici dosya, `finally`'de silinir); ham dosya ve özgün dosya
  adı saklanmaz. Akış: metin çıkar (taranmış PDF'te `transcribePages`) → `scrubPii` (TC, telefon, e-posta, IBAN,
  numara, tarih) → `llm.extractTemplate` yapıyı ve sahte değerleri döndürür → `guardStructure` özgün metinde birebir
  geçen ya da doldurulmuş değerlerin büyük harfli sözcüklerini içeren değerleri sahteyle değiştirir → `render.ts` sahte
  PDF (dijital + taranmış). Tabloda yalnız yapı (`structure` jsonb) ve sahte PDF yolları durur.

## Yerel geliştirme

- Postgres: `service postgresql start`, kullanıcı/parola `staj/staj`, veritabanları `staj` ve `staj_test` elle açılır.
- pgvector: `apt-get install postgresql-16-pgvector`. PDF araçları: `poppler-utils`.

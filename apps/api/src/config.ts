import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(3000),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: z.string().default('postgres://staj:staj@localhost:5432/staj'),
  /** Oturum çerezi yalnızca HTTPS'te gönderilsin mi. Boşsa bağlantıya göre: HTTPS'te açık, düz HTTP'de kapalı. */
  COOKIE_SECURE: z.enum(['true', 'false']).optional(),
  /** password: e-posta ve parola. mock: yalnız geliştirme ve test, parolasız kullanıcı seçimi; üretimde reddedilir. */
  AUTH_MODE: z.enum(['password', 'mock']).default('password'),
  STORAGE_DIR: z.string().default('./storage'),
  MAX_UPLOAD_MB: z.coerce.number().default(10),
  /** Staj defteri ve sicil fişi için üst sınır (taranmış defterler büyük olabilir). */
  LOGBOOK_MAX_MB: z.coerce.number().min(1).default(30),
  /** Bir öğrencinin 24 saatte ön kontrole gönderebileceği başvuru ve yükleyebileceği defter sayısı (ikisi ayrı sayılır). */
  STUDENT_DAILY_CHECKS: z.coerce.number().int().min(1).default(10),
  CHECKLIST_PATH: z.string().optional(),

  /**
   * E-posta: staj bürosu gönderimi, öğrenciye imzalı EK-1, hesap e-postaları (kayıt, davet, parola).
   * SMTP_HOST boşsa e-posta gönderilmez; .eml dosyası STORAGE_DIR/outbox altına yazılır.
   */
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().default(587),
  /** 465 için true (doğrudan TLS); 587'de STARTTLS kendiliğinden kullanılır. */
  SMTP_SECURE: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  MAIL_FROM: z.string().default('BAÜ Bilgisayar Müh. Staj Komisyonu <staj-noreply@balikesir.edu.tr>'),
  /** Staj bürosu adresi. Boşsa veritabanındaki settings.staj_burosu_email kullanılır. */
  STAJ_BUROSU_EMAIL: z.string().email().optional(),
  /** Gönderimin bir kopyası (ör. komisyon ortak adresi). */
  STAJ_BUROSU_CC: z.string().email().optional(),
  /** Tek e-postadaki eklerin toplam üst sınırı; aşılırsa daha az başvuru seçilmesi istenir. */
  MAIL_MAX_ATTACHMENT_MB: z.coerce.number().min(1).default(20),

  /** mock: LLM çağırmadan çalışır. openai: OpenAI uyumlu API (Evren dahil). */
  LLM_PROVIDER: z.enum(['mock', 'openai']).default('mock'),
  LLM_BASE_URL: z.string().default('https://evren-llmapi.ssyz.org.tr/v1'),
  LLM_API_KEY: z.string().optional(),
  /** Belge görüntüsü okuyan model. Evren'de gemma-4-31b (yedek: qwen3-vl-30b). */
  LLM_VISION_MODEL: z.string().default('gemma-4-31b'),
  /** Sohbet asistanı (RAG) modeli. */
  LLM_TEXT_MODEL: z.string().default('gemma-4-31b'),
  /** Yanıt üst sınırı; düşünen modellerde düşünme de bu bütçeden harcanır (Evren: en az 2048). */
  LLM_MAX_TOKENS: z.coerce.number().default(4096),
  /** response_format: json_object gönderilsin mi (desteklemeyen modelde false yapın). */
  LLM_JSON_MODE: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  /** Sohbet ve kısa çağrıların zaman aşımı. Canlıda (2026-12-21) gemma-4-31b ile asistan 90 sn'de düşüyordu. */
  LLM_TIMEOUT_MS: z.coerce.number().default(180_000),
  /**
   * Belge okuyan uzun çağrıların (EK-1 denetimi, defter özeti, sicil fişi, sayfa okuma) zaman aşımı.
   * Canlıda (2026-12-20) gemma-4-31b ile defter özeti ve sicil fişi incelemesi 90 sn'yi aşıp hep düşüyordu.
   */
  LLM_DOCUMENT_TIMEOUT_MS: z.coerce.number().default(300_000),
  /**
   * Başvuru ön kontrolü arka planda iş olarak çalışır (öğrenci beklemez). Bir işin toplam süre sınırı:
   * aşılırsa başvuru "Ön kontrol tamamlanamadı" olur ve öğrenci yeniden gönderebilir.
   */
  CHECK_JOB_TIMEOUT_MS: z.coerce.number().min(1000).default(1_800_000),
  /** Aynı anda en çok kaç ön kontrol işi çalışır (Evren'e paralel istek sayısını sınırlar). */
  CHECK_CONCURRENCY: z.coerce.number().int().min(1).default(2),

  /**
   * Sohbet asistanı (RAG). Gömme ve yeniden sıralama da LLM_BASE_URL'deki OpenAI uyumlu API'den
   * (/embeddings, /rerank) alınır. LLM_PROVIDER=mock iken ikisi de yerel yedekle çalışır.
   */
  LLM_EMBEDDING_MODEL: z.string().default('qwen3-embedding-8b'),
  /** Yeniden sıralama modeli; "none" verilirse yeniden sıralama yapılmaz. */
  LLM_RERANK_MODEL: z.string().default('qwen3-reranker-8b'),
  /** Bilgi tabanı .md dosyalarının klasörü (varsayılan: depo kökündeki config/bilgi-tabani). */
  KNOWLEDGE_DIR: z.string().optional(),
  /** Bir kullanıcının saatte sorabileceği en çok soru (Evren ücretli; kötüye kullanımı sınırlar). */
  ASSISTANT_HOURLY_LIMIT: z.coerce.number().int().min(1).default(30),

  /**
   * Telegram bildirimleri. Anahtar @BotFather'dan alınır. Boşsa mesajlar gönderilmez,
   * STORAGE_DIR/telegram-outbox.jsonl dosyasına yazılır ve hesap bağlama arayüzden benzetilir.
   */
  TELEGRAM_BOT_TOKEN: z.string().regex(/^\d+:[\w-]+$/, 'TELEGRAM_BOT_TOKEN biçimi 123456:ABC... olmalı').optional(),
  /** Bot kullanıcı adı (@ olmadan). Boşsa açılışta getMe ile öğrenilir. */
  TELEGRAM_BOT_USERNAME: z.string().regex(/^\w+$/).optional(),
  /** Bot mesajlarını getUpdates (long polling) ile dinle. Aynı anahtarla iki sunucu çalışıyorsa birinde false yapın. */
  TELEGRAM_POLLING: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  TELEGRAM_API_BASE: z.string().url().default('https://api.telegram.org'),
  /** Uygulamanın dış adresi (ör. https://staj.bugrayildirim.tr): bildirim ve hesap e-postası bağlantıları. Boşsa kayıt kapalıdır. */
  PUBLIC_URL: z.string().url().optional(),

  /**
   * Komisyonun başvuru listesini aktardığı Google Sheets tablosu (kimlik ya da tam bağlantı).
   * Servis hesabı anahtarı GOOGLE_SERVICE_ACCOUNT_FILE (dosya yolu) ya da GOOGLE_SERVICE_ACCOUNT_JSON
   * (düz JSON veya base64) ile verilir. İkisi de yoksa aktarım STORAGE_DIR/sheets-outbox'a JSON yazar.
   */
  GOOGLE_SHEETS_ID: z.string().optional(),
  GOOGLE_SHEETS_TAB: z.string().min(1).max(100).default('Başvurular'),
  GOOGLE_SERVICE_ACCOUNT_FILE: z.string().optional(),
  GOOGLE_SERVICE_ACCOUNT_JSON: z.string().optional(),

  /** Akademik takvim PDF'lerinin listelendiği sayfa. */
  CALENDAR_PAGE_URL: z.string().url().default('https://oidb.balikesir.edu.tr/akademik-takvim'),
});

export type Config = z.infer<typeof envSchema>;

/** Windows'ta düzenlenen .env dosyalarındaki \r ve baş/son boşlukları temizler. */
function cleanEnv(env: NodeJS.ProcessEnv): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(env)) {
    const t = v?.replace(/\r/g, '').trim();
    out[k] = t === '' ? undefined : t;
  }
  return out;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const cfg = envSchema.parse(cleanEnv(env));
  if (cfg.NODE_ENV === 'production' && cfg.AUTH_MODE === 'mock') {
    throw new Error('AUTH_MODE=mock parolasız giriştir, üretimde kullanılamaz');
  }
  if (cfg.LLM_PROVIDER === 'openai' && !cfg.LLM_API_KEY) {
    throw new Error('LLM_PROVIDER=openai için LLM_API_KEY ortam değişkeni gerekli');
  }
  if (cfg.SMTP_HOST && cfg.SMTP_USER && !cfg.SMTP_PASS) {
    throw new Error('SMTP_USER verildiyse SMTP_PASS de gerekli');
  }
  return cfg;
}

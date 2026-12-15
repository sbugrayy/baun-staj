# BAÜ Staj — Bilgisayar Mühendisliği staj yönetim sistemi

Balıkesir Üniversitesi Bilgisayar Mühendisliği öğrencilerinin zorunlu staj sürecini uçtan uca yürüten web uygulaması
(İnternet Programlama dersi projesi). Öğrenci başvurusunu ve evrakını yükler, sistem evrakı 24+ maddelik kontrol
listesine göre yapay zekâ destekli ön kontrolden geçirir, Staj Komisyonu son kararı verir.

> **Önemli ilke:** Yapay zekâ başvuruyu **kabul etmez**. Yalnızca hata bulursa gerekçesiyle geri çevirir. Öğrenci
> bulgulara katılmıyorsa gerekçe yazıp başvuruyu yine de komisyona gönderebilir. Son onay her zaman komisyonundur.

## Durum

| Modül | Durum |
| --- | --- |
| Başvuru formu (Google Form alanları), KVKK açık rızası | ✅ |
| Evrak yükleme: EK-1 / EK-1A, EK-2, EK-3 (xlsx), transkript | ✅ |
| Ön kontrol: kural motoru + LLM ile belge inceleme, ısrar akışı | ✅ |
| Komisyon: liste, onay / düzeltme / ret, sistem içi bildirim | ✅ |
| İş günü hesabı (Pazar ve resmi tatiller sayılmaz, Cumartesi isteğe bağlı) | ✅ |
| Evrak sayfası | ✅ (şablon listesi, bölüm sayfasına bağlantı) |
| Akademik takvimin oidb.balikesir.edu.tr'den çekilmesi ve başvuru penceresinin türetilmesi | ⏳ sonraki adım |
| Toplu Excel + staj bürosuna mail, imzalı EK-1'in öğrenciye dönmesi | ⏳ |
| Staj defteri PDF + AI özet, sicil fişi arşivi, Google Sheets'e aktarma | ⏳ |
| RAG sohbet asistanı (yönerge + el kitabı, tarih hesabı) | ⏳ |
| Telegram bildirimi, okul hesabıyla giriş (Microsoft Entra ID / OIDC) | ⏳ (şimdilik mock giriş) |

## Teknoloji

Dil tercihi henüz kesinleşmedi; iskelet **TypeScript** ile kuruldu (tek dil, frontend ile ortak tipler).

- **API:** Node.js 22, Fastify 5, `postgres` (porsager) + düz SQL göçleri, Zod doğrulama
- **Web:** React 19 + Vite + React Router
- **Paylaşılan paket** (`packages/shared`): iş günü hesabı, resmi tatiller, TCKN / VKN / IBAN doğrulama, form şeması
- **Veritabanı:** PostgreSQL 16 (sohbet asistanı için pgvector eklenecek)
- **Dağıtım:** Docker Compose + Caddy (otomatik HTTPS), VPS (8 GB RAM / 100 GB disk)

```
apps/api        Fastify API, kural motoru, LLM katmanı, göçler
apps/web        React arayüzü
packages/shared Ortak tipler ve takvim / doğrulama fonksiyonları
config/         kontrol-listesi.yaml (ön kontrol maddeleri, koddan bağımsız)
infra/          Caddyfile
```

## Yerelde çalıştırma

Gereksinimler: Node 22+, pnpm 10, PostgreSQL 16, `pdftoppm` (poppler-utils).

```bash
cp .env.example .env
createdb staj                     # ya da: docker compose up -d db
pnpm install
pnpm db:seed                      # şema + sahte test verisi
pnpm dev                          # API :3000, web :5173
```

<http://localhost:5173> adresinde test kullanıcılarından birini seçerek girin (öğrenci, komisyon, danışman, staj bürosu).
Tüm kişiler ve numaralar sahtedir.

Testler gerçek bir PostgreSQL veritabanı kullanır (`TEST_DATABASE_URL`, varsayılan `postgres://staj:staj@localhost:5432/staj_test`):

```bash
pnpm test
pnpm typecheck
```

## VPS'e kurulum

```bash
cp .env.example .env              # SESSION_SECRET, POSTGRES_PASSWORD, SITE_ADDRESS, LLM_* ayarlayın
docker compose up -d --build
docker compose exec api node dist/scripts/seed.js   # yalnızca demo verisi istenirse
```

Sunucuda kurulu PostgreSQL kullanılacaksa `db` servisini kaldırıp `DATABASE_URL`'i ona yönlendirin.

## Yapay zekâ: Evren LLM API

Evren LLM API OpenAI uyumludur (`https://evren-llmapi.ssyz.org.tr/v1`, `Authorization: Bearer evren_llm_...`).
Uygulama sağlayıcıyı `LlmProvider` arayüzünün arkasında tutar (`apps/api/src/llm/`); başka bir OpenAI uyumlu servise
geçmek için yalnızca `LLM_BASE_URL` ve model adları değişir. `LLM_PROVIDER=mock` ile anahtar olmadan çalışır.

### Model seçimi

| Görev | Model | Neden |
| --- | --- | --- |
| Belge ön kontrolü (EK-1/EK-1A/EK-2 sayfa görüntüsü) | **`gemma-4-31b`** | Görsel girdi alan 31B **yoğun** (dense) model: tüm parametreler her istekte çalıştığı için Türkçe talimat izleme ve form alanı okuma, 3B aktif parametreli MoE'den daha tutarlı. Evren'de "hızlı sohbet ve belge okuma" için konumlanmış, el yazısı çözümleme yapabiliyor, düşük gecikmeli ve ucuz (girdi 0,378 / çıktı 1,285 CR / 1M token). İstek başına 8 görsel sınırı yeterli (biz en fazla 2 sayfa gönderiyoruz). |
| Yedek görsel model | `qwen3-vl-30b` | Belge ve çoklu görsel anlamada uzman; gemma kalitesi yetmezse `LLM_VISION_MODEL` ile geçilir. |
| Sohbet asistanı (RAG) | `gemma-4-31b` | Türkçe, 256K bağlam, ucuz. Zor sorular için `glm-5.3` (amiral, ~14× pahalı) değerlendirilebilir. |
| RAG gömme | `qwen3-embedding-8b` | Türkçe gömme ölçütü TR-TEB'de birinci. |
| RAG yeniden sıralama | `qwen3-reranker-8b` | Aynı ailede sıralayıcı. |
| Taranmış belge metni (gerekirse) | `dots-ocr` | `/v1/ocr` ucu; sicil fişi ve defter PDF'i için düşünülebilir. |

Bilgiler Evren'in "Modeller ve API" sayfasından alındı (Aralık 2026). Hafta içi 09:00–18:00 fiyatlar ×2 uygulanıyor.

### API anahtarını ekleme

1. Evren panelinde **API Anahtarları** sayfasından bir anahtar oluşturun (`evren_llm_...`).
2. Anahtarla bir kez kullanım şartlarını onaylayın (yapılmazsa `403 terms_not_accepted` döner). En kolayı Evren'in
   **Test Alanı**'ndaki anahtar kutusu; ya da `GET /v1/terms/status` → `POST /v1/terms/accept {"version": N}`.
3. Sunucudaki `.env` dosyasına yazın (git'e girmez):
   ```
   LLM_PROVIDER=openai
   LLM_API_KEY=evren_llm_...
   ```
4. API'yi yeniden başlatın: `docker compose up -d api`.

Anahtarı sohbete, koda ya da issue'lara yapıştırmayın.

## Ön kontrol nasıl çalışır

Kontrol listesi `config/kontrol-listesi.yaml` dosyasındadır; maddeler koddan bağımsız güncellenebilir.

1. **Kural motoru** (`apps/api/src/checklist/rules.ts`) form verisiyle kesin doğrulanabilen maddeleri çalıştırır:
   G01 evrak seti, G02 form türü, F03 dosya-alan uyumu, O01 TCKN, O02 doğum tarihi, O03 hesapla eşleşme, O04 iletişim,
   O05 önceki stajlar, T01 Pazartesi başlangıcı, T02 iş günü sayısı, T03 başvuru penceresi, T04 sınav çakışması,
   T05 dönem içi gün seçimi, U02 EK-3 yapısı.
2. Kalan, belge içeriğine dayalı maddeler (şablon sürümü, imza/kaşe, işyeri bilgileri, çapraz tutarlılık…) her belge
   için **tek LLM isteğiyle** sayfa görüntüsü ve öğrencinin form bilgileriyle birlikte gönderilir. Model emin değilse
   "kontrol edilemedi" der; bu maddeler komisyona not olarak düşer, başvuruyu durdurmaz.
3. "Engelleyici" önemde bir hata varsa başvuru gerekçesiyle geri çevrilir. Öğrenci düzeltir ya da en az 20 karakterlik
   gerekçeyle komisyona gönderir; komisyon ekranında "Israr" etiketiyle görünür.

### Uygulanan kurallar ve varsayımlar

- Staj Pazartesi başlar; Pazartesi resmi tatilse haftanın ilk iş günü kabul edilir.
- Bir staj 20 iş günüdür (en az 10). Pazar ve resmi tatiller hiç sayılmaz (ör. 15 Temmuz). **Arife için yarım gün
  kuralı yoktur**: arife günleri normal iş günü sayılır. Cumartesi yalnızca işyeri çalışıyorsa sayılır.
- Resmi tatiller 2026–2027 için `packages/shared/src/holidays.ts` içinde, veritabanında `holidays` tablosunda.
- T04: ara sınav ve final çakışması engelleyici; bütünleme, tek ders ve yaz okulu çakışması **uyarı** (yalnızca o
  sınavlara giren / yaz okuluna katılan öğrenciyi bağlar, sistem bunu henüz bilemiyor).
- Başvuru penceresi (T03) akademik takvimden türetilecek: sistem bir önceki yılın takvimindeki kalıbı inceleyip bu
  yıla uygulayacak. Bu adım gelene kadar pencere tanımlı değilse madde "kontrol edilemedi" olur.
- Seed'deki akademik takvim kayıtları **örnektir** (`source = 'seed'`); gerçek tarihler takvim çekici ya da yönetici
  paneliyle gelecek.

## Roller

| Rol | Yetki |
| --- | --- |
| Öğrenci | Başvuru oluşturma, evrak yükleme, ön kontrol, ısrar, bildirimler |
| Staj Komisyonu (yönetici) | Tüm başvurular, onay / düzeltme / ret, ayarlar |
| Danışman | Başvuruları görüntüleme (not girişi sonraki adımda) |
| Staj Bürosu | Başvuruları görüntüleme (toplu Excel ve mail sonraki adımda) |

## Lisans

GPL-3.0 — bkz. [LICENSE](LICENSE).

# VPS'e kurulum (Docker Compose)

Uygulama Docker Compose ile üç konteynerde çalışır: `db` (PostgreSQL 16 + pgvector), `api` (Node + poppler) ve `web`
(Caddy: arayüzü sunar, `/api` isteklerini API'ye aktarır, alan adı varsa otomatik HTTPS sertifikası alır).

Neden Docker: PDF'i görüntüye çeviren poppler, Caddy ve doğru Node sürümü imajın içinde gelir; sunucuya ayrıca bir şey
kurmak gerekmez, güncelleme tek komuttur. Sunucuda kurulu PostgreSQL'e dokunulmaz; uygulama kendi veritabanı
konteynerini kullanır (dışarıya port açmaz, çakışma olmaz). 8 GB RAM bu üç konteyner için fazlasıyla yeterli.

Komutlar Ubuntu/Debian içindir.

## 1. Docker'ı kur

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
exit                       # oturumu kapatıp SSH ile yeniden bağlanın
docker compose version     # sürüm yazıyorsa tamam
```

## 2. Hangi portu kullanacaksınız?

```bash
sudo ss -tlnp | grep -E ':(80|443|8080) '
```

- **80 boşsa** varsayılan ayar (`HTTP_PORT=80`) kalır.
- **80 başka bir uygulamadaysa** (ör. nginx ya da başka bir Docker projesi) uygulamayı boş bir porttan, örneğin
  8080'den yayınlayın (4. adımda `HTTP_PORT=8080`). Diğer uygulamalara dokunulmaz.

Güvenlik duvarında seçtiğiniz portu açın:

```bash
sudo ufw allow 8080/tcp     # ya da 80
```

## 3. Repoyu klonla

```bash
git clone https://github.com/sbugrayy/baun-staj.git
cd baun-staj
```

## 4. `.env` dosyasını hazırla

> `.env`'i Windows'ta düzenleyip sunucuya kopyaladıysanız satır sonlarını düzeltin: `sed -i 's/\r$//' .env`
> (uygulama bunu kendisi de temizler, ama `curl` gibi komutlar bozulabilir).

```bash
cp .env.example .env
chmod 600 .env
sed -i "s|^NODE_ENV=.*|NODE_ENV=production|" .env
sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -hex 24)|" .env
```

Sonra adrese göre **birini** seçin:

- **Yalnızca IP ile** (http, sertifikasız). Parolalar ağda şifresiz gider; kalıcı kullanım için 6b'yi uygulayın:
  ```bash
  sed -i "s|^HTTP_PORT=.*|HTTP_PORT=8080|" .env
  ```
  Uygulama `http://SUNUCU_IP:8080` adresinden açılır.
- **Kendi alan adınızla (HTTPS, önerilen):** sunucudaki ortak Caddy 80 ve 443'ü alır, uygulama yalnız içeriden 8080'i dinler.
  Kurulumu 8. bölümde (3, 4 ve 7. adımlar).

## 5. Evren API anahtarı

1. Evren panelinde **API Anahtarları** sayfasından anahtar oluşturun (`evren_llm_...`).
2. Anahtarı sunucuda geçmişe yazılmadan bir değişkene alın ve kullanım şartlarını bir kez onaylayın.
   Komutları **tek tek** çalıştırın: `read` satırı anahtarı bekler, birlikte yapıştırılırsa sonraki satırı anahtar sanar.
   ```bash
   read -rs EVREN_KEY        # anahtarı yapıştırıp Enter'a basın (ekranda görünmez)
   curl -s https://evren-llmapi.ssyz.org.tr/v1/terms/status -H "Authorization: Bearer $EVREN_KEY"
   # çıktıdaki current_version değerini aşağıya yazın (ör. 1)
   curl -s -X POST https://evren-llmapi.ssyz.org.tr/v1/terms/accept \
     -H "Authorization: Bearer $EVREN_KEY" -H "Content-Type: application/json" -d '{"version": 1}'
   ```
   Ya da Evren'in **Test Alanı**'ndaki anahtar kutusuyla tek tıkla onaylayın.
3. Anahtarı `.env` dosyasına yazın ve AI'yi açın:
   ```bash
   sed -i "s|^LLM_API_KEY=.*|LLM_API_KEY=$EVREN_KEY|; s|^LLM_PROVIDER=.*|LLM_PROVIDER=openai|" .env
   unset EVREN_KEY
   ```

Belge okuyan AI çağrıları (EK-1 denetimi, defter özeti, sicil fişi) `LLM_DOCUMENT_TIMEOUT_MS` kadar (varsayılan 300000 =
5 dk) bekler; `.env`'de yoksa varsayılan kullanılır. `LLM_TIMEOUT_MS` (180 sn) yalnız sohbet içindir.
Başvuru ön kontrolü arka planda çalışır; bir işin toplam sınırı `CHECK_JOB_TIMEOUT_MS` (varsayılan 1800000 = 30 dk), aynı anda en çok `CHECK_CONCURRENCY` (2) iş. İkisi de isteğe bağlıdır. `.env`'de eski `LLM_TIMEOUT_MS=90000` satırı varsa 180000 yapın ya da silin.

Anahtarı sohbete, koda ya da GitHub'a yapıştırmayın; yalnızca bu `.env` dosyasında durur (git'e girmez).
Anahtarı henüz eklemek istemiyorsanız bu adımı atlayın: uygulama `LLM_PROVIDER=mock` ile çalışır, belge maddeleri
"kontrol edilemedi" olarak komisyona düşer.

## 5b. Staj bürosu e-postası (isteğe bağlı)

Komisyon **Staj bürosu** ekranından onaylı başvuruları toplu gönderir: tek e-postada tüm öğrencileri içeren EK-3
Excel listesi ve her öğrencinin onaylı EK-1/EK-1A formu. Aynı SMTP ayarı imzalı EK-1'i öğrenciye
göndermek ve hesap e-postaları (öğrenci kaydı, akademisyen daveti, "Parolamı unuttum") için de kullanılır. Hesap e-postaları ayrıca
`PUBLIC_URL` ister (sitenin dış adresi, ör. `http://157.173.119.163:8080`); biri eksikse giriş sayfasında kayıt ve parola yenileme görünmez.

SMTP ayarlanmazsa e-posta gönderilmez, ekleriyle birlikte `.eml` dosyası olarak saklanır (ekrandan indirilebilir,
Outlook/Thunderbird ile açılır). Gerçek gönderim için `.env`'e ekleyin ve `docker compose up -d api` çalıştırın:

```bash
SMTP_HOST=smtp.ornek.edu.tr
SMTP_PORT=587
SMTP_USER=staj-noreply@ornek.edu.tr
SMTP_PASS=...                       # sohbete ya da koda yapıştırmayın
MAIL_FROM="BAÜ Bilgisayar Müh. Staj Komisyonu <staj-noreply@ornek.edu.tr>"
STAJ_BUROSU_EMAIL=gercek-staj-burosu@ornek.edu.tr
```

Deneme sırasında `STAJ_BUROSU_EMAIL`'i kendi adresinize ayarlayın; aksi halde örnek adres kullanılır.

### Gmail ile gönderim

1. Mümkünse yalnız bu sistem için ayrı bir Gmail hesabı kullanın: uygulama şifresi o hesabın tüm posta kutusuna
   erişim verir.
2. *Google hesabı → Güvenlik → 2 Adımlı Doğrulama* ayarını açın (kapalıyken uygulama şifresi üretilemez).
3. [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords) adresinden yeni bir uygulama şifresi
   oluşturun (ad olarak ör. `baun-staj` verin). Ekranda boşluklu gösterilen 16 harfi **boşluksuz** kopyalayın; sohbete,
   koda ya da GitHub'a yapıştırmayın.
4. Sunucuda `cd ~/baun-staj && nano .env` ile `.env` dosyasını açın. Dosya `.env.example`'dan kopyalandıysa `SMTP_*`,
   `MAIL_FROM` ve `STAJ_BUROSU_EMAIL` satırları zaten vardır: yenisini eklemeyin, o satırları doldurun. Gmail gönderen
   adresini giriş yapılan hesapla değiştirdiğinden `MAIL_FROM` içinde aynı Gmail adresi yazmalıdır:

```bash
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587                                  # 465 için SMTP_SECURE=true
SMTP_SECURE=false                              # 587'de STARTTLS
SMTP_USER=adres@gmail.com
SMTP_PASS=<16-harf>                            # boşluksuz uygulama şifresi
MAIL_FROM="BAÜ Bilgisayar Müh. Staj Komisyonu <adres@gmail.com>"
STAJ_BUROSU_EMAIL=kendi-adresiniz@ornek.com    # deneme için kendi adresiniz
```

   Kaydedip çıktıktan sonra şifreyi gizleyerek satırları kontrol edin:

```bash
grep -E '^(SMTP_|MAIL_FROM|STAJ_BUROSU)' .env | sed 's/^SMTP_PASS=.*/SMTP_PASS=***/'
```

5. `docker compose up -d api` çalıştırın. `docker compose restart api` **yetmez**: `.env`'yi yeniden okumaz, konteyner
   yeniden oluşturulmalıdır.
6. Arayüzü açmadan SMTP bağlantısını doğrulayın:

```bash
docker compose exec api node -e "require('nodemailer').createTransport({host:process.env.SMTP_HOST,port:+process.env.SMTP_PORT,secure:process.env.SMTP_SECURE==='true',auth:{user:process.env.SMTP_USER,pass:process.env.SMTP_PASS}}).verify().then(()=>console.log('SMTP tamam'),e=>console.error(e.message))"
```

   Çıktıda `SMTP tamam` görünmelidir. `535` hatası gelirse uygulama şifresi yanlıştır (boşluk kalmış olabilir) ya da
   2 Adımlı Doğrulama kapalıdır.
7. Arayüzdeki **Staj bürosu** ekranından gönderim yapın; gelen kutusunu ve spam klasörünü kontrol edin. Çalıştığını
   gördükten sonra `.env`'deki `STAJ_BUROSU_EMAIL` satırını gerçek staj bürosu adresine çevirin ve yeniden
   `docker compose up -d api` çalıştırın.

Ücretsiz Gmail hesapları günde yaklaşık 500 e-postaya izin verir; Google hesabı şifresi değiştiğinde mevcut uygulama
şifreleri iptal olur ve yeniden üretilip `.env`'e yazılması gerekir.

## 5c. Telegram botu (isteğe bağlı)

1. Telegram'da **@BotFather**'a `/newbot` yazın, ad ve `_bot` ile biten bir kullanıcı adı verin (ör. `baun_staj_bot`).
2. Verdiği anahtarı `.env`'e ekleyin (sohbete ya da koda yapıştırmayın):

```bash
TELEGRAM_BOT_TOKEN=123456789:AA...
TELEGRAM_BOT_USERNAME=baun_staj_bot        # boşsa açılışta bottan öğrenilir
PUBLIC_URL=http://157.173.119.163:8080     # mesajdaki "Sistemde aç" bağlantısı için
```

   `.env` `.env.example`'dan kopyalandıysa bu anahtarlar boş satır olarak zaten vardır: yenisini eklemeyin, o satırları
   düzenleyin (`nano .env`); yoksa ekleyin. Kontrol: `grep -E '^(TELEGRAM_|PUBLIC_URL)' .env`. Anahtar `123456:ABC...` biçiminde değilse api açılışta hata verip kapanır.

3. `docker compose up -d api` çalıştırın. `docker compose restart api` **yetmez**: `.env`'yi yeniden okumaz, konteyner
   yeniden oluşturulmalıdır. `docker compose logs api | grep -i telegram` çıktısında `"mode":"bot"` görünmeli.
4. Bildirimler sayfasında *Telegram'ı bağla* → *Telegram'da aç* → *Başlat*; ardından *Deneme mesajı gönder*.

Sunucu bot mesajlarını long polling ile alır; dışarıya port açmak gerekmez. Aynı anahtarla iki sunucu çalıştırmayın
(ikincisinde `TELEGRAM_POLLING=false`). Anahtar yoksa mesajlar `storage` biriminde `telegram-outbox.jsonl` dosyasına yazılır:
`docker compose exec api tail /data/storage/telegram-outbox.jsonl`.

## 5d. Google Sheets aktarımı (isteğe bağlı)

Komisyon *Başvurular* ekranındaki **Google Sheets'e aktar** düğmesiyle listeyi bir tabloya yazar (seçili sekme her
seferinde baştan yazılır). T.C. kimlik no, doğum tarihi ve telefon aktarılmaz. Kimlik bilgisi yoksa düğme deneme
modunda çalışır; Excel/CSV indirme her durumda vardır.

1. [Google Cloud Console](https://console.cloud.google.com/)'da bir proje açın, **Google Sheets API**'yi etkinleştirin.
2. *IAM ve Yönetici → Hizmet hesapları → Hizmet hesabı oluştur*; rol vermeye gerek yok. Hesabın *Anahtarlar* sekmesinden
   *Anahtar ekle → JSON* ile anahtarı indirin.
3. Aktarılacak Google E-Tablosunu açın, *Paylaş* ile hizmet hesabının e-postasını (`...@...iam.gserviceaccount.com`)
   **Düzenleyici** olarak ekleyin.
4. Anahtar Windows bilgisayarınızda iner; sunucuya kendi bilgisayarınızdan kopyalayın (PowerShell):
   `scp $env:USERPROFILE\Downloads\<anahtar>.json <kullanıcı>@157.173.119.163:~/anahtar.json`
   Sonra sunucuda `~/baun-staj/.env`'i düzenleyin (anahtarı sohbete ya da repoya koymayın). `.env`
   `.env.example`'dan kopyalandıysa `GOOGLE_*` satırları boş olarak zaten vardır: yenisini eklemeyin, onları doldurun.
   **İki değişken de gerekir** (`GOOGLE_SHEETS_ID` ve anahtar); biri boşsa uyarı vermeden deneme modunda kalır.

```bash
cd ~/baun-staj
sed -i "s|^GOOGLE_SERVICE_ACCOUNT_JSON=.*|GOOGLE_SERVICE_ACCOUNT_JSON=$(base64 -w0 ~/anahtar.json)|" .env
sed -i "s|^GOOGLE_SHEETS_ID=.*|GOOGLE_SHEETS_ID=https://docs.google.com/spreadsheets/d/<tablo-kimliği>/edit|" .env
rm ~/anahtar.json                          # anahtar dosyasını silin (PC'deki indirilenler klasöründekini de)
grep -c -E '^(GOOGLE_SHEETS_ID|GOOGLE_SERVICE_ACCOUNT_JSON)=.' .env   # 2 yazmalı; azsa satır yoktur, nano .env ile ekleyin
```

5. `docker compose up -d api` (`restart` yetmez: `.env`'yi yeniden okumaz). Anahtar bozuksa api açılışta
   "Google servis hesabı anahtarı JSON olarak okunamadı" ile kapanır: `docker compose logs api`. Düğmeye basınca hata
   çıkarsa ileti nedenini söyler (ör. tablo paylaşılmamışsa "Düzenleyici olarak paylaşın", yanlış kimlikte
   "GOOGLE_SHEETS_ID doğru mu?"). Deneme modunda yazılan dosyalar: `docker compose exec api ls /data/storage/sheets-outbox`.

## 5e. Sohbet asistanı (ek ayar gerekmez)

Asistan, Evren anahtarı eklendiğinde aynı anahtarla gömme (`qwen3-embedding-8b`), yeniden sıralama
(`qwen3-reranker-8b`) ve sohbet (`LLM_TEXT_MODEL`, varsayılan `gemma-4-31b`) modellerini kullanır. Anahtar yoksa
yerel gömmeyle çalışır, cevap yerine ilgili kaynakları ve tarih hesaplarını gösterir. Vektör araması için
`pgvector/pgvector` imajı yeterlidir. İsteğe bağlı ayarlar:

```bash
LLM_EMBEDDING_MODEL=qwen3-embedding-8b   # "none": yalnız metin araması
LLM_RERANK_MODEL=qwen3-reranker-8b       # "none": yeniden sıralama yok
ASSISTANT_HOURLY_LIMIT=30                # kullanıcı başına saatlik soru sınırı
```

Bilgi tabanı `config/bilgi-tabani/*.md` dosyalarıdır; açılışta indekslenir. Model değişince bütün parçalar yeniden
gömülür. Komisyon sağ alttaki asistan balonundaki **Bilgi tabanı** düğmesinden yeniden indeksleyebilir, SSS ekleyebilir ve cevapsız
soruları görebilir. Durum: `docker compose logs api | grep "Asistan bilgi tabanı"`.

## 6. Başlat

```bash
docker compose up -d --build              # ilk derleme birkaç dakika sürer
docker compose ps                         # dört servis de "running" / "healthy" olmalı
docker compose exec api node dist/scripts/seed.js   # demo kullanıcıları, örnek veri, 3 onaylı örnek başvuru ve defterli 2 bitmiş staj
curl -s localhost:8080/api/health         # HTTP_PORT neyse; {"ok":true,"llm":"mock",...}
```

Yönetici hesabını açın (bir kez). Komut, parolanızı belirleyeceğiniz tek kullanımlık bağlantıyı yazar; bağlantı parola
yerine geçer, kimseyle paylaşmayın:

```bash
docker compose exec api node dist/scripts/yonetici.js --eposta SIZIN_EPOSTANIZ --ad "Ad Soyad"
```

Bağlantı `http://SUNUCU_ADRESI/...` ile başlıyorsa `PUBLIC_URL` boştur; o kısmı sitenin adresiyle değiştirin. Parolayı
unutursanız aynı komutu `--eposta` ve `--ad` olmadan çalıştırın. Öğrenciler giriş sayfasından kendileri kaydolur;
akademisyenleri **Yönetim → Davet et** ile çağırırsınız. E-posta ulaşmazsa **Parola bağlantısı** üretip elden iletirsiniz. Örnek kişiler de (Ayşe, Mehmet, komisyon...) bağlantı verilene kadar giriş yapamaz.
Anahtar eklendiyse `llm` değeri `openai-compatible` olmalı; değilse `.env`'deki `LLM_PROVIDER` satırını kontrol edip
`docker compose up -d api` çalıştırın.

## 6b. HTTPS (80 ve 443 başka uygulamalardayken)

HTTPS yokken parola ve belgeler ağda şifresiz gider; aynı Wi-Fi'daki biri okuyabilir. Tailscale Funnel (ücretsiz, beta)
siteyi `https://baun-staj.<tailnet>.ts.net` adresinden, standart 443 portuyla açar. Bağlantıyı sunucu dışarı doğru
kurduğu için sunucuda port açılmaz, 80 ve 443'e dokunulmaz. Sertifika kendiliğinden alınır ve yenilenir. Şifre
sunucudaki container'da çözülür; Tailscale içeriği göremez. Ziyaretçilerin Tailscale kurması gerekmez.

1. [login.tailscale.com](https://login.tailscale.com)'da hesap açın (GitHub ya da Google ile).
2. **DNS** sayfasında *MagicDNS*'in açık olduğuna bakın, *HTTPS Certificates*'ı açın ve **Tailnet DNS name**'i
   (`tailXXXX.ts.net`) not edin.
3. **Access controls** sayfasındaki *Funnel* bölümünde **Add Funnel to policy** deyin.
4. **Settings → Keys → Generate auth key**: seçenekleri kapalı bırakıp üretin. Anahtarı sohbete ya da repoya yapıştırmayın.
5. Sunucuda `cd ~/baun-staj && nano .env` ile ekleyin:
   ```bash
   COMPOSE_FILE=docker-compose.yml:docker-compose.tailscale.yml
   HTTPS_ADRESI=baun-staj.tailXXXX.ts.net
   TS_AUTHKEY=...
   ```
6. Başlatın ve durumu görün:
   ```bash
   docker compose up -d --build
   docker compose exec tailscale tailscale funnel status    # adresin yanında "Funnel on" yazmalı
   ```
   Adresin internete yayılması 10 dakikayı, ilk açılış sertifika alındığı için birkaç saniyeyi bulabilir. Funnel
   durumundaki ad `HTTPS_ADRESI`'nden farklıysa (ör. `baun-staj-1`) `.env`'dekini düzeltip komutu yineleyin.
7. **Machines** sayfasında `baun-staj` → **Disable key expiry**. Yapılmazsa bağlantı 180 gün sonra kopar.
8. Siteyi kullanılacak ağlardan (ör. kampüs) açıp giriş yapın. Çalışıyorsa `.env`'e `HTTP_YONLENDIR=evet` ekleyip
   `docker compose up -d` çalıştırın: eski `http://SUNUCU_IP:8080` adresi artık HTTPS'e gider. O zamana kadar iki adres de çalışır.

Güvenli çerez ve `PUBLIC_URL` kendiliğinden ayarlanır; otomatik dağıtım `COMPOSE_FILE` satırı sayesinde aynı düzeni
kullanır. Geri dönmek için eklenen satırları silip `docker compose up -d --remove-orphans` çalıştırın.

## Günlük işler

```bash
docker compose logs -f api                # API günlükleri
git pull && docker compose up -d --build  # güncelleme (göçler açılışta otomatik uygulanır)
docker compose exec api node dist/scripts/seed.js   # yeni başlangıç verisini ekler, örneklerin kaybolan dosyalarını onarır
E2E_PAROLA=... BASE_URL=http://157.173.119.163:8080 pnpm e2e        # (kendi bilgisayarınızdan) canlıya duman testi, veri yazmaz
docker compose exec yedek bash /yedek/yedekle.sh     # hemen yedek al (her gece 03.00'te kendiliğinden alınır)
```

Akademik takvim otomatik çekilmez; komisyon **Takvim** ekranında "Takvimi şimdi çek"e basınca yalnız içinde
bulunulan yılın takvimi okunur. Sunucu takvim sayfasına erişemezse aynı ekrandan PDF yüklenebilir ya da tarihler
elle girilebilir.

Yüklenen belgeler `storage` adlı Docker biriminde, veritabanı `pgdata` biriminde durur; `docker compose down`
bunları silmez (`down -v` siler). `docker-compose.yml` API'ye her zaman `STORAGE_DIR=/data/storage` verir;
`.env`'deki `STORAGE_DIR=./storage` yalnız yerel geliştirme içindir ve compose'da etkisizdir. (2026-12-21'e kadar
`.env` değeri birimi eziyordu: dosyalar container içine yazılıp her `--build`'de siliniyordu.) Birimin dolu olduğunu
görmek için: `docker compose exec api ls /data/storage`.

API kök kullanıcıyla çalışmaz (uid 1000). `depo-izni` servisi her `docker compose up`'ta `storage` biriminin sahibini ayarlayıp
kapanır; `docker compose ps -a`'da "Exited (0)" görünmesi normaldir. API'nin belleği 3 GB ile sınırlıdır (`mem_limit`).

## Yedekler

`yedek` servisi her gece 03.00'te (TR) veritabanını ve yüklenen dosyaları birlikte yedekler; ek kurulum gerekmez. Sunucu o
saatte kapalıysa açılınca alır. Her dağıtımdan önce de bir yedek alınır. Son 48 saatin hepsi, son 7 günün ve son 4 haftanın en
yeni yedeği saklanır. Yedek alınamazsa saatte bir yeniden denenir ve komisyona günde bir bildirim gider; `docker compose ps`'te
servis `unhealthy` görünür.

```bash
docker compose logs --tail 20 yedek             # son yedekler
docker compose run --rm geri-yukle              # yedekleri listele
docker compose cp "yedek:/yedekler/<yedek adı>" .   # yedeği bulunduğunuz klasöre çıkar (oradan bilgisayarınıza indirin)
```

**Yedekler sunucunun kendi diskindedir** (`yedekler` Docker birimi): hatalı göçe, yanlış silmeye ve bozulmaya karşı korur,
sunucunun ya da diskin kaybına karşı korumaz. Ara sıra bir yedeği kendi bilgisayarınıza indirin. Yedekte öğrencilerin kişisel
verisi vardır; repoya ya da herkese açık bir yere koymayın. `docker compose down -v` yedekleri de siler.

Geri yükleme (yedekten sonraki tüm değişiklikler gider; önce o anki durum da yedeklenir):

```bash
docker compose stop api
docker compose run --rm geri-yukle <yedek adı>   # ör. 2026-12-24T000003Z (ad UTC saatidir)
docker compose start api
```

Veritabanı şu anki durumu yedeklenemeyecek kadar bozuksa sona `--yedeksiz` ekleyin. Hatalı bir göçten dönüyorsanız kodu da eski
sürüme alın, yoksa API açılışta aynı göçü yeniden uygular.

## 7. Otomatik dağıtım (GitHub Actions)

`.github/workflows/deploy.yml`, `main`'e birleşen her PR'da CI (typecheck, test, build) **başarıyla bitince** sunucuya
SSH ile bağlanır ve `~/baun-staj` içinde şunu çalıştırır: yedek → `git merge --ff-only <commit>` → `docker compose up -d --build`
→ API sağlık kontrolü (`/api/health`, en çok 5 dk) → `docker compose exec -T api node dist/scripts/seed.js`.
CI düşerse dağıtım olmaz. Yalnız bu klasördeki Compose projesine dokunur; 80/443'teki diğer servisler etkilenmez.
Elle yeniden dağıtmak için: GitHub → **Actions → Deploy → Run workflow**.

Bir kez yapılacak kurulum (sunucuya her zamanki kullanıcınızla SSH ile girip):

1. Yalnız dağıtım için bir anahtar üretin ve yetkilendirin:
   ```bash
   ssh-keygen -t ed25519 -N "" -C github-deploy-baun-staj -f ~/.ssh/baun_staj_deploy
   cat ~/.ssh/baun_staj_deploy.pub >> ~/.ssh/authorized_keys
   whoami                                  # VPS_USER
   ssh-keyscan 157.173.119.163 2>/dev/null # VPS_KNOWN_HOSTS (tüm satırlar)
   cat ~/.ssh/baun_staj_deploy             # VPS_SSH_KEY (BEGIN/END satırları dahil)
   ```
2. GitHub → repo **Settings → Secrets and variables → Actions → New repository secret** ile ekleyin:

   | Secret | Değer |
   | --- | --- |
   | `VPS_HOST` | `157.173.119.163` |
   | `VPS_USER` | `whoami` çıktısı (`docker` grubunda olmalı) |
   | `VPS_SSH_KEY` | `cat ~/.ssh/baun_staj_deploy` çıktısının tamamı |
   | `VPS_KNOWN_HOSTS` | `ssh-keyscan` çıktısı (isteğe bağlı; yoksa her seferinde taranır, uyarı verir) |
   | `VPS_PORT` | yalnız SSH 22 değilse |

3. Özel anahtarı sunucudan silin (kopyası artık yalnız GitHub'da): `rm ~/.ssh/baun_staj_deploy`.
4. **Actions → Deploy → Run workflow** ile bir kez deneyin; özet sayfasında yeni commit ve sağlık yanıtı görünür.

İş "Load key ... error in libcrypto" ya da "VPS_SSH_KEY okunamadı" ile düşerse secret'a özel anahtar eksik ya da
bozuk yapıştırılmıştır (açık anahtar, eksik satır, parola korumalı anahtar). Tek satıra düşen yapıştırma ve Windows
satır sonları kendiliğinden düzeltilir. İş günlüğündeki "Anahtar parmak izi" sunucudaki
`ssh-keygen -lf ~/.ssh/baun_staj_deploy.pub` çıktısıyla aynı olmalı; değilse anahtarı yeniden üretip secret'ı güncelleyin.

Anahtarı iptal etmek için `~/.ssh/authorized_keys`'ten `github-deploy-baun-staj` satırını silin.
Sunucudaki çalışma kopyasında elle değişiklik varsa `git merge --ff-only` durur ve iş kırmızı biter; `git status` ile
bakıp temizleyin (`.env` git'te olmadığından etkilenmez).

## 8. Oracle'a taşıma ve `staj.bugrayildirim.tr`

Karar (Buğra, 2026-12-27): uygulama `157.173.119.163`'ten Oracle sunucusuna taşınır ve `https://staj.bugrayildirim.tr`
adresinden açılır. Game jam uygulaması da sonra aynı sunucuya, `jam.bugrayildirim.tr`'ye taşınacak; bu yüzden 80 ve 443 bu
projenin değil, sunucuya kurulu ortak bir Caddy'nindir (`infra/kapi/Caddyfile`). Uygulama yalnız `127.0.0.1:8080`'i dinler.

Oracle sunucusu (2026-12-27): Ubuntu 24.04, ARM (`aarch64`), 11 GB bellek (8,3 GB kullanılabilir), 89 GB boş disk, 80 ve 443 boş,
kullanıcı `ubuntu`. **25565'teki Minecraft (`java`) çalışmaya devam etmeli:** durdurmayın, sunucuyu yeniden başlatmayın,
güvenlik duvarı kurallarını topluca silip yeniden yüklemeyin (`iptables -F`, `iptables-restore`, `ufw enable`).

Hazır olanlar (2026-12-27): genel IP `130.162.62.55`, Docker ve Caddy kurulu, 3. adım yapıldı, 4 GB takas alanı eklendi (Minecraft 8 GB'a,
API 3 GB'a çıkabilir), kod `~/baun-staj`'da ve imajlar ARM'da derlendi. Kalanlar: 1, 2 ve 5-10. Yedekle taşıma ve ortak Caddy
düzeni aynı makinede iki Compose projesiyle denendi; Oracle'da ve gerçek sertifikayla denenmedi. Komutlarda `<yedek adı>` 5. adımın çıktısıdır.

1. **Oracle ağı** (panel). *Subnet → Security List → Add Ingress Rules*: kaynak `0.0.0.0/0`, TCP, hedef port `80,443`. Var olan
   kuralları silmeyin. Sunucunun genel IP'si *Reserved* değilse sunucu durdurulup açılınca değişebilir.
2. **DNS** (METUnic, alan adı aktif olunca). *Alan Adlarım → DNS → DNS Kayıtları*: ad `staj`, tür `A`, değer Oracle'ın genel
   IP'si. `getent hosts staj.bugrayildirim.tr` bu IP'yi yazmadan 7. adıma geçmeyin; sertifika alınamaz.
3. **Sunucunun güvenlik duvarı** (Oracle). Oracle'ın Ubuntu imajı SSH dışındaki portları kapatır. İlk komut kuralı hemen, ikincisi
   yeniden başlatmalar için dosyaya ekler:
   ```bash
   sudo iptables -I INPUT 1 -p tcp -m multiport --dports 80,443 -j ACCEPT
   sudo cp /etc/iptables/rules.v4 /etc/iptables/rules.v4.yedek
   sudo sed -i '0,/^-A INPUT/s//-A INPUT -p tcp -m multiport --dports 80,443 -j ACCEPT\n-A INPUT/' /etc/iptables/rules.v4
   sudo iptables-restore --test < /etc/iptables/rules.v4 && grep -n 'dports 80,443' /etc/iptables/rules.v4
   ```
4. **Docker ve kod** (Oracle). Docker yoksa 1. bölümdeki gibi kurup oturumu yenileyin, sonra:
   ```bash
   git clone https://github.com/sbugrayy/baun-staj.git ~/baun-staj
   ```
5. **Eski sunucuyu durdurup yedek alın** (eski sunucu). Bundan sonra yazılan veri taşınmaz ve iki sunucu aynı Telegram botunu
   dinleyemez; bu yüzden API kapalı kalır. Taşıma bitene kadar `main`'e PR birleştirmeyin, dağıtım eski API'yi yeniden açar.
   ```bash
   cd ~/baun-staj && docker compose stop api
   docker compose exec yedek bash /yedek/yedekle.sh          # "Yedek alındı: <yedek adı>"
   mkdir -m 700 ~/tasima
   docker compose cp "yedek:/yedekler/<yedek adı>" ~/tasima/
   cp .env ~/tasima/.env && chmod 600 ~/tasima/.env
   ```
   `~/tasima` klasörünü Oracle'da `~/tasima`'ya kopyalayın: Oracle'dan `scp -r ESKI_KULLANICI@157.173.119.163:tasima ~/` ya da
   MobaXterm'in dosya paneliyle (gizli `.env` de gitmeli). İçinde anahtarlar ve kişisel veri var; repoya, sohbete ya da buluta koymayın.
6. **Geri yükleyip başlatın** (Oracle):
   ```bash
   cd ~/baun-staj && git pull && cp ~/tasima/.env .env && chmod 600 .env
   sed -i -E '/^(COMPOSE_FILE|HTTPS_ADRESI|HTTP_PORT|SITE_ADDRESS)=/d' .env
   printf '\nCOMPOSE_FILE=docker-compose.yml:docker-compose.https.yml\nHTTPS_ADRESI=staj.bugrayildirim.tr\nHTTP_PORT=8080\n' >> .env
   docker compose up -d db yedek
   docker compose cp ~/tasima/<yedek adı> yedek:/yedekler/
   docker compose run --rm geri-yukle <yedek adı> --yedeksiz   # yeni veritabanı boş; "Geri yüklendi" yazmalı
   docker compose up -d --build
   curl -s http://localhost:8080/api/health                    # {"ok":true,"llm":"openai-compatible",...}
   ```
   `geri-yukle` "bağlı istemci var" derse ilk otomatik yedek sürüyordur; birkaç saniye sonra yineleyin. `PUBLIC_URL` ve güvenli
   çerez `HTTPS_ADRESI`'nden ayarlanır; `.env`'deki eski `PUBLIC_URL` satırı etkisizdir.
7. **HTTPS kapısı** (Oracle). Caddy'yi [resmi apt deposundan](https://caddyserver.com/docs/install#debian-ubuntu-raspbian) kurun, sonra
   `~/baun-staj` içinde:
   ```bash
   sudo cp infra/kapi/Caddyfile /etc/caddy/Caddyfile
   sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy
   sudo journalctl -u caddy --since -5min | grep -iE "certificate obtained|error"
   curl -s https://staj.bugrayildirim.tr/api/health
   ```
   Dağıtım bu dosyayı kopyalamaz; değişirse komutları yineleyin.
8. **Deneyin:** kampüs ağından ve telefon internetinden açın; giriş yapın, eski bir belgeyi indirin, "Parolamı unuttum"
   e-postasındaki bağlantının `https://staj.bugrayildirim.tr` ile başladığına bakın. Sonra yönetici parolasını yenileyin
   (eski adreste ağdan şifresiz geçti).
9. **Otomatik dağıtımı çevirin:** 7. bölümdeki anahtar adımını Oracle'da yapıp (`ssh-keyscan`'e Oracle'ın IP'siyle) `VPS_HOST`,
   `VPS_USER` (`ubuntu`), `VPS_SSH_KEY` ve varsa `VPS_KNOWN_HOSTS` secret'larını yenileyin; **Actions → Deploy → Run workflow** ile deneyin.
10. **Temizlik:** iki sunucudaki `~/tasima` klasörünü silin. Eski sunucuda birkaç gün sonra `docker compose down` yeter
    (`-v` eklemeyin: eski veri, taşımanın sorunsuz olduğundan emin olana kadar dursun). Oradaki diğer projelere dokunmayın.

Geri dönmek için: Oracle'da `docker compose stop api`, eski sunucuda `docker compose start api`; site yine
`http://157.173.119.163:8080`'dedir. Oracle'da o arada yazılan veri eski sunucuya geçmez.

Site dışarıdan açılmıyorsa ama Oracle'ın içinden `curl -sI -H 'Host: staj.bugrayildirim.tr' http://localhost/` 308 dönüyorsa 1. adımdaki
ağ kuralına ve 3. adımdaki güvenlik duvarına bakın.

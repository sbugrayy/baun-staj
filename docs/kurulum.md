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

## 2. 80 ve 443 portları boş mu?

```bash
sudo ss -tlnp | grep -E ':(80|443) '
```

Çıktı boşsa devam edin. nginx ya da apache görünüyorsa durdurun (`sudo systemctl disable --now nginx`) ya da
`docker-compose.yml` içinde `web` servisinin portlarını değiştirin. Güvenlik duvarı açıksa:

```bash
sudo ufw allow 80,443/tcp
```

## 3. Repoyu klonla

```bash
git clone https://github.com/sbugrayy/baun-staj.git
cd baun-staj
```

## 4. `.env` dosyasını hazırla

```bash
cp .env.example .env
chmod 600 .env
sed -i "s|^NODE_ENV=.*|NODE_ENV=production|" .env
sed -i "s|^SESSION_SECRET=.*|SESSION_SECRET=$(openssl rand -hex 32)|" .env
sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -hex 24)|" .env
```

Sonra adrese göre **birini** seçin:

- **Alan adı varsa** (önerilen): DNS'te alan adının A kaydını VPS'in IP adresine yönlendirin, sonra
  ```bash
  sed -i "s|^SITE_ADDRESS=.*|SITE_ADDRESS=staj.ornekalan.com|" .env
  ```
  Caddy ilk istekte Let's Encrypt sertifikasını kendisi alır.
- **Yalnızca IP ile** (http, sertifikasız): oturum çerezinin HTTPS'siz çalışması için
  ```bash
  sed -i "s|^COOKIE_SECURE=.*|COOKIE_SECURE=false|" .env
  ```
  `SITE_ADDRESS=:80` olarak kalır.

## 5. Evren API anahtarı

1. Evren panelinde **API Anahtarları** sayfasından anahtar oluşturun (`evren_llm_...`).
2. Anahtarı sunucuda geçmişe yazılmadan bir değişkene alın ve kullanım şartlarını bir kez onaylayın:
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

Anahtarı sohbete, koda ya da GitHub'a yapıştırmayın; yalnızca bu `.env` dosyasında durur (git'e girmez).
Anahtarı henüz eklemek istemiyorsanız bu adımı atlayın: uygulama `LLM_PROVIDER=mock` ile çalışır, belge maddeleri
"kontrol edilemedi" olarak komisyona düşer.

## 6. Başlat

```bash
docker compose up -d --build              # ilk derleme birkaç dakika sürer
docker compose ps                         # üç servis de "running" / "healthy" olmalı
docker compose exec api node dist/scripts/seed.js   # demo kullanıcıları ve örnek veri
curl -s localhost/api/health              # {"ok":true,"llm":"openai-compatible",...}
```

Tarayıcıdan alan adını ya da `http://SUNUCU_IP` adresini açın ve bir test kullanıcısı seçerek girin.
`llm` değeri `mock` görünüyorsa `.env`'deki `LLM_PROVIDER` satırını kontrol edip `docker compose up -d api` çalıştırın.

## Günlük işler

```bash
docker compose logs -f api                # API günlükleri
git pull && docker compose up -d --build  # güncelleme (göçler açılışta otomatik uygulanır)
docker compose exec db pg_dump -U staj staj > yedek-$(date +%F).sql   # veritabanı yedeği
```

Yüklenen belgeler `storage` adlı Docker biriminde, veritabanı `pgdata` biriminde durur; `docker compose down`
bunları silmez (`down -v` siler).

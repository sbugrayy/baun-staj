# Çalışma akışı

## Branch ve commit

- Her iş `main`'den açılan kendi branch'inde (`claude/<konu>` ya da oturumun verdiği ad). Küçük düzeltmeler (belge, metin,
  yorum, küçük kod düzeltmesi) PR'sız doğrudan `main`'e commit edilir (Buğra, 2026-12-28). `main` canlıya çıktığı için kod
  değiştiyse önce `pnpm typecheck && pnpm test && pnpm build` geçer. Yeni özellik, göç ve büyük değişiklik PR ister.
- Commit mesajı Türkçe, emir kipinde, tek konu ("Defter son teslim tarihini ayarlardan oku").
- `.env`, anahtar, gerçek kişisel veri, `graphify-out/`, `storage/` commit'e girmez (`.gitignore`'da).

## PR öncesi kontrol (her PR)

`/pr-oncesi` skill'i bu listeyi yürütür. Her adımın bitti sayılma koşulu yanında.

1. **Testler:** `pnpm typecheck && pnpm test && pnpm build` hatasız biter. Testler gerçek PostgreSQL ister
   (`docs/mimari.md` → Yerel geliştirme). Yeni iş kuralının en az bir testi vardır.
2. **Göç numarası:** yeni göç varsa numarası `origin/main` ve açık PR'larda kullanılmamıştır.
3. **Grafik:** `graphify update .` çalışmıştır ve çıktısında hata yoktur. (Grafik git'e girmez; CI her PR'da
   yeniden üretir.)
4. **Belgeler:** diff'teki her yeni kural, Buğra/hoca kararı, ortam değişkeni, göç, rota ve kullanıcıya görünen
   özellik ilgili belgede yazılıdır:
   - iş kuralı / karar → `docs/is-kurallari.md` (tarih ve karar sahibiyle)
   - mimari, göç, LLM → `docs/mimari.md`
   - yeni ortam değişkeni → `.env.example` + gerekiyorsa `docs/kurulum.md`
   - kullanıcıya görünen özellik → `README.md` modül tablosu
   - her PR → `docs/durum.md` (açık PR satırı, VPS'e gereken adım)
   - her oturumda bilinmesi gereken yeni bir ilke → `CLAUDE.md` (kısa tut; ayrıntı docs/'a)
   Bayat satır görürsen sil ya da düzelt.
5. **Ekran görüntüsü:** arayüz değiştiyse uygulamayı çalıştırıp ekran görüntüsü alınmıştır.

## Uçtan uca test

- **Duman testi** (veri yazmaz): `pnpm e2e` yerel `pnpm dev`'e (:5173), `BASE_URL=https://staj.bugrayildirim.tr pnpm e2e`
  canlıya bakar (canlıda parolalı giriş vardır: yönetici panelinden dört örnek hesaba aynı parola verilip `E2E_PAROLA`
  ile geçirilir, yoksa testler atlanır). Her rolle sayfaları gezer (5xx, konsol hatası, yanlış role açılan sayfa), staj bürosuna gidecek
  belgelerin diskte olduğunu ve asistanın defter son teslimini hesapladığını denetler. `e2e/responsive.spec.ts` sayfaların
  360, 820 ve 1100 px'te yana taşmadığını, telefon menüsünü ve açılış sayfasındaki 20 iş günü hesabını denetler.
  `e2e/tema-rehber.spec.ts` koyu ve açık temada yazı karşıtlığını, rehberin her rolde bütün adımlarını ve telefonda takvimin yazıya
  binmediğini denetler. Testler `e2e/`, ayar
  `playwright.config.ts`. Bulut konteyner canlının :8080 portuna erişemez; canlı test Buğra'nın bilgisayarındaki
  Playwright MCP'si (Claude masaüstü eklentisi) ya da onun terminalinden çalışır.
- **Tam akış, otomatik** (`pnpm e2e:akis`, ~25 sn, CI'da her PR'da): `e2e/akis/`, ayar `playwright.akis.config.ts`. Kendi
  API'sini (:3100, `apps/api/test/e2e-server.ts`) ve web'ini (:5174) açar, `staj_e2e` veritabanını her seferinde sıfırlar
  (bir kez `createdb staj_e2e`; adı `_e2e` ile bitmeyen veritabanını reddeder). Sunucu saati testten ileri alınır:
  takvim onayı → başvuru → ön kontrol → komisyon → büro → imzalı EK-1 → defter → sicil → arşiv; ayrıca ısrar, mazeret,
  eşzamanlı istekler, bozuk dosyalar her uç × rol yetki tablosu ve parolalı giriş, yönetici paneli, davet, öğrenci kaydı (`04-yonetici`). LLM, e-posta, Telegram, Sheets deneme modundadır.
  Yeni uç eklenince `03-yetkiler.spec.ts` tablosuna satır eklenir.
- **Tam akış, elle** (veri yazar, canlıda yalnız Buğra onaylayınca): `/canli-test` skill'i adımları ve sahte belge
  üretimini anlatır. İlk tur 2026-12-20'de yapıldı; bulgular ve düzeltmeler PR'da.
- Arayüzü değiştiren PR'da duman testini yerelde çalıştır.

## PR

- Taslak olarak aç; başlık Türkçe ve sonucu anlatır.
- Gövde bölümleri: **Özet** (ne değişti, neden), **Varsayımlar** (doğrulanamayanlar), **Test** (çalıştırılan komutlar
  ve test sayıları), **VPS'te** (gereken adımlar: `git pull && docker compose up -d --build`, yeni `.env` değerleri).
- CI (`.github/workflows/ci.yml`) typecheck, test, build ve graphify işlerini çalıştırır; grafik "graphify" artifact'i
  olarak indirilebilir (`graph.html` tarayıcıda açılır).
- **Birleştirme Buğra'nın onayıyla olur** ve birleştirme dağıtım demektir: `main`'e giren commit CI geçince
  `.github/workflows/deploy.yml` ile VPS'e otomatik çıkar (`git pull`, `docker compose up -d --build`, seed). Onayı tek
  seferde, kısa bir soruyla iste. PR gövdesindeki **VPS'te** bölümüne yalnız otomatiğin yapamadığını yaz (yeni `.env`
  değeri, elle silinecek kayıt). Dağıtım sonucu: Actions → Deploy.

## Proje hafızası

Claude projesinde çalışırken öğrenilen kalıcı bilgi (Buğra kararı, erişim engeli, ortam durumu) hem proje hafızasına
hem bu repodaki ilgili belgeye yazılır; repo, Buğra'nın yerel oturumlarının da gördüğü tek kaynaktır.

## Claude Code eklentileri

`.claude/settings.json` projede şu eklentileri etkinleştirir (ilk açılışta Claude Code kurmayı önerir):
`supermatt`, `mattpocock-skills`, `claude-code-setup`, `claude-md-management`, `frontend-design`, `ui-ux-pro-max`,
`gsap-skills` (GreenSock'un resmi paketi).
Repo içi skill'ler `.claude/skills/` altında: `graphify`, `pr-oncesi`, `canli-test` (uçtan uca test). Dışarıdan alınan
tasarım skill'leri de orada: `impeccable`, `motion-design` (LottieFiles), `threejs-*`; kaynak ve lisans
`.claude/skills/KAYNAKLAR.md`. Bunlar `.graphifyignore` ile grafiğin dışında.

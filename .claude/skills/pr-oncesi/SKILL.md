---
name: pr-oncesi
description: Bu repoda PR açmadan, PR'a yeni commit itmeden ya da birleştirme istemeden önce çalıştır. Testleri, göç numarasını, graphify grafiğini ve CLAUDE.md/docs güncelliğini denetler.
---

# PR öncesi denetim

Her adım bitti sayılma koşuluna ulaşmadan sonrakine geçme. Sonunda kısa bir rapor yaz: her adım için ✓ ya da ne yapıldı.

1. **Değişikliği gör:** `git fetch origin main && git diff --stat origin/main...HEAD` ve `git diff origin/main...HEAD`.
   Bitti: diff'teki her dosyanın neden değiştiğini biliyorsun.

2. **Testler:** `pnpm typecheck && pnpm test && pnpm build`. Postgres kapalıysa `docs/mimari.md` → Yerel geliştirme.
   Bitti: üçü de hatasız; yeni iş kuralının testi var. Başarısız testleri düzeltip yalnız onları yeniden çalıştır.

3. **Göç numarası:** diff yeni bir `apps/api/migrations/NNN_*.sql` ekliyorsa, aynı `NNN` `origin/main`'de ya da açık
   PR'larda (`gh api repos/sbugrayy/baun-staj/pulls?state=open` → her birinin dosyaları) yok.
   Bitti: numara benzersiz ya da yeniden numaralandı.

4. **Grafik:** `graphify update .` Bitti: komut "Rebuilt" ya da "up to date" ile bitti, hata yok. `graphify-out/`
   commit'e girmez.

5. **Belgeler:** diff'teki her yeni kural, Buğra/hoca kararı, ortam değişkeni, göç, rota ve kullanıcıya görünen
   özellik için `docs/calisma-akisi.md` → "PR öncesi kontrol" 4. maddedeki eşlemeye göre hedef belgeyi güncelle.
   `docs/durum.md`'yi her PR'da güncelle (bu PR'ın satırı, VPS'e gereken adım, biten işler). `CLAUDE.md`'ye yalnız
   her oturumda gereken ilke girer; ayrıntı docs/'a. Gördüğün bayat satırı düzelt.
   Bitti: diff'teki her değişiklik ya bir belgede yazılı ya da belge gerektirmiyor; nedenini söyleyebiliyorsun.

6. **Commit ve PR gövdesi:** belge değişikliklerini commit'le. PR gövdesi: Özet, Varsayımlar, Test (komutlar ve test
   sayıları), VPS'te (gereken adımlar). Bitti: gövde bu dört bölümü içeriyor.

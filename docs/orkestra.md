# AI orkestrası: Claude şef

Claude Code planlar, karar verir ve gözden geçirir. Terminalden iki yardımcı çağrılabilir:

| Yardımcı | Ne için | Ne için asla |
| --- | --- | --- |
| `agy` (Antigravity CLI) | Küçük, bilinen bir dosya kümesinde kod yazmak ya da değiştirmek | Komut çalıştırmak, serbest keşif |
| `opencode` ajanı `analyst` | Büyük dosyaları (tasarım HTML çıktısı, log, uzun belge) okuyup özetlemek, şefin bağlamını doldurmasın diye | Herhangi bir şey yazmak |

Mimari, plan, inceleme ve testler şefte kalır. agy'nin uyduğu kurallar [AGENTS.md](../AGENTS.md) dosyasındadır.

## agy'ye kod işi vermek

1. `git status` temiz olsun; sonraki diff yalnız agy'nin işi olur.
2. `.orchestra/tasks/<id>.json` dosyasına brif yaz (`.orchestra/` git'e girmez):

   ```json
   {
     "id": "001-kisa-ad",
     "goal": "Bir iki cümle: iş bitince ne doğru olmalı.",
     "context": "agy'nin bilmesi gerekenler: tasarım kararları, API'ler, kurallar.",
     "files_to_read": ["apps/api/src/ornek/a.ts"],
     "files_to_write": ["apps/api/src/ornek/b.ts", ".orchestra/tasks/001-kisa-ad.report.md"],
     "steps": ["Somut adım 1", "Somut adım 2"],
     "acceptance": ["Gözlenebilir kontrol 1", "Gözlenebilir kontrol 2"],
     "rules": [
       "Do not run any terminal commands. Only read and write files.",
       "Follow AGENTS.md.",
       "Write a report to .orchestra/tasks/001-kisa-ad.report.md."
     ]
   }
   ```

3. agy'yi proje kökünden, uzun zaman aşımıyla (10 dakikaya kadar) çalıştır:

   ```bash
   agy -p "Read .orchestra/tasks/<id>.json and carry out that task exactly. Do not run any terminal commands; only read and write files." --model <model-id> --new-project --mode accept-edits --output-format json --settings '{"permissions":{"deny":["command(*)"]}}'
   ```

   `<model-id>` yerine `agy models` listesinden bir kimlik yaz. Model seçimi (Buğra, 2026-12-20): varsayılan Claude
   Sonnet 5.5 (`agy models`'taki sonnet kimliği, iş yüküne göre low/medium/high). Sonnet limiti dolunca Gemini Neon'a
   (`gemini-4-neon-high` bu projede çalıştı), ağır işte Gemini Carbon'a geç. Seçimi iş yüküne göre şef yapar.
   Model adları sık değişir, eski brifden kopyalama. `--new-project` her zaman verilir: agy'nin proje belleği başka
   projeye kilitlenebilir. `--output-format json` süre ve token kullanımını da verir. Çıktı boşsa sorun model değil
   izindir: `--output-format stream-json` ile hangi aracın engellendiğine bak.
4. Kabul etmeden önce incele:
   - `git status --porcelain` yalnız `files_to_write` dosyalarını göstermeli.
   - Diff'in tamamını oku, raporla karşılaştır: yanlış veri, stil bozukluğu, uydurma API.
   - `pnpm typecheck && pnpm test && pnpm build` geçmeli.
   - Testlerin geçmesi çalıştığı anlamına gelmez: testlerin hiç koşmadığı yolları (açılış, yapılandırma, bağlantı)
     kendin kontrol et; gerekirse Buğra'dan gerçek cihazda denemesini iste.
5. Küçük sorunları kendin düzelt; büyükleri için agy'ye yeni brif ver.

## Analiste sormak

```bash
opencode run --agent analyst -f yol/buyuk-dosya.html "Bu tasarım çıktısını özetle: sayfa yapısı, bileşenler, renkler, yazı tipleri, metinler. En çok 300 kelime."
```

Ham dosyayı değil özeti kullan. Analist bir dosya yazarsa dur ve Buğra'ya bildir: izinleri bozuktur.
Analistin modeli `.opencode/agent/analyst.md` içindeki `model:` satırıyla seçilir (şu an ayarlı değil; NVIDIA NIM
kurulumu isteğe bağlı).

## Sorun çıkarsa

- agy her şeyi reddediyorsa `~/.gemini/antigravity-cli/settings.json` BOM'lu olabilir. Bu dosyayı Windows
  PowerShell 5.1'de `Set-Content`/`Out-File` ile yazma. Kontrol: agent-orchestra skill'indeki
  `scripts/fix-bom.mjs --check`.
- Genel kontrol: `node <skill>/scripts/doctor.mjs --project .`. Skill bu dosyayı CLAUDE.md'deki bağlantıdan bulur
  ("Conductor instructions: docs/orkestra.md"). Bu dosya işaretsiz (Türkçe çeviri) olduğu için `apply-templates`
  onu ve CLAUDE.md'yi değiştirmez; yeniden çalıştırmak güvenlidir.
- Claude Code izinleri (`.claude/settings.json`) dardır: onaysız yalnız `agy -p "Read .orchestra/tasks/...` ve
  `opencode run --agent analyst ...` çalışır; agy'de `--dangerously-skip-permissions` ve `--mode auto` yasaktır.
  Komutu bu biçimde başlat, yoksa onay sorulur.
- Komut yasağı çağrı başınadır: `--settings '{"permissions":{"deny":["command(*)"]}}'` yalnız o çalıştırmada geçerli,
  diske yazılmaz. Buğra (2026-12-21): agy diğer projelerde komut çalıştırabilsin, agy'nin işini şef denetler; bu yüzden
  global ayarda `command(*)` yok. `.env` yasağı globaldir: `agy-guard.mjs` Buğra'nın PC'sindeki ayara
  `read_file(C:\Users\bugra\Documents\GitHub\baun-staj\.env)` yazdı (2026-12-21, denendi, çalışıyor). agy bir komutu ya
  da `.env` okumasını reddederse sebep budur: brifi o adım gerekmeyecek şekilde değiştir, komutları şef çalıştırır.

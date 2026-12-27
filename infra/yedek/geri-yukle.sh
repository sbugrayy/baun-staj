#!/usr/bin/env bash
# Yedeği geri yükler: veritabanı ve yüklenen dosyalar yedekteki hâline döner, sonrasındaki değişiklikler gider.
# Önce o anki durumun yedeğini alır (bozuk sistemde --yedeksiz ile atlanır). Adımlar: docs/kurulum.md → "Yedekler".
#   docker compose stop api
#   docker compose run --rm geri-yukle                          # yedekleri listeler
#   docker compose run --rm geri-yukle 2026-12-24T000003Z
#   docker compose start api
set -euo pipefail
umask 077
: "${YEDEK_DIR:=/yedekler}" "${DEPO_DIR:=/storage}"
dizin=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

ad="${1:-}"
if [[ -z "$ad" ]]; then
  echo "Yedekler (UTC, yeniden eskiye):"
  find "$YEDEK_DIR" -mindepth 1 -maxdepth 1 -type d -name '????-??-??T??????Z' -printf '%f\n' | sort -r
  exit 0
fi
kaynak="$YEDEK_DIR/$ad"
[[ "$ad" != */* && -f "$kaynak/SHA256SUMS" ]] || { echo "Yedek bulunamadı: $ad" >&2; exit 1; }
(cd "$kaynak" && sha256sum --check --quiet SHA256SUMS) || { echo "Yedek bozuk: $ad" >&2; exit 1; }

# API çalışırken geri yüklemek yarım yazılmış kayıtlar bırakır
bagli=$(psql -XAtc "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND backend_type = 'client backend'")
(( bagli == 0 )) || { echo "Veritabanına bağlı $bagli istemci var; önce: docker compose stop api" >&2; exit 1; }

if [[ "${2:-}" != --yedeksiz ]]; then
  echo "Şu anki durum yedekleniyor…"
  TEMIZLEME=0 bash "$dizin/yedekle.sh"
fi

# Dosyalar önce yana açılır: arşiv ya da disk sorunu varsa hiçbir şeye dokunulmadan durulur
yeni="$DEPO_DIR/.geri-yeni" eski="$DEPO_DIR/.geri-eski"
rm -rf "$yeni"
[[ ! -e "$eski" ]] || { echo "$eski duruyor: önceki geri yükleme yarım kalmış, içindekileri kontrol edin" >&2; exit 1; }
mkdir "$yeni" "$eski"
tar -C "$yeni" -xzf "$kaynak/dosyalar.tar.gz"

# Tek işlem (transaction): hata olursa veritabanı eski hâlinde kalır
{
  echo 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;'
  # PostgreSQL 17+ istemcisi, 16 sunucusunun tanımadığı bu ayarı başa yazar (CI'daki istemci sunucudan yeni)
  pg_restore --no-owner -f - "$kaynak/veritabani.dump" | sed '1,40{/^SET transaction_timeout = 0;$/d}' || echo 'SELECT 1/0; -- yedek okunamadı'
} | psql -Xq -v ON_ERROR_STOP=1 --single-transaction >/dev/null || { rm -rf "$yeni"; rmdir "$eski"; echo "Veritabanı geri yüklenemedi; hiçbir şey değişmedi" >&2; exit 1; }

find "$DEPO_DIR" -mindepth 1 -maxdepth 1 ! -name '.geri-*' -exec mv -t "$eski" {} +
find "$yeni" -mindepth 1 -maxdepth 1 -exec mv -t "$DEPO_DIR" {} +
rm -rf "$yeni" "$eski"
# Yedekteki dosyalar eski bir sahiple gelebilir; API birimin sahibiyle çalışır
chown -R --reference="$DEPO_DIR" "$DEPO_DIR"
echo "Geri yüklendi: $ad. Şimdi: docker compose start api"

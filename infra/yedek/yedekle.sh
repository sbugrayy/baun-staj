#!/usr/bin/env bash
# Tek yedek alır: $YEDEK_DIR/<UTC zaman>/{veritabani.dump,dosyalar.tar.gz,SHA256SUMS}. Yarım yedek asla görünmez
# (geçici klasöre yazılır, bitince adı değişir). Sonra eski yedekleri seyreltir.
# Elle: docker compose exec yedek bash /yedek/yedekle.sh
# Bağlantı PG* ortam değişkenlerinden gelir. TEMIZLEME=0 ise eskiler silinmez.
set -euo pipefail
umask 077
: "${YEDEK_DIR:=/yedekler}" "${DEPO_DIR:=/storage}" "${BOS_ALAN_PAYI_MB:=2048}"

mkdir -p "$YEDEK_DIR"
exec 9>"$YEDEK_DIR/.kilit"
flock -w 900 9 || { echo "Başka bir yedek 15 dakikadır sürüyor" >&2; exit 1; }
find "$YEDEK_DIR" -mindepth 1 -maxdepth 1 -type d -name '.gecici-*' -exec rm -rf {} +

# Diski doldurup veritabanını durdurmaktansa yedeği almadan hata ver
db_mb=$(psql -XAtc 'SELECT pg_database_size(current_database()) / 1048576')
depo_mb=$(du -sm "$DEPO_DIR" | cut -f1)
bos_mb=$(df -Pm "$YEDEK_DIR" | awk 'NR==2 {print $4}')
if (( bos_mb < db_mb + depo_mb + BOS_ALAN_PAYI_MB )); then
  echo "Diskte yer yok: boş ${bos_mb} MB, gereken $((db_mb + depo_mb + BOS_ALAN_PAYI_MB)) MB" >&2
  exit 1
fi

ad=$(date -u +%Y-%m-%dT%H%M%SZ)
gecici="$YEDEK_DIR/.gecici-$ad"
trap 'rm -rf "$gecici"' EXIT
mkdir "$gecici"

pg_dump -Fc --no-owner -f "$gecici/veritabani.dump"
pg_restore --list "$gecici/veritabani.dump" >/dev/null
# tar 1: okurken değişen/silinen dosya (uygulama çalışıyor), yedek yine geçerli. 2: gerçek hata.
kod=0
tar -C "$DEPO_DIR" --warning=no-file-changed --exclude='./.geri-*' -czf "$gecici/dosyalar.tar.gz" . || kod=$?
(( kod <= 1 )) || { echo "Dosyalar arşivlenemedi (tar $kod)" >&2; exit 1; }
(cd "$gecici" && sha256sum veritabani.dump dosyalar.tar.gz > SHA256SUMS)
sync -f "$gecici/SHA256SUMS"
mv "$gecici" "$YEDEK_DIR/$ad"
echo "Yedek alındı: $ad ($(du -sh "$YEDEK_DIR/$ad" | cut -f1))"

[[ "${TEMIZLEME:-1}" == 0 ]] && exit 0

# Saklanan: son 48 saatin hepsi, son 7 günün ve son 4 haftanın en yeni yedeği
simdi=$(date -u +%s)
declare -A gunler=() haftalar=()
while read -r y; do
  gun=${y%%T*}
  hafta=$(date -u -d "$gun" +%G-%V)
  an=$(date -u -d "$gun ${y:11:2}:${y:13:2}:${y:15:2}" +%s)
  tut=0
  (( simdi - an < 172800 )) && tut=1
  if [[ -z "${gunler[$gun]:-}" ]] && (( ${#gunler[@]} < 7 )); then gunler[$gun]=1; tut=1; fi
  if [[ -z "${haftalar[$hafta]:-}" ]] && (( ${#haftalar[@]} < 4 )); then haftalar[$hafta]=1; tut=1; fi
  if (( ! tut )); then
    rm -rf "${YEDEK_DIR:?}/$y"
    echo "Eski yedek silindi: $y"
  fi
done < <(find "$YEDEK_DIR" -mindepth 1 -maxdepth 1 -type d -regextype posix-extended \
  -regex '.*/[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{6}Z' -printf '%f\n' | sort -r)

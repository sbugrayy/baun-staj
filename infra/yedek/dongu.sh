#!/usr/bin/env bash
# Yedek servisinin ana döngüsü: günün (UTC) yedeği yoksa alır. UTC günü 03.00'te (TR) döndüğü için yedek her gece 03.00'te
# alınır; sunucu o saatte kapalıysa açılınca alınır. Başarısız olursa saatte bir dener ve komisyona bildirir.
set -uo pipefail
: "${YEDEK_DIR:=/yedekler}"
dizin=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

while true; do
  bugun=$(date -u +%F)
  if compgen -G "$YEDEK_DIR/${bugun}T??????Z" >/dev/null; then
    sleep 300
  elif cikti=$(bash "$dizin/yedekle.sh" 2>&1); then
    echo "$cikti"
  else
    echo "YEDEK ALINAMADI: $cikti" >&2
    bash "$dizin/bildir.sh" "$cikti" || echo "Komisyona bildirilemedi" >&2
    sleep 3600
  fi
done

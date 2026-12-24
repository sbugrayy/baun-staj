#!/usr/bin/env bash
# Yedek alınamadığını komisyona sistem içi (ve bağlıysa Telegram) bildirimiyle söyler; günde en çok bir kez.
set -euo pipefail
psql -Xq -v ON_ERROR_STOP=1 -v neden="$(printf '%s' "${1:-}" | tail -n 3 | cut -c1-300)" <<'SQL'
INSERT INTO notifications (user_id, title, body, telegram_status, telegram_next_at)
SELECT id, 'Otomatik yedek alınamadı',
       'Sistemin günlük yedeği alınamadı; saatte bir yeniden denenecek. Sunucuya bakan kişiye haber verin. Neden: ' || :'neden',
       CASE WHEN telegram_chat_id IS NULL THEN 'yok' ELSE 'bekliyor' END,
       CASE WHEN telegram_chat_id IS NULL THEN NULL ELSE now() END
FROM users WHERE role = 'komisyon'
  AND NOT EXISTS (SELECT 1 FROM notifications WHERE title = 'Otomatik yedek alınamadı' AND created_at > now() - interval '20 hours');
SQL

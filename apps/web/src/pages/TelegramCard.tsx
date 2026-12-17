import { useCallback, useEffect, useState } from 'react';
import { api, errorText } from '../api';

interface Status {
  mode: 'bot' | 'dosya';
  botUsername: string | null;
  linked: boolean;
  username: string | null;
  linkedAt: string | null;
}

interface LinkCode {
  code: string;
  expiresAt: string;
  deepLink: string | null;
}

/** Bildirimler sayfasının üstündeki Telegram bağlama kartı. */
export function TelegramCard() {
  const [st, setSt] = useState<Status | null>(null);
  const [link, setLink] = useState<LinkCode | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(() => api.get<Status>('/api/telegram').then(setSt), []);
  useEffect(() => {
    refresh().catch((e) => setErr(errorText(e)));
  }, [refresh]);

  // Kod gösterilirken bota yazılıp yazılmadığını birkaç saniyede bir yokla.
  useEffect(() => {
    if (!link || st?.linked) return;
    const t = setInterval(() => refresh().catch(() => {}), 3000);
    return () => clearInterval(t);
  }, [link, st?.linked, refresh]);

  useEffect(() => {
    if (st?.linked) setLink(null);
  }, [st?.linked]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await fn();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (!st) return null;
  const mock = st.mode === 'dosya';

  return (
    <div className="card telegram-card">
      <h2>Telegram bildirimleri</h2>
      {st.linked ? (
        <>
          <p>
            ✅ Bağlı{st.username ? <> (<strong>@{st.username}</strong>)</> : null}
            {st.linkedAt && <span className="muted"> · {new Date(st.linkedAt).toLocaleString('tr-TR')}</span>}. Başvurunuzdaki gelişmeler
            buraya ek olarak Telegram'a da gönderilir.
          </p>
          <div className="actions">
            <button
              className="btn small"
              disabled={busy}
              onClick={() => run(async () => {
                await api.post('/api/telegram/test');
                setMsg(mock ? 'Deneme mesajı sırada (bot anahtarı olmadığı için sunucudaki kayda yazılır).' : 'Deneme mesajı gönderildi; Telegram\'ı kontrol edin.');
              })}
            >
              Deneme mesajı gönder
            </button>
            <button className="btn small danger" disabled={busy} onClick={() => run(async () => setSt(await api.del<Status>('/api/telegram/link')))}>
              Bağlantıyı kaldır
            </button>
          </div>
        </>
      ) : link ? (
        <>
          <p>
            {link.deepLink ? (
              <>
                Telegram'da açılan bot sohbetinde <strong>Başlat</strong>'a dokunun. Bağlantı açılmazsa{' '}
                {st.botUsername && <strong>@{st.botUsername}</strong>} botuna şu mesajı yazın:
              </>
            ) : (
              <>Bota şu mesajı gönderin:</>
            )}
          </p>
          <p className="tg-code">
            <code>/start {link.code}</code>
          </p>
          <p className="muted">Kod {new Date(link.expiresAt).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}'e kadar geçerli. Bağlanınca bu kart kendiliğinden güncellenir.</p>
          <div className="actions">
            {link.deepLink && (
              <a className="btn primary small" href={link.deepLink} target="_blank" rel="noreferrer">
                Telegram'da aç
              </a>
            )}
            {mock && (
              <button className="btn small" disabled={busy} onClick={() => run(async () => setSt(await api.post<Status>('/api/telegram/mock-start', { code: link.code })))}>
                Bağlanmayı benzet
              </button>
            )}
            <button className="btn small" onClick={() => setLink(null)}>
              Vazgeç
            </button>
          </div>
        </>
      ) : (
        <>
          <p>Ön kontrol sonucu, komisyon kararı ve staj bürosuna iletim gibi gelişmeleri Telegram'dan da almak için hesabınızı bağlayın.</p>
          <div className="actions">
            <button className="btn primary small" disabled={busy} onClick={() => run(async () => setLink(await api.post<LinkCode>('/api/telegram/link')))}>
              Telegram'ı bağla
            </button>
          </div>
        </>
      )}
      {mock && (
        <p className="notice">
          Deneme modu: sunucuda bot anahtarı (TELEGRAM_BOT_TOKEN) tanımlı değil. Mesajlar Telegram'a gitmez, sunucudaki telegram-outbox.jsonl dosyasına yazılır.
        </p>
      )}
      {msg && <p className="muted">{msg}</p>}
      {err && <p className="error">{err}</p>}
    </div>
  );
}

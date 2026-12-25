import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { TelegramCard } from './TelegramCard';

interface N {
  id: string;
  title: string;
  body: string;
  link: string | null;
  readAt: string | null;
  createdAt: string;
  telegramStatus: 'yok' | 'bekliyor' | 'gonderildi' | 'kaydedildi' | 'hata';
}

const TG_LABEL: Partial<Record<N['telegramStatus'], string>> = {
  bekliyor: 'Telegram: sırada',
  gonderildi: 'Telegram: iletildi',
  kaydedildi: 'Telegram: deneme kaydı',
  hata: 'Telegram: iletilemedi',
};

export function Notifications({ onRead }: { onRead: () => void }) {
  const [items, setItems] = useState<N[] | null>(null);
  useEffect(() => {
    api.get<N[]>('/api/notifications').then(async (n) => {
      setItems(n);
      await Promise.all(n.filter((x) => !x.readAt).map((x) => api.post(`/api/notifications/${x.id}/read`)));
      onRead();
    });
  }, [onRead]);
  return (
    <section>
      <div className="page-head">
        <h1>Bildirimler</h1>
      </div>
      <TelegramCard />
      {items?.length === 0 && <div className="empty">Bildirim yok.</div>}
      <ul className="notes">
        {items?.map((n) => (
          <li key={n.id} className={n.readAt ? '' : 'unread'}>
            <strong>{n.title}</strong>
            <p className="note-body">{n.body}</p>
            <small className="muted">
              {new Date(n.createdAt).toLocaleString('tr-TR')}
              {TG_LABEL[n.telegramStatus] && ` · ${TG_LABEL[n.telegramStatus]}`}
              {n.link && (
                <>
                  {' · '}
                  <Link to={n.link}>Aç</Link>
                </>
              )}
            </small>
          </li>
        ))}
      </ul>
    </section>
  );
}

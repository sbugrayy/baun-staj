import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';

interface N {
  id: string;
  title: string;
  body: string;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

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
      <h1>Bildirimler</h1>
      {items?.length === 0 && <div className="empty">Bildirim yok.</div>}
      <ul className="notes">
        {items?.map((n) => (
          <li key={n.id} className={n.readAt ? '' : 'unread'}>
            <strong>{n.title}</strong>
            <p>{n.body}</p>
            <small className="muted">
              {new Date(n.createdAt).toLocaleString('tr-TR')}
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

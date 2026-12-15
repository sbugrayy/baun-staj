import { ROLE_LABELS, type Role } from '@baun-staj/shared';
import { useEffect, useState } from 'react';
import { api, errorText } from '../api';
import { useSession } from '../session';

interface MockUser {
  email: string;
  fullName: string;
  role: Role;
}

export function Login() {
  const { refresh } = useSession();
  const [users, setUsers] = useState<MockUser[]>([]);
  const [mode, setMode] = useState<string>('');
  const [error, setError] = useState('');

  useEffect(() => {
    api.get<{ mode: string }>('/api/auth/config').then((c) => {
      setMode(c.mode);
      if (c.mode === 'mock') api.get<MockUser[]>('/api/auth/mock-users').then(setUsers);
    }).catch((e) => setError(errorText(e)));
  }, []);

  const login = async (email: string) => {
    try {
      await api.post('/api/auth/mock-login', { email });
      await refresh();
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <div className="login">
      <div className="card login-card">
        <div className="brand-mark big">BAÜ</div>
        <h1>Staj Sistemi</h1>
        <p className="muted">Balıkesir Üniversitesi Bilgisayar Mühendisliği</p>
        {mode === 'oidc' && <a className="btn primary" href="/api/auth/oidc/login">Okul hesabıyla giriş yap</a>}
        {mode === 'mock' && (
          <>
            <p className="notice">Geliştirme modu: okul hesabı girişi bağlanana kadar bir test kullanıcısı seçin.</p>
            <ul className="user-pick">
              {users.map((u) => (
                <li key={u.email}>
                  <button onClick={() => login(u.email)}>
                    <strong>{u.fullName}</strong>
                    <small>
                      {ROLE_LABELS[u.role]} · {u.email}
                    </small>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {error && <p className="error">{error}</p>}
      </div>
    </div>
  );
}

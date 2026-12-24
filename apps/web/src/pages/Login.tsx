import { ROLE_LABELS, type Role } from '@baun-staj/shared';
import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import { api, errorText } from '../api';
import { useSession } from '../session';

interface MockUser {
  email: string;
  fullName: string;
  role: Role;
  isAdmin: boolean;
}

export function LoginCard({ children }: { children: ReactNode }) {
  return (
    <div className="login">
      <div className="card login-card">
        <div className="brand-mark big">BAÜ</div>
        <h1>Staj Sistemi</h1>
        <p className="muted">Balıkesir Üniversitesi Bilgisayar Mühendisliği</p>
        {children}
      </div>
    </div>
  );
}

export function Login() {
  const { refresh } = useSession();
  const [users, setUsers] = useState<MockUser[]>([]);
  const [mode, setMode] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .get<{ mode: string }>('/api/auth/config')
      .then(async (c) => {
        setMode(c.mode);
        if (c.mode === 'mock') setUsers(await api.get<MockUser[]>('/api/auth/mock-users'));
      })
      .catch((e) => setError(errorText(e)));
  }, []);

  const enter = async (url: string, body: object) => {
    setBusy(true);
    setError('');
    try {
      await api.post(url, body);
      await refresh();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void enter('/api/auth/login', { email, password });
  };

  return (
    <LoginCard>
      {mode && (
        <form className="login-form" onSubmit={submit}>
          <label>
            E-posta
            <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
          </label>
          <label>
            Parola
            <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </label>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button className="btn primary wide" disabled={busy}>
            {busy ? 'Giriş yapılıyor…' : 'Giriş yap'}
          </button>
          <p className="muted small-print">Hesabınız yoksa ya da parolanızı unuttuysanız sistem yöneticisinden parola bağlantısı isteyin.</p>
        </form>
      )}
      {mode === 'mock' && (
        <>
          <p className="notice">Geliştirme modu: parola yerine bir test kullanıcısı seçebilirsiniz.</p>
          <ul className="user-pick">
            {users.map((u) => (
              <li key={u.email}>
                <button onClick={() => enter('/api/auth/mock-login', { email: u.email })}>
                  <strong>{u.fullName}</strong>
                  <small>
                    {u.isAdmin ? 'Yönetici' : ROLE_LABELS[u.role]} · {u.email}
                  </small>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {!mode && error && <p className="error">{error}</p>}
    </LoginCard>
  );
}

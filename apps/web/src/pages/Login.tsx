import { ROLE_LABELS, type Role } from '@baun-staj/shared';
import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import { api, errorText } from '../api';
import { Logo } from '../components/Logo';
import { Landing } from '../landing/Landing';
import { useSession } from '../session';
import { ForgotPassword, RegisterRequest } from './Registration';

/** Telefonda klavye kendiliğinden açılıp sayfayı örtmesin. */
const canHover = window.matchMedia('(hover: hover)').matches;

interface MockUser {
  email: string;
  fullName: string;
  role: Role;
  isAdmin: boolean;
}

/** Parola belirleme ekranının çerçevesi (bağlantıyla gelinir, tanıtım gösterilmez). */
export function LoginCard({ children }: { children: ReactNode }) {
  return (
    <div className="login">
      <div className="login-card">
        <div className="login-brand">
          <Logo />
          <span>
            <strong>Staj Sistemi</strong>
            <small>Balıkesir Üniversitesi Bilgisayar Mühendisliği</small>
          </span>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Login() {
  const { refresh } = useSession();
  const [users, setUsers] = useState<MockUser[]>([]);
  const [mode, setMode] = useState('');
  const [canMail, setCanMail] = useState(false);
  const [view, setView] = useState<'giris' | 'kayit' | 'unuttum'>('giris');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .get<{ mode: string; email: boolean }>('/api/auth/config')
      .then(async (c) => {
        setMode(c.mode);
        setCanMail(c.email);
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
      window.scrollTo(0, 0);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void enter('/api/auth/login', { email, password });
  };

  const back = () => {
    setView('giris');
    setError('');
  };
  if (view !== 'giris') {
    return <Landing login={view === 'kayit' ? <RegisterRequest onBack={back} /> : <ForgotPassword initial={email} onBack={back} />} />;
  }

  return (
    <Landing
      login={
        <>
          <h2>Giriş</h2>
          {mode && (
            <form className="login-form" onSubmit={submit}>
              <label>
                E-posta
                <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus={canHover} />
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
              {canMail ? (
                <div className="login-links">
                  <button type="button" className="link-button" onClick={() => setView('unuttum')}>
                    Parolamı unuttum
                  </button>
                  <button type="button" className="link-button" onClick={() => setView('kayit')}>
                    Öğrenci kaydı
                  </button>
                </div>
              ) : (
                <p className="muted small-print">Hesabınız yoksa ya da parolanızı unuttuysanız sistem yöneticisinden parola bağlantısı isteyin.</p>
              )}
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
        </>
      }
    />
  );
}

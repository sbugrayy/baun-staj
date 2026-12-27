import { type FormEvent, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, errorText } from '../api';
import { useSession } from '../session';
import { setTheme, type ThemeChoice, useThemeChoice } from '../theme';
import { LoginCard } from './Login';

/** Yeni parola alanları; iki giriş aynı değilse gönderilemez. */
export function NewPassword({ value, repeat, onValue, onRepeat }: { value: string; repeat: string; onValue: (v: string) => void; onRepeat: (v: string) => void }) {
  return (
    <>
      <label>
        Yeni parola
        <input type="password" autoComplete="new-password" minLength={10} maxLength={200} value={value} onChange={(e) => onValue(e.target.value)} required />
      </label>
      <label>
        Yeni parola (tekrar)
        <input type="password" autoComplete="new-password" value={repeat} onChange={(e) => onRepeat(e.target.value)} required />
      </label>
      {repeat && value !== repeat && <p className="warn small-print">Parolalar aynı değil.</p>}
      <p className="muted small-print">En az 10 karakter. Birkaç rastgele sözcük ya da parola yöneticisinin önerdiği parola uygundur.</p>
    </>
  );
}

/** Davet, parola yenileme ya da yöneticinin elle verdiği tek kullanımlık bağlantı: /parola#ANAHTAR */
export function SetPassword() {
  const { refresh } = useSession();
  const navigate = useNavigate();
  const [token] = useState(() => window.location.hash.slice(1));
  const [owner, setOwner] = useState<{ email: string; fullName: string } | null>(null);
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!token) {
      setError('Bağlantı eksik. Size verilen bağlantının tamamını açın.');
      return;
    }
    api.post<{ email: string; fullName: string }>('/api/auth/password-link', { token }).then(setOwner).catch((e) => setError(errorText(e)));
  }, [token]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.post('/api/auth/password-link/use', { token, password });
      navigate('/', { replace: true });
      await refresh();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <LoginCard>
      {owner && (
        <form className="login-form" onSubmit={submit}>
          <p>
            <strong>{owner.fullName}</strong> hesabı için parola belirleyin.
          </p>
          {/* Parola yöneticisi parolayı doğru hesapla kaydetsin */}
          <input type="email" autoComplete="username" value={owner.email} readOnly aria-label="E-posta" />
          <NewPassword value={password} repeat={repeat} onValue={setPassword} onRepeat={setRepeat} />
          <button className="btn primary wide" disabled={busy || !password || password !== repeat}>
            Parolayı kaydet ve gir
          </button>
        </form>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!owner && error && <a href="/">Giriş sayfasına dön</a>}
    </LoginCard>
  );
}

const THEMES: { value: ThemeChoice; label: string }[] = [
  { value: 'system', label: 'Cihaza göre' },
  { value: 'light', label: 'Açık' },
  { value: 'dark', label: 'Koyu' },
];

export function Account({ onTour }: { onTour: () => void }) {
  const theme = useThemeChoice();
  const { user } = useSession();
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setDone(false);
    try {
      await api.post('/api/auth/password', { current, next: password });
      setCurrent('');
      setPassword('');
      setRepeat('');
      setDone(true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>Hesabım</h1>
          <p className="muted">{user!.email}</p>
        </div>
      </div>
      <form className="card login-form narrow" onSubmit={submit}>
        <h2>Parolayı değiştir</h2>
        <label>
          Şu anki parola
          <input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
        </label>
        <NewPassword value={password} repeat={repeat} onValue={setPassword} onRepeat={setRepeat} />
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {done && <p className="flash">Parolanız değişti; diğer cihazlardaki oturumlar kapatıldı.</p>}
        <button className="btn primary" disabled={busy || !password || password !== repeat}>
          Parolayı değiştir
        </button>
      </form>
      <div className="card appearance">
        <h2>Görünüm ve rehber</h2>
        <fieldset className="theme-pick">
          <legend>Tema</legend>
          {THEMES.map((t) => (
            <label key={t.value} className="check">
              <input type="radio" name="tema" checked={theme === t.value} onChange={() => setTheme(t.value)} />
              {t.label}
            </label>
          ))}
        </fieldset>
        <button type="button" className="btn" onClick={onTour}>
          Site rehberini başlat
        </button>
      </div>
    </section>
  );
}

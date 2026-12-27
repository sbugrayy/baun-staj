import { STUDENT_EMAIL_DOMAIN } from '@baun-staj/shared';
import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, errorText } from '../api';
import { useSession } from '../session';
import { LoginCard } from './Login';
import { NewPassword } from './Password';

/** Giriş kartında e-postayla bağlantı isteme: form, ardından "e-postanıza bakın" ekranı. */
function LinkRequest({ title, intro, sent, onSubmit, onBack, button, children }: {
  title: string;
  intro: string;
  /** Doluysa istek gitmiştir; ekranda bu metin görünür. */
  sent: ReactNode;
  onSubmit: () => Promise<void>;
  onBack: () => void;
  button: string;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onSubmit();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <h2>{sent ? 'E-postanıza bakın' : title}</h2>
      {sent ? (
        <div className="login-form" role="status">
          <p>{sent}</p>
          <p className="notice">Birkaç dakika içinde gelmezse spam (istenmeyen) klasörüne bakın.</p>
        </div>
      ) : (
        <form className="login-form" onSubmit={submit}>
          <p className="muted">{intro}</p>
          {children}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button className="btn primary wide" disabled={busy}>
            {busy ? 'Gönderiliyor…' : button}
          </button>
        </form>
      )}
      <button type="button" className="link-button login-back" onClick={onBack}>
        Girişe geri dön
      </button>
    </>
  );
}

export function RegisterRequest({ onBack }: { onBack: () => void }) {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState('');
  return (
    <LinkRequest
      title="Öğrenci kaydı"
      intro="E-postanızı yazın; kaydı tamamlayacağınız bir bağlantı gönderelim."
      button="Kayıt bağlantısı gönder"
      sent={sent && <><strong>{sent}</strong> adresine bir bağlantı gönderdik. Bağlantıyı açıp bilgilerinizi ve parolanızı girince kaydınız tamamlanır.</>}
      onSubmit={async () => setSent((await api.post<{ email: string }>('/api/auth/register', { email })).email)}
      onBack={onBack}
    >
      <label>
        E-posta
        <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
      </label>
      <p className="muted small-print">Okul e-postanız (numaranız@{STUDENT_EMAIL_DOMAIN}) ya da kendi e-postanız olabilir. Girişte bu adresi kullanırsınız.</p>
      <p className="muted small-print">Akademisyenler ve staj bürosu kaydolmaz; hesapları yönetici davetiyle açılır.</p>
    </LinkRequest>
  );
}

export function ForgotPassword({ initial, onBack }: { initial: string; onBack: () => void }) {
  const [email, setEmail] = useState(initial);
  const [sent, setSent] = useState(false);
  return (
    <LinkRequest
      title="Parolamı unuttum"
      intro="Hesabınızın e-postasını yazın; yeni parola belirleyeceğiniz bir bağlantı gönderelim."
      button="Parola bağlantısı gönder"
      sent={sent && <><strong>{email}</strong> adresiyle açılmış bir hesap varsa parola bağlantısı gönderildi. Bağlantı 1 saat geçerlidir.</>}
      onSubmit={async () => {
        await api.post('/api/auth/forgot', { email });
        setSent(true);
      }}
      onBack={onBack}
    >
      <label>
        E-posta
        <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
      </label>
    </LinkRequest>
  );
}

/** Öğrencinin e-postasına giden tek kullanımlık bağlantı: /kayit#ANAHTAR */
export function CompleteRegistration() {
  const { refresh } = useSession();
  const navigate = useNavigate();
  const [token] = useState(() => window.location.hash.slice(1));
  const [owner, setOwner] = useState<{ email: string; studentNo: string | null } | null>(null);
  const [studentNo, setStudentNo] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!token) {
      setError('Bağlantı eksik. E-postadaki bağlantının tamamını açın.');
      return;
    }
    api.post<{ email: string; studentNo: string | null }>('/api/auth/register/verify', { token }).then(setOwner).catch((e) => setError(errorText(e)));
  }, [token]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.post('/api/auth/register/complete', { token, fullName, password, studentNo: owner?.studentNo ?? studentNo.trim() });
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
            {owner.studentNo ? (
              <>
                <strong>{owner.studentNo}</strong> numarası için kaydınızı tamamlayın.
              </>
            ) : (
              'Kaydınızı tamamlayın.'
            )}
          </p>
          {/* Parola yöneticisi parolayı doğru hesapla kaydetsin */}
          <input type="email" autoComplete="username" value={owner.email} readOnly aria-label="E-posta" />
          <label>
            Ad soyad
            <input autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} maxLength={120} required autoFocus />
          </label>
          {!owner.studentNo && (
            <label>
              Öğrenci numarası
              <input inputMode="numeric" autoComplete="off" pattern="\s*\d{12}\s*" title="12 haneli öğrenci numaranız" value={studentNo} onChange={(e) => setStudentNo(e.target.value)} required />
            </label>
          )}
          <NewPassword value={password} repeat={repeat} onValue={setPassword} onRepeat={setRepeat} />
          <button className="btn primary wide" disabled={busy || !password || password !== repeat}>
            Kaydı tamamla ve gir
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

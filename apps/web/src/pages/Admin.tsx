import { type ApplicationStatus, LOGBOOK_STATUS_LABELS, type LogbookStatus, type Role, ROLE_LABELS, ROLES, STATUS_LABELS } from '@baun-staj/shared';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorText } from '../api';
import { DataTable } from '../components/DataTable';
import { EVENT_LABELS } from './ApplicationDetail';

interface Overview {
  applications: { status: ApplicationStatus; count: number }[];
  logbooks: { status: LogbookStatus; count: number }[];
  users: { total: number; ready: number };
  activity: { id: string; type: string; createdAt: string; applicationId: string; studentName: string | null; actorName: string | null }[];
  accounts: { id: string; type: string; ip: string | null; createdAt: string; userName: string; actorName: string | null }[];
}

interface Row {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  isAdmin: boolean;
  active: boolean;
  studentNo: string | null;
  hasPassword: boolean;
  lastLoginAt: string | null;
  linkExpiresAt: string | null;
  applications: number;
}

type MailStatus = 'gonderildi' | 'hata' | 'kapali';
interface Invite {
  link: PasswordLink;
  mail: { status: MailStatus };
}

interface PasswordLink {
  path: string;
  expiresAt: string;
}

const ACCOUNT_LABELS: Record<string, string> = {
  giris: 'Giriş yaptı',
  giris_basarisiz: 'Başarısız giriş denemesi',
  parola_belirlendi: 'Parolasını belirledi',
  parola_degistirildi: 'Parolasını değiştirdi',
  hesap_acildi: 'Hesap açıldı',
  hesap_duzenlendi: 'Hesap bilgileri düzenlendi',
  hesap_kapatildi: 'Hesap kapatıldı',
  hesap_yeniden_acildi: 'Hesap yeniden açıldı',
  baglanti_uretildi: 'Parola bağlantısı üretildi',
  kayit_oldu: 'Kendisi kaydoldu',
  davet_gonderildi: 'Davet e-postası gönderildi',
  parola_yenileme_istendi: 'Parola yenileme bağlantısı istedi',
  eposta_gonderilemedi: 'Hesap e-postası gönderilemedi',
};

const when = (iso: string) => new Date(iso).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' });
const sum = (rows: { count: number }[]) => rows.reduce((n, r) => n + r.count, 0);

/** Yönetici paneli: yalnız yönetici hesabı görür. Başvuru, defter ve gönderim işlemleri komisyon sayfalarındadır. */
export function Admin() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [users, setUsers] = useState<Row[] | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(
    () =>
      Promise.all([api.get<Overview>('/api/admin/overview').then(setOverview), api.get<Row[]>('/api/admin/users').then(setUsers)])
        .then(() => setError(''))
        .catch((e) => setError(errorText(e))),
    [],
  );
  useEffect(() => void load(), [load]);

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>Yönetim</h1>
          <p className="muted">Bu sayfayı yalnız siz görürsünüz. Menüdeki komisyon sayfalarının tamamı da size açıktır.</p>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      {(!overview || !users) && !error && <p className="muted">Yükleniyor…</p>}
      {overview && (
        <div className="two-col">
          <Counts title="Başvurular" to="/basvurular" rows={overview.applications.map((r) => [STATUS_LABELS[r.status] ?? r.status, r.count])} total={sum(overview.applications)} />
          <Counts title="Staj defterleri" to="/defterler" rows={overview.logbooks.map((r) => [LOGBOOK_STATUS_LABELS[r.status] ?? r.status, r.count])} total={sum(overview.logbooks)} />
        </div>
      )}
      {users && overview && <Users rows={users} ready={overview.users.ready} reload={load} />}
      {overview && (
        <div className="two-col">
          <div className="card">
            <h2>Son işlemler</h2>
            <ul className="timeline">
              {overview.activity.map((e) => (
                <li key={e.id}>
                  <time>{when(e.createdAt)}</time>
                  <Link to={`/basvurular/${e.applicationId}`}>{e.studentName ?? 'Başvuru'}</Link>: {EVENT_LABELS[e.type] ?? e.type}
                  {e.actorName && e.actorName !== e.studentName && <span className="muted"> ({e.actorName})</span>}
                </li>
              ))}
            </ul>
            {!overview.activity.length && <p className="muted">Henüz işlem yok.</p>}
          </div>
          <div className="card">
            <h2>Hesap hareketleri</h2>
            <ul className="timeline">
              {overview.accounts.map((e) => (
                <li key={e.id} className={e.type === 'giris_basarisiz' || e.type === 'eposta_gonderilemedi' ? 'warn' : ''}>
                  <time>{when(e.createdAt)}</time>
                  {e.userName}: {ACCOUNT_LABELS[e.type] ?? e.type}
                  {e.ip && <span className="muted"> · {e.ip}</span>}
                </li>
              ))}
            </ul>
            {!overview.accounts.length && <p className="muted">Henüz hareket yok.</p>}
          </div>
        </div>
      )}
    </section>
  );
}

function Counts({ title, to, rows, total }: { title: string; to: string; rows: [string, number][]; total: number }) {
  return (
    <div className="card">
      <div className="card-head">
        <h2>
          {title}: {total}
        </h2>
        <Link to={to}>Aç</Link>
      </div>
      <dl className="count-list">
        {rows.map(([label, n]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{n}</dd>
          </div>
        ))}
      </dl>
      {!rows.length && <p className="muted">Kayıt yok.</p>}
    </div>
  );
}

function Users({ rows, ready, reload }: { rows: Row[]; ready: number; reload: () => Promise<void> }) {
  const [query, setQuery] = useState('');
  const [role, setRole] = useState<Role | ''>('');
  const [editing, setEditing] = useState<Row | 'new' | null>(null);
  const [link, setLink] = useState<{ name: string; url: string; expiresAt: string; mail?: MailStatus } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      await reload();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const showLink = (name: string, l: PasswordLink, mail?: MailStatus) => setLink({ name, url: window.location.origin + l.path, expiresAt: l.expiresAt, mail });
  const showInvite = (name: string, i: Invite) => showLink(name, i.link, i.mail.status);

  const q = query.trim().toLocaleLowerCase('tr');
  const shown = rows.filter((r) => (!role || r.role === role) && (!q || `${r.fullName} ${r.email} ${r.studentNo ?? ''}`.toLocaleLowerCase('tr').includes(q)));

  return (
    <div className="card admin-users">
      <div className="card-head">
        <h2>
          Kullanıcılar: {rows.length} <span className="muted">({ready} hesap giriş yapabilir)</span>
        </h2>
        <button className="btn primary small" onClick={() => setEditing('new')}>
          Davet et
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {link && (
        <div className="notice" role="status">
          {link.mail === 'gonderildi' ? (
            <>
              <strong>{link.name}</strong> kişisine davet e-postası gönderildi; spam klasörüne düşebilir. Ulaşmazsa aşağıdaki bağlantıyı siz iletin.
            </>
          ) : (
            <>
              {link.mail === 'hata' && 'E-posta gönderilemedi. '}
              {link.mail === 'kapali' && 'E-posta gönderimi ayarlı değil. '}
              <strong>{link.name}</strong> için parola bağlantısı. Kişiye siz iletin.
            </>
          )}{' '}
          Bağlantı tek kullanımlıktır, {when(link.expiresAt)} tarihine kadar geçerlidir ve bir daha gösterilmez.
          <input className="link-box" readOnly value={link.url} aria-label="Parola bağlantısı" onFocus={(e) => e.target.select()} />
          <button className="btn small" onClick={() => setLink(null)}>
            Kapat
          </button>
        </div>
      )}
      {editing && (
        <UserForm
          key={editing === 'new' ? 'new' : editing.id}
          user={editing === 'new' ? null : editing}
          busy={busy}
          onCancel={() => setEditing(null)}
          onSave={(body) =>
            run(async () => {
              if (editing === 'new') showInvite(body.fullName, await api.post<Invite>('/api/admin/users', body));
              else await api.put(`/api/admin/users/${editing.id}`, body);
              setEditing(null);
            })
          }
        />
      )}
      <div className="filters">
        <input type="search" placeholder="Ad, e-posta ya da numara ara" aria-label="Kullanıcı ara" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select value={role} onChange={(e) => setRole(e.target.value as Role | '')} aria-label="Rol">
          <option value="">Tüm roller</option>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </select>
      </div>
      <DataTable>
        <thead>
          <tr>
            <th>Kişi</th>
            <th>Rol</th>
            <th>Durum</th>
            <th>Son giriş</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {shown.map((u) => (
            <tr key={u.id}>
              <td>
                <strong>{u.fullName}</strong>
                <small className="block muted">
                  {u.email}
                  {u.studentNo && ` · ${u.studentNo}`}
                  {u.applications > 0 && ` · ${u.applications} başvuru`}
                </small>
              </td>
              <td>{u.isAdmin ? 'Yönetici' : ROLE_LABELS[u.role]}</td>
              <td>
                <span className={`pill ${!u.active ? 'pill-komisyon_reddetti' : u.hasPassword ? 'pill-ok' : 'pill-warn'}`}>
                  {!u.active ? 'Kapalı' : u.hasPassword ? 'Açık' : u.linkExpiresAt ? 'Parola bekleniyor' : 'Parolası yok'}
                </span>
              </td>
              <td>{u.lastLoginAt ? when(u.lastLoginAt) : '-'}</td>
              <td>
                <div className="row-actions">
                  <button className="btn small" disabled={busy} onClick={() => setEditing(u)}>
                    Düzenle
                  </button>
                  {u.active && !u.isAdmin && !u.hasPassword && (
                    <button className="btn small" disabled={busy} onClick={() => run(async () => showInvite(u.fullName, await api.post<Invite>(`/api/admin/users/${u.id}/invite`)))}>
                      Davet gönder
                    </button>
                  )}
                  {u.active && !u.isAdmin && (
                    <button className="btn small" disabled={busy} onClick={() => run(async () => showLink(u.fullName, await api.post<PasswordLink>(`/api/admin/users/${u.id}/link`)))}>
                      Parola bağlantısı
                    </button>
                  )}
                  {!u.isAdmin && (
                    <button className={`btn small ${u.active ? 'danger' : ''}`} disabled={busy} onClick={() => run(() => api.post(`/api/admin/users/${u.id}/active`, { active: !u.active }))}>
                      {u.active ? 'Kapat' : 'Aç'}
                    </button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </DataTable>
      {!shown.length && <p className="muted">Eşleşen kullanıcı yok.</p>}
    </div>
  );
}

interface UserBody {
  fullName: string;
  email: string;
  role: Role;
  studentNo: string | null;
}

function UserForm({ user, busy, onSave, onCancel }: { user: Row | null; busy: boolean; onSave: (b: UserBody) => void; onCancel: () => void }) {
  const [form, setForm] = useState({ fullName: user?.fullName ?? '', email: user?.email ?? '', role: user?.role ?? ('danisman' as Role), studentNo: user?.studentNo ?? '' });
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSave({ ...form, studentNo: form.role === 'ogrenci' ? form.studentNo : null });
  };
  return (
    <form className="sub-card" onSubmit={submit}>
      {!user && <p className="muted">Kişiye parolasını belirleyeceği bir davet e-postası gider. Öğrenciler giriş sayfasından kendileri kaydolur; öğrenciyi buradan yalnız gerekirse ekleyin.</p>}
      <div className="grid">
        <label>
          Ad soyad
          <input value={form.fullName} onChange={(e) => set({ fullName: e.target.value })} minLength={3} required autoFocus />
        </label>
        <label>
          E-posta
          <input type="email" value={form.email} onChange={(e) => set({ email: e.target.value })} required />
        </label>
        {!user && (
          <label>
            Rol
            <select value={form.role} onChange={(e) => set({ role: e.target.value as Role })}>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </select>
          </label>
        )}
        {form.role === 'ogrenci' && (
          <label>
            Öğrenci numarası
            <input value={form.studentNo} onChange={(e) => set({ studentNo: e.target.value })} inputMode="numeric" pattern="\d{5,20}" required />
          </label>
        )}
      </div>
      <div className="actions">
        <button className="btn primary" disabled={busy}>
          {user ? 'Kaydet' : 'Hesabı aç ve davet gönder'}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Vazgeç
        </button>
      </div>
    </form>
  );
}

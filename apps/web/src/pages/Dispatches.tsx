import { trDate } from '@baun-staj/shared';
import { ArrowLeft } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, errorText } from '../api';
import { DataTable } from '../components/DataTable';
import { useSession } from '../session';

interface PendingApp {
  id: string;
  fullName: string;
  studentNo: string;
  internshipNo: 'I' | 'II';
  internshipType: 'yaz' | 'donem_ici';
  startDate: string;
  endDate: string;
  declaredDays: number;
  companyName: string;
  insisted: boolean;
  approvedAt: string | null;
  hasEk1: boolean;
  hasEk3: boolean;
}

interface Pending {
  recipient: string | null;
  cc: string | null;
  transport: 'smtp' | 'dosya';
  applications: PendingApp[];
}

type DispatchStatus = 'hazirlaniyor' | 'gonderildi' | 'kaydedildi' | 'hata';

interface DispatchRow {
  id: string;
  recipient: string;
  subject: string;
  status: DispatchStatus;
  error: string | null;
  attempts: number;
  createdAt: string;
  sentAt: string | null;
  createdBy: string;
  count: number;
}

interface DispatchDetail extends DispatchRow {
  cc: string | null;
  body: string;
  transport: 'smtp' | 'dosya' | null;
  messageId: string | null;
  hasExcel: boolean;
  hasEml: boolean;
  items: {
    rowNo: number;
    applicationId: string;
    ek3Source: 'xlsx' | 'form';
    ek1Kind: 'ek1' | 'ek1a' | null;
    fullName: string;
    studentNo: string;
    startDate: string;
    endDate: string;
    companyName: string;
  }[];
}

const STATUS: Record<DispatchStatus, { label: string; cls: string }> = {
  hazirlaniyor: { label: 'Hazırlanıyor', cls: 'pill-komisyon_bekliyor' },
  gonderildi: { label: 'Gönderildi', cls: 'pill-komisyon_onayladi' },
  kaydedildi: { label: 'Kaydedildi (SMTP yok)', cls: 'pill-warn' },
  hata: { label: 'Gönderilemedi', cls: 'pill-komisyon_reddetti' },
};

const dt = (s: string) => new Date(s).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short' });

function DispatchPill({ status }: { status: DispatchStatus }) {
  return <span className={`pill ${STATUS[status].cls}`}>{STATUS[status].label}</span>;
}

export function Dispatches() {
  const { user } = useSession();
  const isCommission = user!.role === 'komisyon';
  const navigate = useNavigate();
  const [pending, setPending] = useState<Pending | null>(null);
  const [rows, setRows] = useState<DispatchRow[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [p, d] = await Promise.all([
      isCommission ? api.get<Pending>('/api/bureau/pending') : Promise.resolve(null),
      api.get<DispatchRow[]>('/api/bureau/dispatches'),
    ]);
    setPending(p);
    setRows(d);
    if (p) setSelected(new Set(p.applications.filter((a) => a.hasEk1).map((a) => a.id)));
  }, [isCommission]);

  useEffect(() => {
    load().catch((e) => setError(errorText(e)));
  }, [load]);

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const send = async () => {
    if (!pending?.recipient || !selected.size) return;
    const what = pending.transport === 'smtp' ? `${pending.recipient} adresine e-posta gönderilecek` : 'SMTP ayarlı olmadığı için e-posta dosyaya kaydedilecek';
    if (!window.confirm(`${selected.size} başvuru staj bürosuna iletilecek; ${what}. Devam edilsin mi?`)) return;
    setBusy(true);
    setError('');
    try {
      const d = await api.post<{ id: string }>('/api/bureau/dispatches', { applicationIds: [...selected] });
      navigate(`/gonderimler/${d.id}`);
    } catch (e) {
      setError(errorText(e));
      await load().catch(() => {});
    } finally {
      setBusy(false);
    }
  };

  if (!rows) return error ? <p className="error">{error}</p> : <p className="muted">Yükleniyor…</p>;
  const ids = [...selected].join(',');

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>Staj bürosuna gönderim</h1>
          <p className="muted">
            Komisyonun onayladığı başvurular tek e-postayla Fakülte Staj Bürosuna iletilir: tüm öğrencileri içeren EK-3 listesi (Excel) ve
            her öğrencinin onaylı EK-1/EK-1A formu. Öğrencilere sistem içi bildirim gider; e-posta yalnızca staj bürosuna gönderilir.
          </p>
        </div>
      </div>
      {error && <p className="error">{error}</p>}

      {pending && (
        <div className="card">
          <h2>Gönderilmeyi bekleyen onaylı başvurular</h2>
          <dl className="facts">
            <dt>Alıcı</dt>
            <dd>{pending.recipient ?? <span className="warn">Staj bürosu adresi ayarlanmamış (STAJ_BUROSU_EMAIL)</span>}</dd>
            {pending.cc && (
              <>
                <dt>Bilgi (CC)</dt>
                <dd>{pending.cc}</dd>
              </>
            )}
            <dt>Gönderim</dt>
            <dd>
              {pending.transport === 'smtp' ? (
                'SMTP ile e-posta'
              ) : (
                <span className="warn">SMTP ayarlı değil: e-posta gönderilmez, ekleriyle birlikte .eml dosyası olarak saklanır</span>
              )}
            </dd>
          </dl>
          {pending.applications.length === 0 ? (
            <div className="empty">Staj bürosuna gönderilmeyi bekleyen onaylı başvuru yok.</div>
          ) : (
            <>
              <DataTable>
                <thead>
                  <tr>
                    <th>
                      <input
                        type="checkbox"
                        aria-label="Tümünü seç"
                        checked={pending.applications.filter((a) => a.hasEk1).every((a) => selected.has(a.id))}
                        onChange={(e) => setSelected(new Set(e.target.checked ? pending.applications.filter((a) => a.hasEk1).map((a) => a.id) : []))}
                      />
                    </th>
                    <th>Öğrenci</th>
                    <th>Staj</th>
                    <th>Tarihler</th>
                    <th>İşyeri</th>
                    <th>Evrak</th>
                  </tr>
                </thead>
                <tbody>
                  {pending.applications.map((a) => (
                    <tr key={a.id}>
                      <td>
                        <input type="checkbox" disabled={!a.hasEk1} checked={selected.has(a.id)} onChange={() => toggle(a.id)} aria-label={a.fullName} />
                      </td>
                      <td>
                        <Link to={`/basvurular/${a.id}`}>{a.fullName}</Link>
                        <div className="muted">{a.studentNo}</div>
                      </td>
                      <td>
                        Staj-{a.internshipNo}
                        <div className="muted">{a.internshipType === 'yaz' ? 'Yaz' : 'Dönem içi'}</div>
                      </td>
                      <td>
                        {trDate(a.startDate)} – {trDate(a.endDate)}
                        <div className="muted">{a.declaredDays} iş günü</div>
                      </td>
                      <td>{a.companyName}</td>
                      <td>
                        {a.hasEk1 ? <span className="pill pill-komisyon_onayladi">{a.internshipType === 'yaz' ? 'EK-1' : 'EK-1A'}</span> : <span className="pill pill-komisyon_reddetti">EK-1 yok</span>}
                        {a.hasEk3 ? <span className="pill">EK-3</span> : <span className="pill pill-warn">EK-3 formdan</span>}
                        {a.insisted && <span className="pill pill-warn">Israrlı</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
              <div className="actions">
                <button className="btn primary" disabled={busy || !selected.size || !pending.recipient} onClick={send}>
                  {busy ? 'Gönderiliyor…' : `Seçilen ${selected.size} başvuruyu staj bürosuna gönder`}
                </button>
                {selected.size > 0 && (
                  <a className="btn" href={`/api/bureau/preview.xlsx?ids=${ids}`}>
                    EK-3 listesini önizle (Excel)
                  </a>
                )}
              </div>
            </>
          )}
        </div>
      )}

      <h2>Geçmiş gönderimler</h2>
      {rows.length === 0 ? (
        <div className="empty">Henüz gönderim yapılmadı.</div>
      ) : (
        <DataTable>
          <thead>
            <tr>
              <th>Tarih</th>
              <th>Öğrenci</th>
              <th>Alıcı</th>
              <th>Gönderen</th>
              <th>Durum</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((d) => (
              <tr key={d.id}>
                <td>
                  <Link to={`/gonderimler/${d.id}`}>{dt(d.sentAt ?? d.createdAt)}</Link>
                </td>
                <td>{d.count}</td>
                <td>{d.recipient}</td>
                <td>{d.createdBy}</td>
                <td>
                  <DispatchPill status={d.status} />
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
    </section>
  );
}

export function DispatchDetailPage() {
  const { id } = useParams();
  const { user } = useSession();
  const isCommission = user!.role === 'komisyon';
  const [d, setD] = useState<DispatchDetail | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api.get<DispatchDetail>(`/api/bureau/dispatches/${id}`).then(setD), [id]);
  useEffect(() => {
    load().catch((e) => setError(errorText(e)));
  }, [load]);

  const retry = async () => {
    setBusy(true);
    setError('');
    try {
      setD(await api.post<DispatchDetail>(`/api/bureau/dispatches/${id}/retry`));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (!d) return error ? <p className="error">{error}</p> : <p className="muted">Yükleniyor…</p>;

  return (
    <section>
      <div className="page-head">
        <div>
          <Link to="/gonderimler" className="back">
            <ArrowLeft aria-hidden /> Gönderimler
          </Link>
          <h1>Staj bürosu gönderimi</h1>
        </div>
        <DispatchPill status={d.status} />
      </div>
      {error && <p className="error">{error}</p>}
      {d.status === 'hata' && (
        <div className="card bad-card">
          <h2>E-posta gönderilemedi</h2>
          <p>{d.error}</p>
          {isCommission && (
            <button className="btn primary" disabled={busy} onClick={retry}>
              {busy ? 'Deneniyor…' : 'Yeniden gönder'}
            </button>
          )}
        </div>
      )}
      {d.status === 'kaydedildi' && (
        <div className="card warn-card">
          <p>
            SMTP sunucusu ayarlanmadığı için e-posta gönderilmedi; ekleriyle birlikte .eml dosyası olarak saklandı. Sunucuya SMTP ayarları
            eklendiğinde gönderimler gerçek e-postayla yapılır.
          </p>
        </div>
      )}

      <div className="two-col">
        <div className="card">
          <h2>E-posta</h2>
          <dl className="facts">
            <dt>Alıcı</dt>
            <dd>{d.recipient}</dd>
            {d.cc && (
              <>
                <dt>Bilgi (CC)</dt>
                <dd>{d.cc}</dd>
              </>
            )}
            <dt>Konu</dt>
            <dd>{d.subject}</dd>
            <dt>Gönderen</dt>
            <dd>{d.createdBy}</dd>
            <dt>Tarih</dt>
            <dd>{dt(d.sentAt ?? d.createdAt)}</dd>
            <dt>Deneme</dt>
            <dd>{d.attempts}</dd>
          </dl>
          <div className="actions">
            {d.hasExcel && (
              <a className="btn" href={`/api/bureau/dispatches/${d.id}/excel`}>
                EK-3 listesini indir
              </a>
            )}
            {d.hasEml && isCommission && (
              <a className="btn" href={`/api/bureau/dispatches/${d.id}/eml`}>
                E-postayı indir (.eml)
              </a>
            )}
          </div>
        </div>
        <div className="card">
          <h2>İleti metni</h2>
          <pre className="mail-body">{d.body}</pre>
        </div>
      </div>

      <h2>Öğrenciler</h2>
      <DataTable>
        <thead>
          <tr>
            <th>Sıra</th>
            <th>Öğrenci</th>
            <th>Tarihler</th>
            <th>İşyeri</th>
            <th>Ekler</th>
          </tr>
        </thead>
        <tbody>
          {d.items.map((it) => (
            <tr key={it.applicationId}>
              <td>{it.rowNo}</td>
              <td>
                <Link to={`/basvurular/${it.applicationId}`}>{it.fullName}</Link>
                <div className="muted">{it.studentNo}</div>
              </td>
              <td>
                {trDate(it.startDate)} – {trDate(it.endDate)}
              </td>
              <td>{it.companyName}</td>
              <td>
                <span className="pill">{it.ek1Kind === 'ek1a' ? 'EK-1A' : 'EK-1'}</span>
                <span className={`pill ${it.ek3Source === 'form' ? 'pill-warn' : ''}`}>{it.ek3Source === 'xlsx' ? 'EK-3 öğrenci dosyası' : 'EK-3 formdan'}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </DataTable>
    </section>
  );
}

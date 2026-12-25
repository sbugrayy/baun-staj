import { type ApplicationForm, LOGBOOK_STATUS_LABELS, type LogbookStatus, trDate } from '@baun-staj/shared';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorText } from '../api';
import { DataTable } from '../components/DataTable';
import { useSession } from '../session';

interface Row {
  applicationId: string;
  form: ApplicationForm;
  studentName: string;
  studentNo: string;
  status: LogbookStatus | null;
  version?: number;
  uploadedAt?: string;
  acceptedDays?: number | null;
  pageCount?: number | null;
  warningCount?: number;
  hasAi?: boolean;
  reviewed?: boolean;
  reviewPending?: boolean;
  hasEvaluation?: boolean;
  evaluationIssues?: number;
  deadline?: string;
  overdue?: boolean;
}

interface Settings {
  deadline: string;
  rules: { id: string; label: string }[];
  enabledRules: string[];
}

const FILTERS: { value: string; label: string }[] = [
  { value: 'komisyon_bekliyor', label: 'İnceleme bekleyen' },
  { value: 'duzeltme_istendi', label: 'Düzeltme istenen' },
  { value: 'kabul', label: 'Kabul edilen' },
  { value: 'ret', label: 'Reddedilen' },
  { value: 'yuklenmedi', label: 'Staj bitti, defter yüklenmedi' },
  { value: '', label: 'Tüm yüklenenler' },
];

/** Komisyonun staj defteri kuyruğu. */
export function Logbooks() {
  const [status, setStatus] = useState('komisyon_bekliyor');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setRows(null);
    api
      .get<Row[]>(`/api/logbooks${status ? `?status=${status}` : ''}`)
      .then(setRows)
      .catch((e) => setError(errorText(e)));
  }, [status]);

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>Staj defterleri</h1>
          <p className="muted">AI özeti ve tarih denetimi yardımcıdır; kabul edilen gün sayısına komisyon karar verir.</p>
        </div>
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          {FILTERS.map((f) => (
            <option key={f.value} value={f.value}>
              {f.label}
            </option>
          ))}
        </select>
      </div>
      <SettingsCard />
      {error && <p className="error">{error}</p>}
      {!rows && !error && <p className="muted">Yükleniyor…</p>}
      {rows?.length === 0 && <div className="empty">Bu durumda defter yok.</div>}
      {rows && rows.length > 0 && (
        <DataTable>
          <thead>
            <tr>
              <th>Öğrenci</th>
              <th>Staj</th>
              <th>Tarihler</th>
              <th>{status === 'yuklenmedi' ? 'Durum' : 'Ön inceleme'}</th>
              <th>Sicil fişi</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.applicationId}>
                <td>
                  <Link to={`/basvurular/${r.applicationId}`}>{r.studentName}</Link>
                  <small className="muted block">{r.studentNo}</small>
                </td>
                <td>
                  Staj-{r.form.internshipNo} · {r.form.companyName}
                </td>
                <td>
                  {trDate(r.form.startDate)} – {trDate(r.form.endDate)}
                  <small className="muted block">
                    {r.acceptedDays != null ? `${r.acceptedDays} / ` : ''}
                    {r.form.declaredDays} iş günü
                  </small>
                </td>
                <td>
                  {r.status === null ? (
                    <>
                      <span className={`pill ${r.overdue ? 'closing-defter_suresi_gecti' : 'pill-warn'}`}>{r.overdue ? 'Süresi geçti' : 'Defter bekleniyor'}</span>
                      {r.deadline && <small className="muted block">Son teslim {trDate(r.deadline)}</small>}
                    </>
                  ) : (
                    <>
                      <span className={`pill lb-${r.status}`}>{LOGBOOK_STATUS_LABELS[r.status]}</span>
                      {r.reviewPending ? (
                        <span className="pill pill-inceleniyor">İnceleniyor</span>
                      ) : !r.reviewed ? (
                        <span className="pill pill-warn">İncelenemedi</span>
                      ) : r.warningCount ? (
                        <span className="pill pill-warn">{r.warningCount} uyarı</span>
                      ) : (
                        <span className="pill pill-ok">Uyarı yok</span>
                      )}
                      <small className="muted block">
                        {r.uploadedAt && new Date(r.uploadedAt).toLocaleDateString('tr-TR')}
                        {r.version && r.version > 1 ? ` · ${r.version}. sürüm` : ''}
                        {r.pageCount ? ` · ${r.pageCount} sayfa` : ''}
                        {r.reviewed && !r.hasAi ? ' · AI özeti yok' : ''}
                      </small>
                    </>
                  )}
                </td>
                <td>
                  {r.hasEvaluation ? 'Teslim edildi' : <span className="muted">Bekleniyor</span>}
                  {r.evaluationIssues ? <span className="pill pill-warn block-pill">AI: {r.evaluationIssues} nokta</span> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
    </section>
  );
}

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

/** Defter son teslim günü ve ek kurallar (komisyon değiştirir). */
function SettingsCard() {
  const { user } = useSession();
  const canEdit = user!.role === 'komisyon';
  const [s, setS] = useState<Settings | null>(null);
  const [msg, setMsg] = useState('');
  useEffect(() => {
    api.get<Settings>('/api/logbook-settings').then(setS).catch(() => {});
  }, []);
  if (!s) return null;
  const [mm, dd] = s.deadline.split('-');
  const save = async (body: Partial<Settings>) => {
    setMsg('');
    try {
      const r = await api.put<{ deadline: string; enabledRules: string[] }>('/api/logbook-settings', body);
      setS({ ...s, ...r });
      setMsg('Kaydedildi.');
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  return (
    <details className="card">
      <summary>
        <strong>Son teslim ve kurallar</strong>{' '}
        <span className="muted">
          · defterler her yıl {Number(dd)} {MONTHS[Number(mm) - 1]} gününe kadar (staj bitişinden sonraki ilk) kabul edilir
        </span>
      </summary>
      <div className="settings-row">
        <label>
          Gün
          <input type="number" min={1} max={31} defaultValue={Number(dd)} id="dl-day" disabled={!canEdit} />
        </label>
        <label>
          Ay
          <select defaultValue={mm} id="dl-month" disabled={!canEdit}>
            {MONTHS.map((m, i) => (
              <option key={m} value={String(i + 1).padStart(2, '0')}>
                {m}
              </option>
            ))}
          </select>
        </label>
        {canEdit && (
          <button
            className="btn"
            onClick={() => {
              const d = (document.getElementById('dl-day') as HTMLInputElement).value.padStart(2, '0');
              const m = (document.getElementById('dl-month') as HTMLSelectElement).value;
              save({ deadline: `${m}-${d}` });
            }}
          >
            Son teslim gününü kaydet
          </button>
        )}
      </div>
      <h3>Ek sicil fişi kuralları</h3>
      {s.rules.map((r) => (
        <label key={r.id} className="check">
          <input
            type="checkbox"
            disabled={!canEdit}
            checked={s.enabledRules.includes(r.id)}
            onChange={(e) => save({ enabledRules: e.target.checked ? [...s.enabledRules, r.id] : s.enabledRules.filter((x) => x !== r.id) })}
          />
          {r.label}
        </label>
      ))}
      {msg && <p className="muted">{msg}</p>}
    </details>
  );
}

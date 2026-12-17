import { type ApplicationForm, LOGBOOK_STATUS_LABELS, type LogbookStatus, trDate } from '@baun-staj/shared';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorText } from '../api';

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
  hasEvaluation?: boolean;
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
      {error && <p className="error">{error}</p>}
      {!rows && !error && <p className="muted">Yükleniyor…</p>}
      {rows?.length === 0 && <div className="empty">Bu durumda defter yok.</div>}
      {rows && rows.length > 0 && (
        <table className="table">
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
                    <span className="pill pill-warn">Defter bekleniyor</span>
                  ) : (
                    <>
                      <span className={`pill lb-${r.status}`}>{LOGBOOK_STATUS_LABELS[r.status]}</span>
                      {r.warningCount ? <span className="pill pill-warn">{r.warningCount} uyarı</span> : <span className="pill pill-ok">Uyarı yok</span>}
                      <small className="muted block">
                        {r.uploadedAt && new Date(r.uploadedAt).toLocaleDateString('tr-TR')}
                        {r.version && r.version > 1 ? ` · ${r.version}. sürüm` : ''}
                        {r.pageCount ? ` · ${r.pageCount} sayfa` : ''}
                        {r.hasAi === false ? ' · AI özeti yok' : ''}
                      </small>
                    </>
                  )}
                </td>
                <td>{r.hasEvaluation ? 'Ulaştı' : <span className="muted">Bekleniyor</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

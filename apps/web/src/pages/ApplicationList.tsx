import { type ApplicationForm, type ApplicationStatus, STATUS_LABELS, trDate } from '@baun-staj/shared';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorText } from '../api';
import { ExportBar } from '../components/ExportBar';
import { StatusPill } from '../components/StatusPill';
import { useSession } from '../session';

interface Row {
  id: string;
  status: ApplicationStatus;
  form: ApplicationForm;
  submittedAt: string | null;
  studentName?: string;
  studentNo?: string;
  insisted?: boolean;
  lastVerdict?: string | null;
}

export function ApplicationList() {
  const { user } = useSession();
  const staff = user!.role !== 'ogrenci';
  const [rows, setRows] = useState<Row[] | null>(null);
  const [status, setStatus] = useState(staff ? 'komisyon_bekliyor' : '');
  const [error, setError] = useState('');

  useEffect(() => {
    setRows(null);
    api
      .get<Row[]>(`/api/applications${status ? `?status=${status}` : ''}`)
      .then(setRows)
      .catch((e) => setError(errorText(e)));
  }, [status]);

  return (
    <section>
      <div className="page-head">
        <h1>{staff ? 'Staj başvuruları' : 'Başvurularım'}</h1>
        {!staff && (
          <Link className="btn primary" to="/basvurular/yeni">
            Yeni başvuru
          </Link>
        )}
        {staff && (
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Tümü</option>
            {Object.entries(STATUS_LABELS)
              .filter(([k]) => k !== 'taslak')
              .map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
          </select>
        )}
      </div>
      {staff && <ExportBar status={status} canPush={user!.role === 'komisyon'} />}
      {error && <p className="error">{error}</p>}
      {!rows && !error && <p className="muted">Yükleniyor…</p>}
      {rows?.length === 0 && <div className="empty">{staff ? 'Bu durumda başvuru yok.' : 'Henüz başvurunuz yok. “Yeni başvuru” ile başlayın.'}</div>}
      {rows && rows.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              {staff && <th>Öğrenci</th>}
              <th>Staj</th>
              <th>İşyeri</th>
              <th>Tarihler</th>
              <th>Durum</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                {staff && (
                  <td>
                    {r.studentName}
                    <small className="muted block">{r.studentNo}</small>
                  </td>
                )}
                <td>
                  <Link to={`/basvurular/${r.id}`}>
                    Staj-{r.form.internshipNo} · {r.form.internshipType === 'yaz' ? 'Yaz' : 'Dönem içi'}
                  </Link>
                </td>
                <td>{r.form.companyName}</td>
                <td>
                  {trDate(r.form.startDate)} – {trDate(r.form.endDate)}
                  <small className="muted block">{r.form.declaredDays} iş günü</small>
                </td>
                <td>
                  <StatusPill status={r.status} />
                  {r.insisted && <span className="pill pill-warn">Israr</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

import { type ApplicationForm, CLOSING_STATE_LABELS, type ClosingState, trDate } from '@baun-staj/shared';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorText } from '../api';
import { DataTable } from '../components/DataTable';
import { ClosingPill } from './LogbookSection';

interface Row {
  applicationId: string;
  form: ApplicationForm;
  studentName: string;
  studentNo: string;
  acceptedDays: number | null;
  evaluationReceivedOn: string | null;
  employerResult: string | null;
  state: ClosingState;
}

/** Onaylı stajların arşivi: defter kararı, kabul edilen gün, sicil fişi. */
export function Archive() {
  const [data, setData] = useState<{ rows: Row[]; years: number[] } | null>(null);
  const [year, setYear] = useState('');
  const [state, setState] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');

  const params = new URLSearchParams();
  if (year) params.set('year', year);
  if (state) params.set('state', state);
  if (query) params.set('q', query);
  const qs = params.toString();

  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    api
      .get<{ rows: Row[]; years: number[] }>(`/api/archive${qs ? `?${qs}` : ''}`)
      .then(setData)
      .catch((e) => setError(errorText(e)));
  }, [qs]);

  const counts = data?.rows.reduce<Record<string, number>>((m, r) => ({ ...m, [r.state]: (m[r.state] ?? 0) + 1 }), {}) ?? {};

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>Staj arşivi</h1>
          <p className="muted">Komisyonun onayladığı stajlar: defter kararı, kabul edilen gün ve işyerinden gelen sicil fişi.</p>
        </div>
        <a className="btn" href={`/api/archive.csv${qs ? `?${qs}` : ''}`}>
          Excel için CSV indir
        </a>
      </div>
      <div className="filters">
        <select value={year} onChange={(e) => setYear(e.target.value)}>
          <option value="">Tüm yıllar</option>
          {data?.years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
        <select value={state} onChange={(e) => setState(e.target.value)}>
          <option value="">Tüm durumlar</option>
          {Object.entries(CLOSING_STATE_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ad, öğrenci no ya da işyeri ara" />
      </div>
      {!state && data && data.rows.length > 0 && (
        <p className="muted">
          {Object.entries(counts)
            .map(([k, n]) => `${CLOSING_STATE_LABELS[k as ClosingState]}: ${n}`)
            .join(' · ')}
        </p>
      )}
      {error && <p className="error">{error}</p>}
      {!data && !error && <p className="muted">Yükleniyor…</p>}
      {data?.rows.length === 0 && <div className="empty">Kayıt yok.</div>}
      {data && data.rows.length > 0 && (
        <DataTable>
          <thead>
            <tr>
              <th>Öğrenci</th>
              <th>Staj</th>
              <th>Tarihler</th>
              <th>Kabul edilen gün</th>
              <th>Sicil fişi</th>
              <th>Durum</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={r.applicationId}>
                <td>
                  <Link to={`/basvurular/${r.applicationId}`}>{r.studentName}</Link>
                  <small className="muted block">{r.studentNo}</small>
                </td>
                <td>
                  Staj-{r.form.internshipNo} · {r.form.internshipType === 'yaz' ? 'Yaz' : 'Dönem içi'}
                  <small className="muted block">{r.form.companyName}</small>
                </td>
                <td>
                  {trDate(r.form.startDate)} – {trDate(r.form.endDate)}
                </td>
                <td>{r.acceptedDays != null ? `${r.acceptedDays} / ${r.form.declaredDays}` : <span className="muted">— / {r.form.declaredDays}</span>}</td>
                <td>
                  {r.evaluationReceivedOn ? (
                    <>
                      {trDate(r.evaluationReceivedOn)}
                      {r.employerResult && <small className="muted block">{r.employerResult === 'olumlu' ? 'Olumlu' : 'Olumsuz'}</small>}
                    </>
                  ) : (
                    <span className="muted">Bekleniyor</span>
                  )}
                </td>
                <td>
                  <ClosingPill state={r.state} />
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
    </section>
  );
}

import { type AkademikTakvim, type DateRange, gunAdi, TAKVIM_ALANLARI, trDate } from '@baun-staj/shared';
import { useCallback, useEffect, useState } from 'react';
import { api, errorText } from '../api';
import { DataTable } from '../components/DataTable';

interface Derived {
  kuralAciklamasi: string[];
  uyarilar: string[];
  yaz: { basvuru: DateRange; enErkenBaslangic: string; enGecBitis: string; enGecBitisTahmini: boolean; yazOkulu: DateRange | null };
  donemIci: { donem: 'guz' | 'bahar'; aralik: DateRange; yasak: (DateRange & { baslik: string })[] }[];
  ogrenme: {
    gozlemler: { academicYear: string; acilis: string; kapanis: string; kaynak: string }[];
    acilisAdaylari: string[];
    kapanisAdaylari: string[];
  };
}

interface CalendarRow {
  academicYear: string;
  sourceUrl: string | null;
  data: AkademikTakvim;
  extraction: 'ai' | 'elle' | 'seed';
  derived: Derived | null;
  status: 'taslak' | 'onaylandi';
  fetchedAt: string;
  updatedAt: string;
  approvedAt: string | null;
}

interface EventRow {
  id: string;
  academicYear: string;
  kind: string;
  title: string;
  start: string;
  end: string;
  source: string;
  approved: boolean;
  overridden: boolean;
}

interface Observation {
  id: string;
  academicYear: string;
  start: string;
  end: string;
  source: string;
}

interface AdminCalendar {
  calendars: CalendarRow[];
  events: EventRow[];
  observations: Observation[];
  lastSync: { startedAt: string; ok: boolean; message: string } | null;
  pageUrl: string;
  currentYear: string;
}

const EXTRACTION: Record<CalendarRow['extraction'], string> = {
  ai: 'PDF’ten AI ile çıkarıldı',
  elle: 'Komisyon elle girdi',
  seed: 'Başlangıç verisi (PDF’ten)',
};

const dt = (s: string) => new Date(s).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short' });
const range = (r: DateRange) => (r.start === r.end ? trDate(r.start) : `${trDate(r.start)} – ${trDate(r.end)}`);

export function Calendar() {
  const [state, setState] = useState<AdminCalendar | null>(null);
  const [year, setYear] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const s = await api.get<AdminCalendar>('/api/admin/calendar');
    setState(s);
    setYear((y) => y ?? s.calendars.at(-1)?.academicYear ?? null);
  }, []);

  useEffect(() => {
    load().catch((e) => setError(errorText(e)));
  }, [load]);

  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const r = await fn();
      await load();
      if (done) setInfo(done);
      return r;
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (!state) return error ? <p className="error">{error}</p> : <p className="muted">Yükleniyor…</p>;

  const cal = state.calendars.find((c) => c.academicYear === year);
  const years = [...state.calendars].reverse();

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>Akademik takvim ve başvuru pencereleri</h1>
          <p className="muted">
            “Takvimi şimdi çek”e bastığınızda sistem{' '}
            <a href={state.pageUrl} target="_blank" rel="noreferrer">
              akademik takvim sayfasından
            </a>{' '}
            {state.currentYear} takviminin PDF’ini indirip AI ile okur. Başvuru pencereleri, önceki yılın takvimi ile bölümün o yılki
            uygulaması eşleştirilerek bulunan kuralla hesaplanır ve sizin onayınızdan sonra öğrencilere uygulanır. Geçmiş yılların
            takvimi yeniden okunmaz ve onay beklemez.
          </p>
        </div>
        <div className="actions">
          <button
            className="btn primary"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const r = await api.post<{ ok: boolean; message: string }>('/api/admin/calendar/sync');
                if (!r.ok) throw new Error(r.message);
                setInfo(r.message);
              })
            }
          >
            Takvimi şimdi çek
          </button>
          <PdfUpload placeholder={state.currentYear} busy={busy} onUpload={(file, y) => run(() => uploadPdf(file, y), 'PDF okundu, tarihler güncellendi.')} />
        </div>
      </div>

      {state.lastSync && (
        <p className={state.lastSync.ok ? 'muted' : 'warn'}>
          Son çekim: {dt(state.lastSync.startedAt)}: {state.lastSync.message}
        </p>
      )}
      {error && <p className="error">{error}</p>}
      {info && <p className="preview ok">{info}</p>}

      <div className="tabs">
        {years.map((c) => {
          const past = c.academicYear < state.currentYear;
          return (
            <button key={c.academicYear} className={c.academicYear === year ? 'tab active' : 'tab'} onClick={() => setYear(c.academicYear)}>
              {c.academicYear}
              <span className={`pill ${past || c.status === 'onaylandi' ? 'pill-komisyon_onayladi' : 'pill-warn'}`}>
                {past ? 'Geçmiş yıl' : c.status === 'onaylandi' ? 'Onaylı' : 'Onay bekliyor'}
              </span>
            </button>
          );
        })}
      </div>

      {!cal && <div className="empty">Henüz takvim yok. “Takvimi şimdi çek” ya da PDF yükleyin.</div>}
      {cal && (
        <>
          <div className={`card ${cal.status === 'onaylandi' || cal.academicYear < state.currentYear ? 'ok-card' : 'warn-card'}`}>
            <div className="page-head">
              <div>
                <h2>{cal.academicYear} eğitim-öğretim yılı</h2>
                <p className="muted">
                  {EXTRACTION[cal.extraction]} · son değişiklik {dt(cal.updatedAt)}
                  {cal.sourceUrl && (
                    <>
                      {' · '}
                      <a href={cal.sourceUrl} target="_blank" rel="noreferrer">
                        PDF
                      </a>
                    </>
                  )}
                  {cal.approvedAt && <> · onay {dt(cal.approvedAt)}</>}
                </p>
              </div>
              {cal.academicYear < state.currentYear ? (
                <span className="muted">Geçmiş yıl: kuralın öğrenildiği veri, onay gerekmez.</span>
              ) : cal.status === 'onaylandi' ? (
                <button className="btn" disabled={busy} onClick={() => run(() => api.post(`/api/admin/calendar/${cal.academicYear}/unapprove`))}>
                  Onayı geri al
                </button>
              ) : (
                <button
                  className="btn primary"
                  disabled={busy}
                  onClick={() => run(() => api.post(`/api/admin/calendar/${cal.academicYear}/approve`), 'Takvim onaylandı; pencereler öğrencilere uygulanıyor.')}
                >
                  Tarihleri ve pencereleri onayla
                </button>
              )}
            </div>
            {cal.derived && <DerivedView d={cal.derived} />}
          </div>

          <WindowsEditor
            events={state.events.filter((e) => e.academicYear === cal.academicYear && e.source === 'turetilmis')}
            busy={busy}
            run={run}
          />

          <CalendarEditor key={`${cal.academicYear}-${cal.updatedAt}`} cal={cal} busy={busy} run={run} />
        </>
      )}

      <Observations observations={state.observations} years={state.calendars.map((c) => c.academicYear)} busy={busy} run={run} />
    </section>
  );
}

async function uploadPdf(file: File, year: string) {
  const fd = new FormData();
  if (year) fd.append('academicYear', year);
  fd.append('file', file);
  const res = await fetch('/api/admin/calendar/upload', { method: 'POST', body: fd, credentials: 'same-origin' });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
  return data;
}

function PdfUpload({ busy, onUpload, placeholder }: { busy: boolean; onUpload: (f: File, year: string) => void; placeholder: string }) {
  const [year, setYear] = useState('');
  return (
    <span className="upload-row">
      <input className="year-input" value={year} onChange={(e) => setYear(e.target.value)} placeholder={`yıl (ör. ${placeholder})`} title="Boş bırakırsanız yıl PDF’ten okunur" />
      <label className="btn">
        PDF yükle
        <input
          type="file"
          accept="application/pdf"
          hidden
          disabled={busy}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onUpload(f, year.trim());
            e.target.value = '';
          }}
        />
      </label>
    </span>
  );
}

function DerivedView({ d }: { d: Derived }) {
  return (
    <div className="two-col">
      <div>
        <h3>Yaz stajı</h3>
        <dl className="facts">
          <dt>Başvuru</dt>
          <dd>
            <strong>{range(d.yaz.basvuru)}</strong>
            <small className="muted block">kapanış {gunAdi(d.yaz.basvuru.end)}</small>
          </dd>
          <dt>Staj en erken</dt>
          <dd>
            {trDate(d.yaz.enErkenBaslangic)} {gunAdi(d.yaz.enErkenBaslangic)}
          </dd>
          <dt>Staj en geç</dt>
          <dd>
            {trDate(d.yaz.enGecBitis)} {d.yaz.enGecBitisTahmini && <span className="pill pill-warn">tahmini</span>}
          </dd>
          {d.yaz.yazOkulu && (
            <>
              <dt>Yaz öğretimi</dt>
              <dd>{range(d.yaz.yazOkulu)} (kayıtlı öğrenci bu aralıkta staj yapamaz)</dd>
            </>
          )}
        </dl>
        <h3>Dönem içi staj</h3>
        <p className="muted">Başvuru, stajın başlayacağı aydan önceki ayın 10’una kadar yapılır. Sınav haftalarında staj yapılamaz:</p>
        <ul>
          {d.donemIci.flatMap((x) => x.yasak).map((y) => (
            <li key={y.baslik}>
              {y.baslik}: {range(y)}
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h3>Kural nereden geldi?</h3>
        {d.ogrenme.gozlemler.length > 0 ? (
          <p className="muted">
            {d.ogrenme.gozlemler
              .map((g) => `${g.academicYear} takvimi ↔ bölümün uygulaması ${trDate(g.acilis)}–${trDate(g.kapanis)} (${g.kaynak})`)
              .join('; ')}{' '}
            eşleştirildi.
          </p>
        ) : (
          <p className="warn">Önceki yıla ait bölüm uygulaması girilmemiş; varsayılan kural kullanıldı.</p>
        )}
        <ul>
          {d.kuralAciklamasi.map((k) => (
            <li key={k}>{k}</li>
          ))}
        </ul>
        {(d.ogrenme.acilisAdaylari.length > 1 || d.ogrenme.kapanisAdaylari.length > 1) && (
          <details>
            <summary className="muted">Önceki yıla aynı derecede uyan diğer yorumlar</summary>
            <ul className="muted">
              {d.ogrenme.acilisAdaylari.slice(1).map((a) => (
                <li key={`a-${a}`}>Açılış: {a}</li>
              ))}
              {d.ogrenme.kapanisAdaylari.slice(1).map((a) => (
                <li key={`k-${a}`}>Kapanış: {a}</li>
              ))}
            </ul>
          </details>
        )}
        {d.uyarilar.length > 0 && (
          <div className="notice">
            <strong>Kontrol edin</strong>
            <ul>
              {d.uyarilar.map((u) => (
                <li key={u}>{u}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

type Run = (fn: () => Promise<unknown>, done?: string) => Promise<unknown>;

function WindowsEditor({ events, busy, run }: { events: EventRow[]; busy: boolean; run: Run }) {
  const [edits, setEdits] = useState<Record<string, DateRange>>({});
  if (events.length === 0) return null;
  return (
    <div className="card">
      <h2>Türetilen pencereler</h2>
      <p className="muted">Gerekirse tarihi değiştirip kaydedin. Elle düzeltilen pencere, takvim yeniden çekildiğinde korunur.</p>
      <DataTable>
        <thead>
          <tr>
            <th>Pencere</th>
            <th>Başlangıç</th>
            <th>Bitiş</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {events.map((e) => {
            const v = edits[e.id] ?? { start: e.start, end: e.end };
            const dirty = v.start !== e.start || v.end !== e.end;
            const set = (k: keyof DateRange, val: string) => setEdits({ ...edits, [e.id]: { ...v, [k]: val } });
            return (
              <tr key={e.id}>
                <td>
                  {e.title}
                  {e.overridden && <span className="pill pill-warn">elle düzeltildi</span>}
                </td>
                <td>
                  <input type="date" value={v.start} onChange={(x) => set('start', x.target.value)} />
                </td>
                <td>
                  <input type="date" value={v.end} onChange={(x) => set('end', x.target.value)} />
                </td>
                <td>
                  <div className="row-actions">
                    {dirty && (
                      <button
                        className="btn small primary"
                        disabled={busy}
                        onClick={() =>
                          run(async () => {
                            await api.put(`/api/admin/calendar/events/${e.id}`, v);
                            setEdits(({ [e.id]: _, ...rest }) => rest);
                          })
                        }
                      >
                        Kaydet
                      </button>
                    )}
                    {e.overridden && !dirty && (
                      <button className="btn small" disabled={busy} onClick={() => run(() => api.del(`/api/admin/calendar/events/${e.id}/override`))}>
                        Kurala dön
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </DataTable>
    </div>
  );
}

function CalendarEditor({ cal, busy, run }: { cal: CalendarRow; busy: boolean; run: Run }) {
  const [data, setData] = useState<AkademikTakvim>(cal.data);
  const [tekDers, setTekDers] = useState(cal.data.tekDers.join(', '));
  const dirty = JSON.stringify(data) !== JSON.stringify(cal.data) || tekDers !== cal.data.tekDers.join(', ');

  const setRange = (key: (typeof TAKVIM_ALANLARI)[number][0], k: keyof DateRange, v: string) => {
    const cur = data[key] ?? { start: '', end: '' };
    setData({ ...data, [key]: { ...cur, [k]: v } });
  };

  return (
    <details className="card" open={cal.extraction === 'ai' && cal.status === 'taslak'}>
      <summary>
        <strong>Takvimden okunan tarihler</strong> <span className="muted">(AI’nın PDF’ten okuduğunu kontrol edin, gerekirse düzeltin)</span>
      </summary>
      <DataTable>
        <thead>
          <tr>
            <th>Satır</th>
            <th>Başlangıç</th>
            <th>Bitiş</th>
          </tr>
        </thead>
        <tbody>
          {TAKVIM_ALANLARI.map(([key, label]) => {
            const r = data[key];
            const optional = key === 'yazOkulu' || key === 'yazOkuluSinav';
            return (
              <tr key={key}>
                <td>{label}</td>
                <td>
                  <input type="date" value={r?.start ?? ''} onChange={(e) => setRange(key, 'start', e.target.value)} />
                </td>
                <td>
                  <input type="date" value={r?.end ?? ''} onChange={(e) => setRange(key, 'end', e.target.value)} />
                  {optional && r && (
                    <button className="link" onClick={() => setData({ ...data, [key]: null })}>
                      Bu yıl yok
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
          <tr>
            <td>Tek ders sınavları</td>
            <td colSpan={2}>
              <input value={tekDers} onChange={(e) => setTekDers(e.target.value)} placeholder="2026-09-22, 2027-02-05" />
            </td>
          </tr>
        </tbody>
      </DataTable>
      <div className="actions">
        <button
          className="btn primary"
          disabled={busy || !dirty}
          onClick={() =>
            run(
              () =>
                api.put(`/api/admin/calendar/${cal.academicYear}`, {
                  data: { ...data, tekDers: tekDers.split(',').map((s) => s.trim()).filter(Boolean) },
                }),
              'Tarihler kaydedildi, pencereler yeniden hesaplandı. Onaylamayı unutmayın.',
            )
          }
        >
          Tarihleri kaydet
        </button>
      </div>
    </details>
  );
}

function Observations({ observations, years, busy, run }: { observations: Observation[]; years: string[]; busy: boolean; run: Run }) {
  const [form, setForm] = useState({ academicYear: years.at(-2) ?? years.at(-1) ?? '', start: '', end: '', source: '' });
  return (
    <div className="card">
      <h2>Bölümün önceki yıllardaki uygulaması</h2>
      <p className="muted">
        Kural bu kayıtlardan öğrenilir: o yılın takviminde hangi tarih başvurunun açılışını ve kapanışını belirlemiş, sistem bunu bulur.
        Daha çok yıl girildikçe kural daha güvenilir olur.
      </p>
      {observations.length > 0 && (
        <DataTable>
          <thead>
            <tr>
              <th>Yıl</th>
              <th>Yaz stajı başvurusu</th>
              <th>Kaynak</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {observations.map((o) => (
              <tr key={o.id}>
                <td>{o.academicYear}</td>
                <td>{range(o)}</td>
                <td>{o.source}</td>
                <td>
                  <button className="btn small danger" disabled={busy} onClick={() => run(() => api.del(`/api/admin/calendar/observations/${o.academicYear}`))}>
                    Sil
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
      <div className="grid" style={{ marginTop: '1rem' }}>
        <label>
          Eğitim-öğretim yılı
          <select value={form.academicYear} onChange={(e) => setForm({ ...form, academicYear: e.target.value })}>
            {years.map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
        </label>
        <label>
          Başvuru açılışı
          <input type="date" value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} />
        </label>
        <label>
          Başvuru kapanışı
          <input type="date" value={form.end} onChange={(e) => setForm({ ...form, end: e.target.value })} />
        </label>
        <label className="span2">
          Kaynak
          <input value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })} placeholder="ör. bölüm duyurusu, 2026 yaz" />
        </label>
      </div>
      <div className="actions">
        <button
          className="btn"
          disabled={busy || !form.start || !form.end || form.source.trim().length < 3}
          onClick={() =>
            run(
              () => api.put(`/api/admin/calendar/observations/${form.academicYear}`, { start: form.start, end: form.end, source: form.source }),
              'Kayıt eklendi, kural yeniden öğrenildi.',
            )
          }
        >
          Kaydet ve kuralı yeniden öğren
        </button>
      </div>
    </div>
  );
}

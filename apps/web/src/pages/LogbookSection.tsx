import {
  type ApplicationForm,
  CLOSING_STATE_LABELS,
  type ClosingState,
  EVALUATION_FORM_CHANNEL_LABELS,
  EVALUATION_FORM_CHANNELS,
  type EvaluationFormChannel,
  LOGBOOK_STATUS_LABELS,
  type LogbookReport,
  type LogbookStatus,
  trDate,
} from '@baun-staj/shared';
import { useCallback, useEffect, useState } from 'react';
import { api, errorText } from '../api';
import { useSession } from '../session';

interface Closing {
  applicable: boolean;
  uploadOpensOn: string;
  canUpload: boolean;
  state: ClosingState;
  logbook: {
    status: LogbookStatus;
    originalName: string;
    sizeBytes: number;
    pageCount: number | null;
    version: number;
    uploadedAt: string;
    acceptedDays: number | null;
    decisionNote: string | null;
    decidedAt: string | null;
    decidedByName: string | null;
  } | null;
  review: LogbookReport | null;
  evaluationForm: {
    receivedOn: string;
    receivedVia?: EvaluationFormChannel;
    employerResult?: 'olumlu' | 'olumsuz' | null;
    note?: string | null;
    originalName?: string;
    uploadedByName?: string;
  } | null;
}

export function ClosingPill({ state }: { state: ClosingState }) {
  return <span className={`pill closing-${state}`}>{CLOSING_STATE_LABELS[state]}</span>;
}

/** Staj sonrası: defter yükleme, AI özeti, komisyon kararı ve sicil fişi arşivi. */
export function LogbookSection({ applicationId, form, onChange }: { applicationId: string; form: ApplicationForm; onChange?: () => void }) {
  const { user } = useSession();
  const role = user!.role;
  const [c, setC] = useState<Closing | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(
    () => api.get<Closing>(`/api/applications/${applicationId}/logbook`).then(setC).catch((e) => setError(errorText(e))),
    [applicationId],
  );
  useEffect(() => {
    load();
  }, [load]);

  const act = async (label: string, fn: () => Promise<unknown>) => {
    setError('');
    setBusy(label);
    try {
      await fn();
      await load();
      onChange?.();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy('');
    }
  };

  if (!c) return error ? <p className="error">{error}</p> : null;
  if (!c.applicable) return null;
  const lb = c.logbook;
  const base = `/api/applications/${applicationId}`;

  return (
    <>
      <div className="card">
        <div className="card-head">
          <h2>Staj defteri</h2>
          <ClosingPill state={c.state} />
        </div>
        {error && <p className="error">{error}</p>}
        {!lb && c.state === 'devam_ediyor' && (
          <p className="muted">Staj bitince ({trDate(c.uploadOpensOn)} ve sonrası) defterinizi tek PDF olarak buradan yükleyeceksiniz.</p>
        )}
        {!lb && c.state === 'defter_bekleniyor' && (
          <p className={role === 'ogrenci' ? '' : 'muted'}>
            {role === 'ogrenci'
              ? 'Stajınız bitti. Her günün kaydı tarihli, staj sorumlusunca imzalı ve kaşeli olacak şekilde defterinizi tek PDF olarak yükleyin.'
              : 'Öğrenci defteri henüz yüklemedi.'}
          </p>
        )}
        {lb && (
          <dl className="facts">
            <dt>Dosya</dt>
            <dd>
              <a href={`${base}/logbook/file`} target="_blank" rel="noreferrer">
                {lb.originalName}
              </a>{' '}
              <small className="muted">
                ({Math.ceil(lb.sizeBytes / 1024)} KB{lb.pageCount ? ` · ${lb.pageCount} sayfa` : ''}
                {lb.version > 1 ? ` · ${lb.version}. sürüm` : ''})
              </small>
            </dd>
            <dt>Yüklendi</dt>
            <dd>{new Date(lb.uploadedAt).toLocaleString('tr-TR')}</dd>
            <dt>Durum</dt>
            <dd>{LOGBOOK_STATUS_LABELS[lb.status]}</dd>
            {lb.acceptedDays !== null && (
              <>
                <dt>Kabul edilen</dt>
                <dd>
                  <strong>{lb.acceptedDays}</strong> / {form.declaredDays} iş günü
                </dd>
              </>
            )}
            {lb.decisionNote && (
              <>
                <dt>Komisyon notu</dt>
                <dd>{lb.decisionNote}</dd>
              </>
            )}
            {lb.decidedAt && (
              <>
                <dt>Karar</dt>
                <dd>
                  {new Date(lb.decidedAt).toLocaleString('tr-TR')}
                  {lb.decidedByName && <span className="muted"> · {lb.decidedByName}</span>}
                </dd>
              </>
            )}
          </dl>
        )}
        {c.canUpload && (
          <label className={`btn ${lb ? '' : 'primary'}`}>
            {busy === 'upload' ? 'Defter inceleniyor…' : lb ? 'Defteri yeniden yükle' : 'Defteri yükle (PDF)'}
            <input
              type="file"
              hidden
              accept=".pdf,application/pdf"
              disabled={!!busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) act('upload', () => api.upload(`${base}/logbook`, f));
                e.target.value = '';
              }}
            />
          </label>
        )}
        {c.canUpload && lb?.status === 'komisyon_bekliyor' && (
          <p className="muted small-print">Komisyon karar verene kadar defteri düzeltip yeniden yükleyebilirsiniz; ön inceleme yenilenir.</p>
        )}
      </div>

      {c.review && <ReviewCard report={c.review} declaredDays={form.declaredDays} canRerun={role === 'komisyon'} busy={busy} onRerun={() => act('review', () => api.post(`${base}/logbook/review`))} />}

      {role === 'komisyon' && lb && lb.status !== 'duzeltme_istendi' && (
        <DecisionCard
          key={`${lb.version}-${lb.status}`}
          declaredDays={form.declaredDays}
          suggested={c.review?.analysis.validEntryDays}
          current={lb.status}
          busy={busy}
          onDecide={(body) => act('decision', () => api.post(`${base}/logbook/decision`, body))}
        />
      )}

      <EvaluationCard c={c} base={base} role={role} busy={busy} act={act} />
    </>
  );
}

function ReviewCard({ report, declaredDays, canRerun, busy, onRerun }: { report: LogbookReport; declaredDays: number; canRerun: boolean; busy: string; onRerun: () => void }) {
  const a = report.analysis;
  const warnings = a.warnings.filter((w) => w.severity === 'uyari');
  const infos = a.warnings.filter((w) => w.severity === 'bilgi');
  return (
    <div className={`card ${warnings.length ? 'warn-card' : 'ok-card'}`}>
      <div className="card-head">
        <h2>Defter ön incelemesi</h2>
        {canRerun && (
          <button className="btn small" disabled={!!busy} onClick={onRerun}>
            {busy === 'review' ? 'İnceleniyor…' : 'Yeniden incele'}
          </button>
        )}
      </div>
      <p className="muted">
        Yapay zekâ ve kural denetimi defteri kabul ya da reddetmez; yalnızca özet çıkarır ve dikkat edilecek noktaları gösterir. Kabul edilen gün
        sayısına komisyon karar verir.
      </p>
      <div className="stats">
        <div>
          <strong>{a.textChars ? a.validEntryDays : '—'}</strong>
          <span>geçerli günlük kayıt</span>
        </div>
        <div>
          <strong>{declaredDays}</strong>
          <span>beyan edilen iş günü</span>
        </div>
        <div>
          <strong>{a.expectedDates.length}</strong>
          <span>takvime göre iş günü</span>
        </div>
        <div>
          <strong>{a.pageCount || '—'}</strong>
          <span>sayfa</span>
        </div>
      </div>

      <h3>AI özeti</h3>
      {report.ai ? (
        <>
          <p className="note-body">{report.ai.summary}</p>
          {report.ai.topics.length > 0 && (
            <>
              <h4>Yapılan işler</h4>
              <ul className="compact">
                {report.ai.topics.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </>
          )}
          {report.ai.technologies.length > 0 && (
            <div className="chips">
              {report.ai.technologies.map((t) => (
                <span key={t} className="chip">
                  {t}
                </span>
              ))}
            </div>
          )}
          {report.ai.concerns.length > 0 && (
            <>
              <h4>AI'ın dikkat çektiği noktalar</h4>
              <ul className="compact">
                {report.ai.concerns.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </>
          )}
        </>
      ) : (
        <p className="warn">{report.aiError ?? 'AI özeti yok.'}</p>
      )}

      <h3>Tarih ve gün denetimi</h3>
      {warnings.length === 0 && infos.length === 0 && <p className="ok-text">Her iş günü için kayıt var; tarih, tatil ve tekrar denetiminde sorun bulunmadı.</p>}
      <ul className="findings">
        {[...warnings, ...infos].map((w) => (
          <li key={w.code} className={`finding ${w.severity === 'uyari' ? 'f-hata sev-uyari' : 'f-kontrol_edilemedi'}`}>
            <span className="fid">{w.code}</span>
            <div>
              <strong>{w.title}</strong>
              <span className="ftag">{w.severity === 'uyari' ? 'Uyarı' : 'Bilgi'}</span>
              <p>{w.message}</p>
            </div>
          </li>
        ))}
      </ul>
      <small className="muted">
        {new Date(report.createdAt).toLocaleString('tr-TR')} · {report.model === 'mock' ? 'deneme modu (AI anahtarı yok)' : report.model}
        {report.usedImages ? ' · taranmış sayfalar görüntüden okundu' : ''}
      </small>
    </div>
  );
}

function DecisionCard({
  declaredDays,
  suggested,
  current,
  busy,
  onDecide,
}: {
  declaredDays: number;
  suggested?: number;
  current: LogbookStatus;
  busy: string;
  onDecide: (b: { decision: 'kabul' | 'duzeltme' | 'ret'; acceptedDays?: number; note?: string }) => void;
}) {
  const [days, setDays] = useState(String(declaredDays));
  const [note, setNote] = useState('');
  const n = Number(days);
  const daysOk = Number.isInteger(n) && n >= 0 && n <= declaredDays;
  const needNote = daysOk && n < declaredDays;
  return (
    <div className="card">
      <h2>{current === 'komisyon_bekliyor' ? 'Komisyon kararı: defter' : 'Defter kararını değiştir'}</h2>
      <div className="decision-row">
        <label>
          Kabul edilen iş günü (en fazla {declaredDays})
          <input type="number" min={0} max={declaredDays} value={days} onChange={(e) => setDays(e.target.value)} />
        </label>
        {suggested !== undefined && suggested < declaredDays && (
          <button className="link" onClick={() => setDays(String(suggested))}>
            Defterdeki geçerli kayıt sayısını kullan ({suggested})
          </button>
        )}
      </div>
      <textarea
        value={note}
        onChange={(e) => setNote(e.target.value)}
        rows={3}
        placeholder={needNote ? 'Eksik sayılan günlerin nedeni (zorunlu)' : 'Not (ret ve düzeltme için zorunlu)'}
      />
      <div className="actions">
        <button
          className="btn primary"
          disabled={!!busy || !daysOk || (needNote && note.trim().length < 5)}
          onClick={() => onDecide({ decision: 'kabul', acceptedDays: n, note: note.trim() || undefined })}
        >
          Kabul et ({daysOk ? n : '?'} gün)
        </button>
        <button className="btn" disabled={!!busy || note.trim().length < 5} onClick={() => onDecide({ decision: 'duzeltme', note: note.trim() })}>
          Düzeltme iste
        </button>
        <button className="btn danger" disabled={!!busy || note.trim().length < 5} onClick={() => onDecide({ decision: 'ret', note: note.trim() })}>
          Reddet
        </button>
      </div>
    </div>
  );
}

function EvaluationCard({ c, base, role, busy, act }: { c: Closing; base: string; role: string; busy: string; act: (l: string, fn: () => Promise<unknown>) => void }) {
  const staff = role === 'komisyon' || role === 'staj_burosu';
  const ev = c.evaluationForm;
  const today = new Date().toISOString().slice(0, 10);
  const [via, setVia] = useState<EvaluationFormChannel>('kapali_zarf');
  const [on, setOn] = useState(today);
  const [result, setResult] = useState('');
  const [note, setNote] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [open, setOpen] = useState(false);

  if (c.state === 'devam_ediyor' && !ev) return null;

  const submit = () => {
    if (!file) return;
    const q = new URLSearchParams({ receivedVia: via, receivedOn: on });
    if (result) q.set('employerResult', result);
    if (note.trim()) q.set('note', note.trim());
    act('evaluation', async () => {
      await api.upload(`${base}/evaluation-form?${q}`, file);
      setOpen(false);
      setFile(null);
    });
  };

  return (
    <div className={`card ${ev ? 'ok-card' : ''}`}>
      <h2>Staj sicil fişi</h2>
      {!ev && (
        <p className="muted">
          {role === 'ogrenci'
            ? 'Sicil fişiniz henüz bölüme ulaşmadı. Fişi işyeriniz doldurur ve kapalı zarfla bölüme gönderir; ulaşınca bildirim alırsınız.'
            : 'İşyerinden sicil fişi henüz ulaşmadı.'}
        </p>
      )}
      {ev && role === 'ogrenci' && <p>Sicil fişiniz {trDate(ev.receivedOn)} tarihinde bölüme ulaştı ve arşivlendi.</p>}
      {ev && role !== 'ogrenci' && (
        <dl className="facts">
          <dt>Ulaştı</dt>
          <dd>
            {trDate(ev.receivedOn)} · {ev.receivedVia ? EVALUATION_FORM_CHANNEL_LABELS[ev.receivedVia] : ''}
          </dd>
          <dt>İşyeri görüşü</dt>
          <dd>{ev.employerResult === 'olumlu' ? 'Olumlu' : ev.employerResult === 'olumsuz' ? 'Olumsuz' : '—'}</dd>
          {ev.note && (
            <>
              <dt>Not</dt>
              <dd>{ev.note}</dd>
            </>
          )}
          <dt>Dosya</dt>
          <dd>
            {staff ? (
              <a href={`${base}/evaluation-form/file`} target="_blank" rel="noreferrer">
                {ev.originalName}
              </a>
            ) : (
              <span className="muted">Komisyon ve staj bürosu görebilir</span>
            )}
            {ev.uploadedByName && <small className="muted"> · arşive ekleyen: {ev.uploadedByName}</small>}
          </dd>
        </dl>
      )}
      {staff && !open && (
        <button className="btn" onClick={() => setOpen(true)}>
          {ev ? 'Sicil fişini değiştir' : 'Sicil fişini arşive ekle'}
        </button>
      )}
      {staff && open && (
        <div className="form evaluation-form">
          <div className="grid">
            <label>
              Nasıl ulaştı
              <select value={via} onChange={(e) => setVia(e.target.value as EvaluationFormChannel)}>
                {EVALUATION_FORM_CHANNELS.map((k) => (
                  <option key={k} value={k}>
                    {EVALUATION_FORM_CHANNEL_LABELS[k]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Ulaştığı tarih
              <input type="date" value={on} max={today} onChange={(e) => setOn(e.target.value)} />
            </label>
            <label>
              İşyeri genel değerlendirmesi
              <select value={result} onChange={(e) => setResult(e.target.value)}>
                <option value="">Belirtilmemiş</option>
                <option value="olumlu">Olumlu</option>
                <option value="olumsuz">Olumsuz</option>
              </select>
            </label>
            <label className="span2">
              Not
              <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ör. zarf mühürlü geldi" />
            </label>
            <label>
              Taranmış fiş (PDF/JPEG/PNG)
              <input type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </label>
          </div>
          <div className="actions">
            <button className="btn primary" disabled={!file || !!busy} onClick={submit}>
              {busy === 'evaluation' ? 'Kaydediliyor…' : 'Arşive ekle'}
            </button>
            <button className="btn" onClick={() => setOpen(false)}>
              Vazgeç
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

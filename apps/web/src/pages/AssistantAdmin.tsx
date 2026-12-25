import { ThumbsDown } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorText } from '../api';
import { DataTable } from '../components/DataTable';

interface IndexStatus {
  at: string;
  ok: boolean;
  message: string;
  model: string;
  chunks: number;
  embedded: number;
  vectorBackend: 'pgvector' | 'uygulama';
}

interface Overview {
  status: IndexStatus | null;
  llm: { provider: string; model: string };
  files: { name: string; title: string; priority: number }[];
  chunks: { dosya: number; kontrol: number; sss: number };
  stats: { questions: number; users: number; unanswered: number; negative: number; positive: number };
  review: { id: string; question: string; answer: string; createdAt: string; unanswered: boolean; feedback: number | null; dateWarning: boolean }[];
  faqs: { id: string; question: string; answer: string; updatedAt: string }[];
}

interface Draft {
  id: string | null;
  question: string;
  answer: string;
}

export function AssistantAdmin() {
  const [data, setData] = useState<Overview | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);

  const load = useCallback(() => api.get<Overview>('/api/admin/assistant').then(setData).catch((e) => setErr(errorText(e))), []);
  useEffect(() => {
    void load();
  }, [load]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const saveDraft = () =>
    run(async () => {
      if (!draft) return;
      const body = { question: draft.question, answer: draft.answer };
      if (draft.id) await api.put(`/api/admin/assistant/faq/${draft.id}`, body);
      else await api.post('/api/admin/assistant/faq', body);
      setDraft(null);
    });

  if (!data) return <p className="muted">{err ?? 'Yükleniyor…'}</p>;
  const s = data.status;

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>Asistan bilgi tabanı</h1>
          <p className="muted">
            Asistan; aşağıdaki dosyalardan, ön kontrol listesinden ve komisyonun eklediği SSS'den cevap verir. Dosyalar depoda{' '}
            <code>config/bilgi-tabani</code> klasöründedir.
          </p>
        </div>
        <div className="actions">
          <Link className="btn" to="/asistan">
            Asistana dön
          </Link>
          <button className="btn primary" disabled={busy} onClick={() => run(() => api.post('/api/admin/assistant/reindex'))}>
            {busy ? 'İşleniyor…' : 'Yeniden indeksle'}
          </button>
        </div>
      </div>
      {err && <p className="error">{err}</p>}

      <div className="two-col">
        <div className={`card ${s?.ok ? 'ok-card' : 'warn-card'}`}>
          <h2>Durum</h2>
          {s ? (
            <dl className="facts">
              <dt>Son indeks</dt>
              <dd>{new Date(s.at).toLocaleString('tr-TR')}</dd>
              <dt>Sonuç</dt>
              <dd>{s.message}</dd>
              <dt>Parçalar</dt>
              <dd>
                {s.chunks} ({data.chunks.dosya} dosya, {data.chunks.kontrol} kontrol maddesi, {data.chunks.sss} SSS)
              </dd>
              <dt>Gömme modeli</dt>
              <dd>
                {s.model}
                {s.model.startsWith('yerel') && <span className="muted"> (deneme modu; Evren anahtarıyla qwen3-embedding-8b kullanılır)</span>}
              </dd>
              <dt>Vektör araması</dt>
              <dd>{s.vectorBackend === 'pgvector' ? 'pgvector (veritabanında)' : 'uygulamada (pgvector kurulu değil)'}</dd>
              <dt>Sohbet modeli</dt>
              <dd>{data.llm.provider === 'mock' ? 'Deneme modu (AI yok)' : data.llm.model}</dd>
            </dl>
          ) : (
            <p className="muted">Henüz indekslenmedi.</p>
          )}
        </div>
        <div className="card">
          <h2>Son 30 gün</h2>
          <div className="stats">
            <div>
              <strong>{data.stats.questions}</strong>
              <span>soru</span>
            </div>
            <div>
              <strong>{data.stats.users}</strong>
              <span>kullanıcı</span>
            </div>
            <div>
              <strong>{data.stats.unanswered}</strong>
              <span>cevapsız</span>
            </div>
            <div>
              <strong>
                {data.stats.positive} / {data.stats.negative}
              </strong>
              <span>yaradı / yaramadı</span>
            </div>
          </div>
          <h3>Dosyalar</h3>
          <ul className="compact">
            {data.files.map((f) => (
              <li key={f.name}>
                {f.title} <span className="muted">({f.name})</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Gözden geçirilecek sorular</h2>
        </div>
        <p className="muted">Kaynaklarda cevabı bulunamayan, "işe yaramadı" işaretlenen ya da doğrulanamayan tarih içeren cevaplar. Kim sorduğu gösterilmez.</p>
        {data.review.length === 0 ? (
          <div className="empty">Şimdilik yok.</div>
        ) : (
          <DataTable>
            <thead>
              <tr>
                <th>Soru</th>
                <th>Neden</th>
                <th>Tarih</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.review.map((r) => (
                <tr key={r.id}>
                  <td>
                    {r.question}
                    <details>
                      <summary className="muted">Verilen cevap</summary>
                      <p className="note-body">{r.answer}</p>
                    </details>
                  </td>
                  <td>
                    {r.unanswered && <span className="pill pill-warn">cevapsız</span>}
                    {r.feedback === -1 && (
                      <span className="pill pill-ai_geri_cevirdi">
                        <ThumbsDown size={14} aria-hidden /> İşe yaramadı
                      </span>
                    )}
                    {r.dateWarning && <span className="pill pill-warn">tarih</span>}
                  </td>
                  <td>{new Date(r.createdAt).toLocaleDateString('tr-TR')}</td>
                  <td>
                    <button className="btn small" onClick={() => setDraft({ id: null, question: r.question, answer: '' })}>
                      SSS'ye ekle
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        )}
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Komisyonun SSS'leri</h2>
          <button className="btn small" onClick={() => setDraft({ id: null, question: '', answer: '' })}>
            Yeni SSS
          </button>
        </div>
        {draft && (
          <div className="faq-edit">
            <label>
              Soru
              <input value={draft.question} maxLength={500} onChange={(e) => setDraft({ ...draft, question: e.target.value })} />
            </label>
            <label>
              Cevap
              <textarea rows={4} value={draft.answer} maxLength={4000} onChange={(e) => setDraft({ ...draft, answer: e.target.value })} />
            </label>
            <div className="actions">
              <button className="btn primary" disabled={busy || draft.question.trim().length < 5 || draft.answer.trim().length < 2} onClick={saveDraft}>
                Kaydet ve indeksle
              </button>
              <button className="btn" onClick={() => setDraft(null)}>
                Vazgeç
              </button>
            </div>
          </div>
        )}
        {data.faqs.length === 0 ? (
          <p className="muted">Henüz SSS eklenmedi. Dosyalardaki SSS'ye ek olarak buraya kısa soru-cevaplar yazabilirsiniz.</p>
        ) : (
          <ul className="notes">
            {data.faqs.map((f) => (
              <li key={f.id}>
                <strong>{f.question}</strong>
                <p className="note-body">{f.answer}</p>
                <div className="row-actions">
                  <button className="btn small" onClick={() => setDraft({ id: f.id, question: f.question, answer: f.answer })}>
                    Düzenle
                  </button>
                  <button className="btn small danger" disabled={busy} onClick={() => confirm('Bu SSS silinsin mi?') && run(() => api.del(`/api/admin/assistant/faq/${f.id}`))}>
                    Sil
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

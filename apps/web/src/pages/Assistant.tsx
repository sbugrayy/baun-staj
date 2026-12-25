import { ThumbsDown, ThumbsUp, X } from 'lucide-react';
import { trDate } from '@baun-staj/shared';
import { Fragment, type ReactNode, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorText } from '../api';
import { useSession } from '../session';

interface Hesap {
  tur: string;
  baslik: string;
  satirlar: string[];
  uyarilar: string[];
}

interface Source {
  n: number;
  title: string;
  heading: string;
  url: string | null;
  kind: string;
  excerpt: string;
}

interface Meta {
  sources?: Source[];
  hesaplar?: Hesap[];
  mode?: 'llm' | 'yerel';
  model?: string;
  unanswered?: boolean;
  unverifiedDates?: string[];
  error?: string;
}

interface Msg {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  meta: Meta;
  feedback: -1 | 1 | null;
  createdAt: string;
}

const EXAMPLES = [
  'Yaz stajı başvuruları ne zaman?',
  "6 Temmuz 2027'de başlarsam 20 iş günü ne zaman biter?",
  'İşyeri Cumartesi çalışıyor, Cumartesi sayılır mı?',
  'Ücretli stajda hangi evraklar gerekir?',
  'Sicil fişini kim doldurur?',
  'Staj defterine neler yazılmalı?',
];

/** **kalın** ve [1] kaynak işaretlerini React düğümlerine çevirir (HTML enjekte etmeden). */
function inline(text: string, onCite: (n: number) => void): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*(.+?)\*\*|\[(\d{1,2})\]/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1]) out.push(<strong key={k++}>{m[1]}</strong>);
    else {
      const n = Number(m[2]);
      out.push(
        <button key={k++} type="button" className="cite" onClick={() => onCite(n)} title="Kaynağı göster">
          {n}
        </button>,
      );
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function Answer({ text, onCite }: { text: string; onCite: (n: number) => void }) {
  const blocks = text.split(/\n{2,}/);
  return (
    <>
      {blocks.map((b, i) => {
        const lines = b.split('\n');
        const bullets = lines.filter((l) => /^\s*([-•*⚠]|\d+[.)])\s+/.test(l));
        if (bullets.length && bullets.length >= lines.length - 1) {
          const head = bullets.length < lines.length ? lines[0] : null;
          return (
            <Fragment key={i}>
              {head && <p>{inline(head, onCite)}</p>}
              <ul>
                {bullets.map((l, j) => (
                  <li key={j}>{inline(l.replace(/^\s*([-•*]|\d+[.)])\s+/, ''), onCite)}</li>
                ))}
              </ul>
            </Fragment>
          );
        }
        return <p key={i}>{inline(b, onCite)}</p>;
      })}
    </>
  );
}

function HesapCard({ h }: { h: Hesap }) {
  return (
    <div className={`hesap ${h.uyarilar.length ? 'has-warn' : ''}`}>
      <strong>{h.baslik}</strong>
      <ul>
        {h.satirlar.map((s, i) => (
          <li key={i}>{s}</li>
        ))}
        {h.uyarilar.map((u, i) => (
          <li key={`u${i}`} className="warn">
            ⚠ {u}
          </li>
        ))}
      </ul>
    </div>
  );
}

function AssistantMessage({ m, onFeedback }: { m: Msg; onFeedback: (v: -1 | 0 | 1) => void }) {
  const [open, setOpen] = useState<number | null>(null);
  const hesaplar = (m.meta.hesaplar ?? []).filter((h) => h.tur !== 'bugun');
  const sources = m.meta.sources ?? [];
  const activeSource = open !== null ? sources[open - 1] : undefined;
  const cite = (n: number) => setOpen((o) => (o === n ? null : n));
  return (
    <div className="bubble bot">
      <Answer text={m.content} onCite={cite} />
      {!!m.meta.unverifiedDates?.length && (
        <p className="notice">
          Cevapta sistemin hesaplamadığı tarih var ({m.meta.unverifiedDates.map(trDate).join(', ')}). Tarihler için aşağıdaki hesap
          kartını esas alın.
        </p>
      )}
      {m.meta.mode === 'llm' && hesaplar.length > 0 && (
        <details className="hesaplar" open={!!m.meta.unverifiedDates?.length}>
          <summary>Sistemin hesabı ({hesaplar.length})</summary>
          {hesaplar.map((h, i) => (
            <HesapCard key={i} h={h} />
          ))}
        </details>
      )}
      {sources.length > 0 && !m.meta.unanswered && (
        <div className="sources">
          <span className="muted">Kaynaklar:</span>
          {sources.map((s) => (
            <button key={s.n} type="button" className={`source ${open === s.n ? 'active' : ''}`} onClick={() => cite(s.n)}>
              {s.n}. {s.heading}
            </button>
          ))}
        </div>
      )}
      {activeSource && (
        <blockquote className="excerpt">
          <strong>
            {activeSource.title} — {activeSource.heading}
          </strong>
          <span>{activeSource.excerpt}…</span>
          {activeSource.url && (
            <a href={activeSource.url} target="_blank" rel="noreferrer">
              Asıl kaynağı aç
            </a>
          )}
        </blockquote>
      )}
      <div className="bubble-foot">
        <small className="muted">
          {m.meta.mode === 'llm' ? `AI cevabı (${m.meta.model})` : 'Deneme modu: AI kullanılmadı, kaynaklar ve hesaplar doğrudan gösterildi'}
          {' · '}
          {new Date(m.createdAt).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}
        </small>
        <span className="fb">
          <button type="button" className={m.feedback === 1 ? 'on' : ''} onClick={() => onFeedback(m.feedback === 1 ? 0 : 1)} title="İşe yaradı">
            <ThumbsUp aria-label="İşe yaradı" />
          </button>
          <button type="button" className={m.feedback === -1 ? 'on' : ''} onClick={() => onFeedback(m.feedback === -1 ? 0 : -1)} title="İşe yaramadı">
            <ThumbsDown aria-label="İşe yaramadı" />
          </button>
        </span>
      </div>
    </div>
  );
}

export interface AssistantChatProps {
  onClose: () => void;
  onBusyChange?: (busy: boolean) => void;
  onAnswer?: () => void;
}

export function AssistantChat({ onClose, onBusyChange, onAnswer }: AssistantChatProps) {
  const { user } = useSession();
  const [msgs, setMsgs] = useState<Msg[] | null>(null);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const onAnswerRef = useRef(onAnswer);

  useEffect(() => {
    onAnswerRef.current = onAnswer;
  }, [onAnswer]);

  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  useEffect(() => {
    if (!busy) {
      setElapsed(0);
      return;
    }
    const startedAt = Date.now();
    setElapsed(0);
    const id = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [busy]);

  useEffect(() => {
    api.get<Msg[]>('/api/assistant/messages').then(setMsgs).catch((e) => setErr(errorText(e)));
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [msgs, busy]);

  const send = async (text: string) => {
    const question = text.trim();
    if (!question || busy) return;
    setBusy(true);
    setErr(null);
    const temp: Msg = { id: `tmp-${Date.now()}`, role: 'user', content: question, meta: {}, feedback: null, createdAt: new Date().toISOString() };
    setMsgs((m) => [...(m ?? []), temp]);
    setQ('');
    try {
      const answer = await api.post<Msg>('/api/assistant/ask', { question });
      setMsgs((m) => [...(m ?? []), answer]);
      onAnswerRef.current?.();
    } catch (e) {
      setErr(errorText(e));
      setMsgs((m) => (m ?? []).filter((x) => x.id !== temp.id));
      setQ(question);
    } finally {
      setBusy(false);
    }
  };

  const feedback = async (id: string, value: -1 | 0 | 1) => {
    try {
      await api.post(`/api/assistant/messages/${id}/feedback`, { value });
      setMsgs((m) => (m ?? []).map((x) => (x.id === id ? { ...x, feedback: value === 0 ? null : value } : x)));
    } catch (e) {
      setErr(errorText(e));
    }
  };

  const clear = async () => {
    try {
      await api.post('/api/assistant/clear');
      setMsgs([]);
    } catch (e) {
      setErr(errorText(e));
    }
  };

  return (
    <section className="assistant-chat">
      <div className="assistant-head">
        <h2>Staj asistanı</h2>
        <div className="assistant-head-actions">
          {user?.role === 'komisyon' && (
            <Link className="btn small" to="/asistan/bilgi-tabani">
              Bilgi tabanı
            </Link>
          )}
          {!!msgs?.length && (
            <button type="button" className="btn small" disabled={busy} onClick={() => void clear()}>
              Sohbeti temizle
            </button>
          )}
          <button type="button" className="assistant-close" onClick={onClose} aria-label="Kapat" title="Kapat">
            <X aria-hidden />
          </button>
        </div>
      </div>

      <div className="chat">
        {msgs === null && !err && <p className="muted">Yükleniyor…</p>}
        {msgs?.length === 0 && (
          <div className="chat-empty">
            <p className="chat-disclaimer">
              Staj yönergesi, bölüm kuralları, evrak ve SSS'ye dayanarak cevap verir. Tarihleri resmi tatil tablosu ve komisyonun onayladığı
              akademik takvimle hesaplar. Cevaplar resmi karar değildir; kesin karar staj komisyonunundur.
            </p>
            <p>Örnek sorular:</p>
            <div className="examples">
              {EXAMPLES.map((e) => (
                <button key={e} type="button" className="btn small" onClick={() => void send(e)}>
                  {e}
                </button>
              ))}
            </div>
          </div>
        )}
        {msgs?.map((m) =>
          m.role === 'user' ? (
            <div key={m.id} className="bubble me">
              {m.content}
            </div>
          ) : (
            <AssistantMessage key={m.id} m={m} onFeedback={(v) => void feedback(m.id, v)} />
          ),
        )}
        {busy && (
          <div className="bubble bot typing" role="status" aria-live="polite">
            <div className="typing-row">
              <span className="typing-dots" aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
              <span>Cevap hazırlanıyor… {elapsed} sn</span>
            </div>
            {elapsed >= 15 && (
              <small className="typing-hint muted">Kaynaklar taranıyor, cevap bir dakika kadar sürebilir.</small>
            )}
          </div>
        )}
        <div ref={endRef} />
      </div>

      <div className="assistant-foot">
        {err && <p className="error">{err}</p>}
        <form
          className="ask"
          onSubmit={(e) => {
            e.preventDefault();
            void send(q);
          }}
        >
          <textarea
            value={q}
            maxLength={1000}
            rows={2}
            disabled={busy}
            placeholder="Sorunuzu yazın. Ör. 5 Temmuz'da başlarsam Cumartesi dahil ne zaman biter?"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void send(q);
              }
            }}
          />
          <button type="submit" className="btn primary" disabled={busy || !q.trim()}>
            Sor
          </button>
        </form>
        <p className="small-print muted">
          Cevapsız kalan ya da "işe yaramadı" işaretlenen sorular, bilgi tabanını geliştirmek için isimsiz olarak staj komisyonuna görünür.
        </p>
      </div>
    </section>
  );
}

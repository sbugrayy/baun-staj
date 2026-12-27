import {
  ArrowUp,
  BookOpen,
  Calculator,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  ChevronRight,
  Eraser,
  FileText,
  type LucideIcon,
  MailCheck,
  NotebookPen,
  ThumbsDown,
  ThumbsUp,
  TriangleAlert,
  X,
} from 'lucide-react';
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

const EXAMPLES: [LucideIcon, string][] = [
  [CalendarClock, 'Yaz stajı başvuruları ne zaman?'],
  [CalendarCheck, "6 Temmuz 2027'de başlarsam 20 iş günü ne zaman biter?"],
  [CalendarDays, 'İşyeri Cumartesi çalışıyor, Cumartesi sayılır mı?'],
  [FileText, 'Ücretli stajda hangi evraklar gerekir?'],
  [MailCheck, 'Sicil fişini kim doldurur?'],
  [NotebookPen, 'Staj defterine neler yazılmalı?'],
];

/** Uzun cevap ortasından değil, sorusundan başlayarak okunur. */
export function showLastQuestion(root: HTMLElement, behavior: ScrollBehavior = 'instant') {
  [...root.querySelectorAll('.bubble.me')].at(-1)?.scrollIntoView({ behavior, block: 'start' });
}

/** Süs: açılış sayfasındaki takvimin küçüğü. Beş hafta, ikinci haftada bir resmi tatil, sarı kutu 20. iş günü. */
const HOLIDAY = 9;
const LAST_DAY = 28;
function DayTiles() {
  return (
    <div className="day-tiles" aria-hidden="true">
      {Array.from({ length: 35 }, (_, i) => {
        const off = i % 7 > 4 || i > LAST_DAY;
        const kind = i === HOLIDAY ? 'holiday' : i === LAST_DAY ? 'last' : off ? 'off' : 'work';
        return (
          <span key={i} className={kind} style={{ animationDelay: `${i * 14}ms` }}>
            {kind === 'last' && '20'}
          </span>
        );
      })}
    </div>
  );
}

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

/** "Başlangıç: 5 Temmuz 2027" gibi satırlarda sonucu etiketinden ayırır; uzun cümleler olduğu gibi kalır. */
function HesapSatiri({ text }: { text: string }) {
  const at = text.indexOf(': ');
  if (at < 1 || at > 70) return <li>{text}</li>;
  return (
    <li>
      {text.slice(0, at + 1)} <strong>{text.slice(at + 2)}</strong>
    </li>
  );
}

function HesapCard({ h }: { h: Hesap }) {
  return (
    <div className="hesap">
      <h3>{h.baslik}</h3>
      <ul>
        {h.satirlar.map((s, i) => (
          <HesapSatiri key={i} text={s} />
        ))}
      </ul>
      {h.uyarilar.map((u, i) => (
        <p key={i} className="hesap-warn">
          <TriangleAlert aria-label="Uyarı" />
          <span>{u}</span>
        </p>
      ))}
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
          <summary>
            <Calculator aria-hidden />
            Sistemin hesabı ({hesaplar.length})
            <ChevronRight className="chevron" aria-hidden />
          </summary>
          {hesaplar.map((h, i) => (
            <HesapCard key={i} h={h} />
          ))}
        </details>
      )}
      {sources.length > 0 && !m.meta.unanswered && (
        <div className="sources">
          <span className="muted">Kaynaklar</span>
          {sources.map((s) => (
            <button key={s.n} type="button" className={`source ${open === s.n ? 'active' : ''}`} aria-expanded={open === s.n} onClick={() => cite(s.n)}>
              <b>{s.n}</b> <span>{s.heading}</span>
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
          <button type="button" className={m.feedback === 1 ? 'on' : ''} onClick={() => onFeedback(m.feedback === 1 ? 0 : 1)} aria-pressed={m.feedback === 1} title="İşe yaradı">
            <ThumbsUp aria-label="İşe yaradı" />
          </button>
          <button type="button" className={m.feedback === -1 ? 'on' : ''} onClick={() => onFeedback(m.feedback === -1 ? 0 : -1)} aria-pressed={m.feedback === -1} title="İşe yaramadı">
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
  const [confirming, setConfirming] = useState(false);
  const chatRef = useRef<HTMLDivElement>(null);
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
    if (chatRef.current) showLastQuestion(chatRef.current, window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth');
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
      setQ((draft) => draft || question);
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
    setConfirming(false);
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
        {user?.role === 'komisyon' && (
          <Link
            className="head-btn"
            to="/asistan/bilgi-tabani"
            // Telefonda panel bütün ekranı kaplar; açılan sayfa altında kalmasın
            onClick={() => window.matchMedia('(max-width: 640px)').matches && onClose()}
          >
            <BookOpen aria-hidden />
            Bilgi tabanı
          </Link>
        )}
        {!!msgs?.length && (
          <button type="button" className="head-btn" disabled={busy} onClick={() => setConfirming(true)} aria-label="Sohbeti temizle" title="Sohbeti temizle">
            <Eraser aria-hidden />
          </button>
        )}
        <button type="button" className="head-btn" onClick={onClose} aria-label="Kapat" title="Kapat">
          <X aria-hidden />
        </button>
      </div>
      {confirming && (
        <div className="assistant-confirm" role="alert">
          <span>Bu sohbet silinsin mi?</span>
          <button type="button" className="btn small danger" onClick={() => void clear()}>
            Sil
          </button>
          <button type="button" className="btn small" autoFocus onClick={() => setConfirming(false)}>
            Vazgeç
          </button>
        </div>
      )}

      <div className="chat" ref={chatRef}>
        {msgs === null && !err && <p className="muted">Yükleniyor…</p>}
        {msgs?.length === 0 && (
          <div className="chat-empty">
            <div className="chat-hero">
              <p>Stajınızla ilgili ne bilmek istersiniz?</p>
              <DayTiles />
            </div>
            <ul className="examples" aria-label="Örnek sorular">
              {EXAMPLES.map(([Icon, text]) => (
                <li key={text}>
                  <button type="button" onClick={() => void send(text)}>
                    <Icon aria-hidden />
                    <span>{text}</span>
                    <ChevronRight className="chevron" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
            <p className="chat-disclaimer muted">
              Staj yönergesi, bölüm kuralları, evrak ve SSS'ye dayanarak cevap verir. Tarihleri resmi tatil tablosu ve komisyonun onayladığı
              akademik takvimle hesaplar. Cevaplar resmi karar değildir; kesin karar staj komisyonunundur.
            </p>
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
              <span className="typing-days" aria-hidden="true">
                <span />
                <span />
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
      </div>

      <div className="assistant-foot">
        {err && (
          <p className="error" role="alert">
            {err}
          </p>
        )}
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
            rows={1}
            aria-label="Sorunuz"
            placeholder="Sorunuzu yazın"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void send(q);
              }
            }}
          />
          <button type="submit" disabled={busy || !q.trim()} aria-label="Sor" title="Sor">
            <ArrowUp aria-hidden />
          </button>
        </form>
        <p className="small-print muted">
          Cevapsız kalan ya da "işe yaramadı" işaretlenen sorular, bilgi tabanını geliştirmek için isimsiz olarak staj komisyonuna görünür.
        </p>
      </div>
    </section>
  );
}

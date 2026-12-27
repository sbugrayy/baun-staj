import { ChevronDown } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AssistantChat, showLastQuestion } from '../pages/Assistant';

const STORAGE_KEY = 'asistan-acik';

/** Telefonda klavye kendiliğinden açılıp örnek soruları örtmesin. */
const canHover = window.matchMedia('(hover: hover)').matches;

function readOpen(): boolean {
  try {
    return sessionStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

/** closed: site rehberi açıkken panel kapanır, arkadaki sayfayı örtmesin. */
export function AssistantWidget({ closed }: { closed: boolean }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(() => location.pathname === '/asistan' || readOpen());
  const [busy, setBusy] = useState(false);
  const [hasUnread, setHasUnread] = useState(false);
  const openRef = useRef(open);
  const panelRef = useRef<HTMLDivElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (closed) setOpen(false);
  }, [closed]);

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  useEffect(() => {
    try {
      if (open) sessionStorage.setItem(STORAGE_KEY, '1');
      else sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // oturum depolaması erişilemiyorsa yoksay
    }
  }, [open]);

  useEffect(() => {
    if (location.pathname === '/asistan') {
      setOpen(true);
      navigate('/basvurular', { replace: true });
    }
  }, [location.pathname, navigate]);

  // Kapanınca odak, paneli açan düğmeye döner (telefonda düğme ancak panel kapanınca görünür)
  const handleClose = useCallback(() => {
    setOpen(false);
    requestAnimationFrame(() => launcherRef.current?.focus());
  }, []);

  useEffect(() => {
    if (!open) return;
    setHasUnread(false);
    const panel = panelRef.current;
    if (panel) {
      showLastQuestion(panel);
      if (canHover) panel.querySelector<HTMLTextAreaElement>('textarea')?.focus();
      else panel.focus();
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, handleClose]);

  const handleAnswer = useCallback(() => {
    if (!openRef.current) setHasUnread(true);
  }, []);

  return (
    <>
      <button
        ref={launcherRef}
        type="button"
        className={`assistant-launcher${open ? ' is-open' : ''}`}
        aria-label={open ? 'Staj asistanını kapat' : 'Staj asistanını aç'}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {open ? (
          <ChevronDown aria-hidden />
        ) : (
          <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinejoin="round" aria-hidden="true">
            <path d="M8 4.5h16a4 4 0 0 1 4 4v11a4 4 0 0 1-4 4h-8.5L9 28.5v-5H8a4 4 0 0 1-4-4v-11a4 4 0 0 1 4-4Z" />
            <g fill="currentColor" stroke="none">
              <rect x="8.6" y="9" width="3.8" height="3.8" rx="1" />
              <rect x="14.1" y="9" width="3.8" height="3.8" rx="1" />
              <rect x="19.6" y="9" width="3.8" height="3.8" rx="1" />
              <rect x="8.6" y="15" width="3.8" height="3.8" rx="1" />
              <rect className="launcher-day" x="14.1" y="15" width="3.8" height="3.8" rx="1" />
            </g>
          </svg>
        )}
        {!open && busy && <span className="assistant-spinner" aria-hidden="true" />}
        {!open && hasUnread && <span className="assistant-badge" aria-hidden="true" />}
      </button>

      <div ref={panelRef} className="assistant-panel" role="dialog" aria-label="Staj asistanı" tabIndex={-1} hidden={!open}>
        <AssistantChat onClose={handleClose} onBusyChange={setBusy} onAnswer={handleAnswer} />
      </div>
    </>
  );
}

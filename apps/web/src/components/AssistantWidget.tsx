import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AssistantChat } from '../pages/Assistant';

const STORAGE_KEY = 'asistan-acik';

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

  useEffect(() => {
    if (!open) return;
    setHasUnread(false);
    const panel = panelRef.current;
    if (panel) {
      const chat = panel.querySelector<HTMLElement>('.chat');
      if (chat) chat.scrollTop = chat.scrollHeight;
      panel.querySelector<HTMLTextAreaElement>('textarea')?.focus();
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const handleClose = useCallback(() => setOpen(false), []);
  const handleAnswer = useCallback(() => {
    if (!openRef.current) setHasUnread(true);
  }, []);

  return (
    <>
      <button
        type="button"
        className={`assistant-launcher${open ? ' is-open' : ''}`}
        aria-label={open ? 'Staj asistanını kapat' : 'Staj asistanını aç'}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <svg
          width="26"
          height="26"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
        </svg>
        {!open && busy && <span className="assistant-spinner" aria-hidden="true" />}
        {!open && hasUnread && <span className="assistant-badge" aria-hidden="true" />}
      </button>

      <div ref={panelRef} className="assistant-panel" role="dialog" aria-label="Staj asistanı" hidden={!open}>
        <AssistantChat onClose={handleClose} onBusyChange={setBusy} onAnswer={handleAnswer} />
      </div>
    </>
  );
}

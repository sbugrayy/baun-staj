import { X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api';
import type { User } from '../session';
import { type TourStep, tourSteps } from './steps';
import './tour.css';

const seenKey = (u: User) => `rehber-goruldu:${u.id}`;

function seen(u: User): boolean {
  try {
    return localStorage.getItem(seenKey(u)) === '1';
  } catch {
    return true; // depolama kapalıysa her girişte sorma
  }
}
function markSeen(u: User) {
  try {
    localStorage.setItem(seenKey(u), '1');
  } catch {
    // önemli değil: davet bir daha çıkar
  }
}

/** İlk girişte sayfanın üstünde duran davet. Sayfayı örtmez; bir kez cevaplanınca bir daha çıkmaz. */
export function TourInvite({ user, running, onStart }: { user: User; running: boolean; onStart: () => void }) {
  const [hidden, setHidden] = useState(() => seen(user));
  useEffect(() => {
    if (!running) return;
    markSeen(user);
    setHidden(true);
  }, [running, user]);
  if (hidden) return null;
  return (
    <aside className="tour-invite" aria-label="Site rehberi daveti">
      <p>
        <strong>Siteyi birlikte gezelim mi?</strong> Neyin nerede olduğunu adım adım gösterelim. Bir dakika sürer.
      </p>
      <div>
        <button className="btn primary small" onClick={onStart}>
          Rehberi başlat
        </button>
        <button
          className="btn small"
          onClick={() => {
            markSeen(user);
            setHidden(true);
          }}
        >
          Şimdi değil
        </button>
      </div>
    </aside>
  );
}

const visible = (selector: string): HTMLElement | null => {
  for (const s of selector.split(',')) {
    const el = document.querySelector<HTMLElement>(s.trim());
    if (el && el.offsetParent !== null) return el;
    if (el && getComputedStyle(el).position === 'fixed' && el.getClientRects().length) return el;
  }
  return null;
};

interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

const GAP = 14;
const MARGIN = 12;

/** Kartın yeri: hedefin yanında sığdığı ilk taraf; hiçbirine sığmazsa hedefin uzağındaki kenar. */
function placeCard(box: Box | null, card: { width: number; height: number }): { top: number; left: number } {
  const W = document.documentElement.clientWidth;
  const H = window.innerHeight;
  const clampX = (x: number) => Math.max(MARGIN, Math.min(x, W - card.width - MARGIN));
  const clampY = (y: number) => Math.max(MARGIN, Math.min(y, H - card.height - MARGIN));
  if (!box) return { top: clampY((H - card.height) / 2), left: clampX((W - card.width) / 2) };
  const right = box.left + box.width;
  const bottom = box.top + box.height;
  if (bottom + GAP + card.height + MARGIN <= H) return { top: bottom + GAP, left: clampX(box.left) };
  if (box.top - GAP - card.height >= MARGIN) return { top: box.top - GAP - card.height, left: clampX(box.left) };
  if (right + GAP + card.width + MARGIN <= W) return { top: clampY(box.top), left: right + GAP };
  if (box.left - GAP - card.width >= MARGIN) return { top: clampY(box.top), left: box.left - GAP - card.width };
  return { top: H - card.height - MARGIN, left: clampX(W - card.width - MARGIN) };
}

/** Adım adım site rehberi: rolün sayfalarını açar, anlatılan yeri aydınlatır. Kapanınca başlanan sayfaya döner. */
export function Tour({ user, onClose }: { user: User; onClose: () => void }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [startedAt] = useState(pathname);
  const [steps, setSteps] = useState<TourStep[] | null>(null);
  const [index, setIndex] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  /** Hedef bulundu ya da beklemekten vazgeçildi: kart gösterilebilir. */
  const [ready, setReady] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const card = useRef<HTMLDivElement>(null);
  const step = steps?.[index];

  useEffect(() => {
    let left = false;
    api
      .get<{ id: string }[]>('/api/applications')
      .then((rows) => rows[0]?.id ?? null)
      .catch(() => null)
      .then((id) => !left && setSteps(tourSteps(user, id && `/basvurular/${id}`)));
    return () => {
      left = true;
    };
  }, [user]);

  const close = useCallback(() => {
    if (pathname !== startedAt) navigate(startedAt);
    onClose();
  }, [navigate, onClose, pathname, startedAt]);

  useEffect(() => {
    if (step?.path && step.path !== pathname) navigate(step.path);
  }, [step, pathname, navigate]);

  // Hedefi bul, görünür yere kaydır, sonra kaydıkça ve boyutu değiştikçe izle
  useEffect(() => {
    if (!step || (step.path && step.path !== pathname)) return;
    setReady(false);
    let raf = 0;
    let target: HTMLElement | null = null;
    let last = '';
    let scrolledAt = 0;
    const since = performance.now();
    const follow = (now: number) => {
      raf = requestAnimationFrame(follow);
      if (!target?.isConnected) {
        target = visible(step.target);
        if (!target) {
          // Sayfa yükleniyor olabilir; gelmezse kart ortada, vurgusuz görünür
          if (now - since > 4000 && last !== 'yok') {
            last = 'yok';
            setBox(null);
            setReady(true);
          }
          return;
        }
      }
      // Üstteki içerik sonradan yüklenirse hedef kayar: sayfanın boyu değiştikçe yeniden yerine getir
      const pageHeight = document.documentElement.scrollHeight;
      if (pageHeight !== scrolledAt) {
        scrolledAt = pageHeight;
        const r = target.getBoundingClientRect();
        // Uzun bölümün başı görünsün, kısa olan ortaya gelsin
        if (getComputedStyle(target).position !== 'fixed' && !target.closest('.side, .tabbar')) {
          const tall = r.height > window.innerHeight * 0.45;
          window.scrollTo({ top: window.scrollY + r.top - (tall ? 96 : (window.innerHeight - r.height) / 2.6) });
        }
      }
      const r = target.getBoundingClientRect();
      const key = [r.top, r.left, r.width, r.height, window.innerHeight].map(Math.round).join();
      if (key === last) return;
      last = key;
      const pad = 6;
      const top = Math.max(4, r.top - pad);
      const leftEdge = Math.max(4, r.left - pad);
      // Ekrandan uzun hedefin yalnız üst kısmı aydınlanır, karta yer kalır
      const height = Math.min(r.bottom + pad - top, window.innerHeight * 0.5);
      setBox({ top, left: leftEdge, width: Math.min(r.right + pad, document.documentElement.clientWidth - 4) - leftEdge, height });
      setReady(true);
    };
    raf = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(raf);
  }, [step, pathname]);

  useLayoutEffect(() => {
    if (ready && card.current) setPos(placeCard(box, { width: card.current.offsetWidth, height: card.current.offsetHeight }));
  }, [box, ready, index]);

  const last = !!steps && index === steps.length - 1;
  const next = useCallback(() => (last ? close() : setIndex((i) => i + 1)), [last, close]);
  const back = useCallback(() => setIndex((i) => Math.max(0, i - 1)), []);

  useEffect(() => {
    if (ready) card.current?.focus({ preventScroll: true });
  }, [ready, index]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowRight') next();
      else if (e.key === 'ArrowLeft') back();
      else if (e.key === 'Tab') {
        // Odak kartın içinde döner; arkadaki sayfa örtülü
        const f = [...(card.current?.querySelectorAll<HTMLElement>('button') ?? [])];
        const at = f.indexOf(document.activeElement as HTMLElement);
        f[(at + (e.shiftKey ? -1 : 1) + f.length) % f.length]?.focus();
        e.preventDefault();
      } else return;
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [close, next, back]);

  return (
    <div className="tour">
      {ready && box && <div className="tour-light" style={box} />}
      {(!ready || !box) && <div className="tour-dim" />}
      {step && (
        <div
          ref={card}
          className="tour-card"
          role="dialog"
          aria-modal="true"
          aria-labelledby="tour-title"
          aria-describedby="tour-text"
          tabIndex={-1}
          data-found={ready ? !!box : undefined}
          style={{ ...pos, visibility: ready ? 'visible' : 'hidden' }}
        >
          <button type="button" className="tour-close" onClick={close} aria-label="Rehberi kapat">
            <X aria-hidden />
          </button>
          {step.menu && <p className="tour-where">Menüde: {step.menu}</p>}
          <h2 id="tour-title">{step.title}</h2>
          <p id="tour-text">{step.text}</p>
          <div className="tour-foot">
            <span>
              {index + 1} / {steps!.length}
            </span>
            {index > 0 && (
              <button type="button" className="btn small" onClick={back}>
                Geri
              </button>
            )}
            <button type="button" className="btn primary small" onClick={next}>
              {last ? 'Bitir' : 'İleri'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

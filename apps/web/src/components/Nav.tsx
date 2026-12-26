import { ROLE_LABELS } from '@baun-staj/shared';
import {
  Archive,
  Bell,
  BookOpenText,
  CalendarDays,
  CircleUserRound,
  Compass,
  FilePlus2,
  Files,
  FolderDown,
  LogOut,
  type LucideIcon,
  Menu,
  ScanText,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { type User, useSession } from '../session';
import { Logo } from './Logo';
import { ThemeButton } from './ThemeButton';

interface Item {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Alt adresi başka bir menü öğesi olan sayfa yalnız tam eşleşmede seçili görünür. */
  end?: boolean;
  /** Telefonda alt çubukta da durur (en fazla dört). */
  tab?: boolean;
}

function items(user: User): Item[] {
  const student = user.role === 'ogrenci';
  const commission = user.role === 'komisyon';
  const list: (Item | false)[] = [
    user.isAdmin && { to: '/yonetim', label: 'Yönetim', icon: ShieldCheck },
    { to: '/basvurular', label: student ? 'Başvurularım' : 'Başvurular', icon: Files, end: student, tab: true },
    student && { to: '/basvurular/yeni', label: 'Yeni başvuru', icon: FilePlus2, tab: true },
    (commission || user.role === 'danisman') && { to: '/defterler', label: 'Defterler', icon: BookOpenText, tab: true },
    !student && { to: '/arsiv', label: 'Arşiv', icon: Archive, tab: user.role !== 'komisyon' },
    commission && { to: '/takvim', label: 'Takvim', icon: CalendarDays },
    (commission || user.role === 'staj_burosu') && { to: '/gonderimler', label: 'Staj bürosu', icon: Send, tab: true },
    commission && { to: '/ornek-belgeler', label: 'Örnek belgeler', icon: ScanText },
    { to: '/evrak', label: 'Evrak', icon: FolderDown, tab: student || user.role === 'danisman' },
    { to: '/bildirimler', label: 'Bildirimler', icon: Bell, tab: true },
  ];
  return list.filter((x): x is Item => !!x);
}

/** Geniş ekranda solda sabit menü; telefonda üst çubuk, açılır menü ve başparmağın yetiştiği alt çubuk. */
export function Nav({ unread, onTour }: { unread: number; onTour: () => void }) {
  const { user, logout } = useSession();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const all = items(user!);

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const link = (i: Item) => (
    <NavLink key={i.to} to={i.to} end={i.end}>
      <i.icon aria-hidden />
      <span>{i.label}</span>
      {i.to === '/bildirimler' && unread > 0 && <span className="badge">{unread}</span>}
    </NavLink>
  );

  return (
    <>
      <header className={`side${open ? ' is-open' : ''}`}>
        <div className="side-bar">
          <Link to="/" className="brand">
            <Logo />
            <span>
              <strong>Staj Sistemi</strong>
              <small>Bilgisayar Mühendisliği</small>
            </span>
          </Link>
          <button type="button" className="menu-btn" aria-expanded={open} aria-controls="ana-menu" onClick={() => setOpen(!open)}>
            {open ? <X aria-hidden /> : <Menu aria-hidden />}
            {open ? 'Kapat' : 'Menü'}
          </button>
        </div>
        <div className="side-body" id="ana-menu">
          <nav aria-label="Ana menü">{all.map(link)}</nav>
          <div className="who">
            <Link to="/hesap" title="Hesabım ve parola">
              <CircleUserRound aria-hidden />
              <span>
                {user!.fullName}
                <small>{user!.isAdmin ? 'Yönetici' : ROLE_LABELS[user!.role]}</small>
              </span>
            </Link>
            <button
              className="ghost"
              onClick={() => {
                setOpen(false);
                onTour();
              }}
            >
              <Compass aria-hidden />
              Rehber
            </button>
            <ThemeButton className="ghost" />
            <button className="ghost" onClick={() => logout().then(() => navigate('/'))}>
              <LogOut aria-hidden />
              Çıkış
            </button>
          </div>
        </div>
      </header>
      <nav className="tabbar" aria-label="Hızlı menü">
        {all.filter((i) => i.tab).map(link)}
      </nav>
    </>
  );
}

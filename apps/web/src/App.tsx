import { ROLE_LABELS } from '@baun-staj/shared';
import { useEffect, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { api } from './api';
import { Admin } from './pages/Admin';
import { ApplicationDetail } from './pages/ApplicationDetail';
import { Archive } from './pages/Archive';
import { ApplicationEdit } from './pages/ApplicationEdit';
import { ApplicationList } from './pages/ApplicationList';
import { AssistantWidget } from './components/AssistantWidget';
import { AssistantAdmin } from './pages/AssistantAdmin';
import { Calendar } from './pages/Calendar';
import { DispatchDetailPage, Dispatches } from './pages/Dispatches';
import { Documents } from './pages/Documents';
import { Login } from './pages/Login';
import { Logbooks } from './pages/Logbooks';
import { Notifications } from './pages/Notifications';
import { Account, SetPassword } from './pages/Password';
import { SampleTemplates } from './pages/SampleTemplates';
import { useSession } from './session';
import { useReloadOnNewVersion } from './version';

export function App() {
  const { user, loading, logout } = useSession();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [unread, setUnread] = useState(0);
  useReloadOnNewVersion();

  useEffect(() => {
    if (!user) return;
    api
      .get<{ readAt: string | null }[]>('/api/notifications')
      .then((n) => setUnread(n.filter((x) => !x.readAt).length))
      .catch(() => {});
  }, [user]);

  if (loading) return <div className="center muted">Yükleniyor…</div>;
  // Bağlantı başka biri için olabilir: açık oturum varken de parola belirleme ekranı gelir
  if (pathname === '/parola') return <SetPassword />;
  if (!user) return <Login />;

  return (
    <div className="shell">
      <header className="topbar">
        <Link to="/" className="brand">
          <span className="brand-mark">BAÜ</span>
          <span>
            <strong>Staj Sistemi</strong>
            <small>Bilgisayar Mühendisliği</small>
          </span>
        </Link>
        <nav>
          {user.isAdmin && <NavLink to="/yonetim">Yönetim</NavLink>}
          <NavLink to="/basvurular">{user.role === 'ogrenci' ? 'Başvurularım' : 'Başvurular'}</NavLink>
          {user.role === 'ogrenci' && <NavLink to="/basvurular/yeni">Yeni başvuru</NavLink>}
          {(user.role === 'komisyon' || user.role === 'danisman') && <NavLink to="/defterler">Defterler</NavLink>}
          {user.role !== 'ogrenci' && <NavLink to="/arsiv">Arşiv</NavLink>}
          {user.role === 'komisyon' && <NavLink to="/takvim">Takvim</NavLink>}
          {(user.role === 'komisyon' || user.role === 'staj_burosu') && <NavLink to="/gonderimler">Staj bürosu</NavLink>}
          {user.role === 'komisyon' && <NavLink to="/ornek-belgeler">Örnek belgeler</NavLink>}
          <NavLink to="/evrak">Evrak</NavLink>
          <NavLink to="/bildirimler">
            Bildirimler{unread > 0 && <span className="badge">{unread}</span>}
          </NavLink>
        </nav>
        <div className="who">
          <span>
            <Link to="/hesap" title="Hesabım ve parola">
              {user.fullName}
            </Link>
            <small>{user.isAdmin ? 'Yönetici' : ROLE_LABELS[user.role]}</small>
          </span>
          <button className="ghost" onClick={() => logout().then(() => navigate('/'))}>
            Çıkış
          </button>
        </div>
      </header>
      <main>
        <Routes>
          <Route path="/" element={<Navigate to={user.isAdmin ? '/yonetim' : '/basvurular'} replace />} />
          {user.isAdmin && <Route path="/yonetim" element={<Admin />} />}
          <Route path="/hesap" element={<Account />} />
          <Route path="/basvurular" element={<ApplicationList />} />
          <Route path="/basvurular/yeni" element={user.role === 'ogrenci' ? <ApplicationEdit /> : <Navigate to="/basvurular" replace />} />
          <Route path="/basvurular/:id" element={<ApplicationDetail />} />
          {user.role === 'ogrenci' && <Route path="/basvurular/:id/duzenle" element={<ApplicationEdit />} />}
          {user.role === 'komisyon' && <Route path="/takvim" element={<Calendar />} />}
          {(user.role === 'komisyon' || user.role === 'danisman') && <Route path="/defterler" element={<Logbooks />} />}
          {user.role !== 'ogrenci' && <Route path="/arsiv" element={<Archive />} />}
          {(user.role === 'komisyon' || user.role === 'staj_burosu') && (
            <>
              <Route path="/gonderimler" element={<Dispatches />} />
              <Route path="/gonderimler/:id" element={<DispatchDetailPage />} />
            </>
          )}
          <Route path="/evrak" element={<Documents />} />
          {user.role === 'komisyon' && <Route path="/ornek-belgeler" element={<SampleTemplates />} />}
          <Route path="/asistan" element={<Navigate to="/basvurular" replace />} />
          {user.role === 'komisyon' && <Route path="/asistan/bilgi-tabani" element={<AssistantAdmin />} />}
          <Route path="/bildirimler" element={<Notifications onRead={() => setUnread(0)} />} />
          <Route path="*" element={<p>Sayfa bulunamadı.</p>} />
        </Routes>
      </main>
      <AssistantWidget />
    </div>
  );
}

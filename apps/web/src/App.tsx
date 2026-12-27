import { useCallback, useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigationType } from 'react-router-dom';
import { api } from './api';
import { Admin } from './pages/Admin';
import { ApplicationDetail } from './pages/ApplicationDetail';
import { Archive } from './pages/Archive';
import { ApplicationEdit } from './pages/ApplicationEdit';
import { ApplicationList } from './pages/ApplicationList';
import { AssistantWidget } from './components/AssistantWidget';
import { Nav } from './components/Nav';
import { AssistantAdmin } from './pages/AssistantAdmin';
import { Calendar } from './pages/Calendar';
import { DispatchDetailPage, Dispatches } from './pages/Dispatches';
import { Documents } from './pages/Documents';
import { Login } from './pages/Login';
import { Logbooks } from './pages/Logbooks';
import { Notifications } from './pages/Notifications';
import { Account, SetPassword } from './pages/Password';
import { CompleteRegistration } from './pages/Registration';
import { SampleTemplates } from './pages/SampleTemplates';
import { useSession } from './session';
import { Tour, TourInvite } from './tour/Tour';
import { useReloadOnNewVersion } from './version';

export function App() {
  const { user, loading } = useSession();
  const { pathname } = useLocation();
  const [unread, setUnread] = useState(0);
  const [touring, setTouring] = useState(false);
  const startTour = useCallback(() => setTouring(true), []);
  const endTour = useCallback(() => setTouring(false), []);
  useReloadOnNewVersion();

  useEffect(() => {
    if (!user) return;
    api
      .get<{ readAt: string | null }[]>('/api/notifications')
      .then((n) => setUnread(n.filter((x) => !x.readAt).length))
      .catch(() => {});
  }, [user]);

  // Sayfa değişince baştan başla (geri dönüşte tarayıcının kendi konumu korunur)
  const navigationType = useNavigationType();
  useEffect(() => {
    if (navigationType !== 'POP') window.scrollTo(0, 0);
  }, [pathname, navigationType]);

  if (loading) return <div className="center muted">Yükleniyor…</div>;
  // Bağlantı başka biri için olabilir: açık oturum varken de parola belirleme ekranı gelir
  if (pathname === '/parola') return <SetPassword />;
  if (pathname === '/kayit') return <CompleteRegistration />;
  if (!user) return <Login />;

  return (
    <div className="shell">
      <Nav unread={unread} onTour={startTour} />
      <main>
        <TourInvite key={user.id} user={user} running={touring} onStart={startTour} />
        <Routes>
          <Route path="/" element={<Navigate to={user.isAdmin ? '/yonetim' : '/basvurular'} replace />} />
          {user.isAdmin && <Route path="/yonetim" element={<Admin />} />}
          <Route path="/hesap" element={<Account onTour={startTour} />} />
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
      <AssistantWidget closed={touring} />
      {touring && <Tour user={user} onClose={endTour} />}
    </div>
  );
}

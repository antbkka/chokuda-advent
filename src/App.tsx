import { lazy, Suspense, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { init, miniApp, themeParams, viewport } from '@telegram-apps/sdk-react';
import type { CityId } from './lib/api';
import { isTelegramWebApp } from './lib/telegram';
import { api, type UserSession } from './lib/api';
import { ThemeRuntime, SnowLayer } from './components/AppShell';
import { ToastProvider } from './components/ui';
import { useT } from './lib/i18n';
import { useUiStore } from './lib/store';
import { NotificationCenter } from './components/NotificationCenter';

const CalendarPage = lazy(() => import('./pages/CalendarPage'));
const HolidayPage = lazy(() => import('./pages/HolidayPage'));
const AdminPage = lazy(() => import('./pages/AdminPage'));
const PartnerPage = lazy(() => import('./pages/PartnerPage'));
const PreviewPage = import.meta.env.DEV ? lazy(() => import('./pages/PreviewPage')) : null;

const validCity = (city: string | undefined): city is CityId => city === 'rostov' || city === 'krasnodar';

export default function App() {
  useEffect(() => {
    if (!isTelegramWebApp()) return;
    try { init(); miniApp.mount(); themeParams.mount(); viewport.mount(); miniApp.ready(); viewport.expand(); }
    catch (error) { console.warn('Telegram Mini App SDK initialization failed.', error); }
  }, []);
  return <ToastProvider><BrowserRouter><ThemeRuntime /><SnowLayer /><AnimatedRoutes /></BrowserRouter></ToastProvider>;
}

function AnimatedRoutes() {
  const location = useLocation();
  const setCurrentCity = useUiStore((state) => state.setCurrentCity);
  const cityMatch = location.pathname.match(/^\/(rostov|krasnodar)(?:\/|$)/);
  const cityId = cityMatch?.[1] as CityId | undefined;
  useEffect(() => {
    if (cityId) setCurrentCity(cityId);
  }, [cityId, setCurrentCity]);
  return <>{cityId && <NotificationCenter cityId={cityId} />}<div className="route-transition" key={location.pathname}><Suspense fallback={<LoadingPage />}><Routes location={location}>
    <Route path="/" element={<Navigate to="/rostov" replace />} />
    <Route path="/:city" element={<CityCalendar />} />
    <Route path="/:city/holiday" element={<CityMail />} />
    <Route path="/:city/camera" element={<CityCamera />} />
    <Route path="/:city/admin" element={<CityAdmin />} />
    <Route path="/:city/partner" element={<CityPartner />} />
    {import.meta.env.DEV && PreviewPage && <Route path="/preview/*" element={<PreviewPage />} />}
    <Route path="*" element={<Navigate to="/rostov" replace />} />
  </Routes></Suspense></div></>;
}

function CityCalendar() {
  const { city } = useParams();
  const session = useCitySession(city);
  if (!validCity(city)) return <Navigate to="/rostov" replace />;
  if (session === undefined) return <LoadingPage />;
  if (session?.partner?.role === 'organizer') return <Navigate to={`/${city}/admin`} replace />;
  if (session?.partner?.role === 'partner') return <Navigate to={`/${city}/partner`} replace />;
  return <CalendarPage cityId={city} />;
}
function CityMail() {
  const { city } = useParams();
  const session = useCitySession(city);
  if (!validCity(city)) return <Navigate to="/rostov" replace />;
  if (session === undefined) return <LoadingPage />;
  if (session?.partner?.role === 'organizer') return <Navigate to={`/${city}/admin`} replace />;
  if (session?.partner?.role === 'partner') return <Navigate to={`/${city}/partner`} replace />;
  return <HolidayPage cityId={city} section="mail" />;
}
function CityCamera() {
  const { city } = useParams();
  const session = useCitySession(city);
  if (!validCity(city)) return <Navigate to="/rostov" replace />;
  if (session === undefined) return <LoadingPage />;
  if (session?.partner?.role === 'organizer') return <Navigate to={`/${city}/admin`} replace />;
  if (session?.partner?.role === 'partner') return <Navigate to={`/${city}/partner`} replace />;
  return <HolidayPage cityId={city} section="camera" />;
}
function CityAdmin() {
  const { city } = useParams();
  const session = useCitySession(city);
  if (!validCity(city)) return <Navigate to="/rostov" replace />;
  if (session === undefined) return <LoadingPage />;
  return session?.partner?.role === 'organizer'
    ? <AdminPage cityId={city} />
    : <Navigate to={`/${city}`} replace />;
}
function CityPartner() {
  const { city } = useParams();
  const session = useCitySession(city);
  if (!validCity(city)) return <Navigate to="/rostov" replace />;
  if (session === undefined) return <LoadingPage />;
  // /:city/partner is also the participant/organizer profile route. PartnerPage
  // renders a role-appropriate profile for users and organizers, and the
  // partner workspace only for accounts with the partner role.
  return <PartnerPage cityId={city} />;
}

function useCitySession(city: string | undefined) {
  const [session, setSession] = useState<UserSession | null | undefined>(undefined);
  const setUser = useUiStore((state) => state.setUser);
  useEffect(() => {
    if (!validCity(city) || !isTelegramWebApp()) { setSession(null); setUser(null); return; }
    void api<UserSession>('/api/auth/session', city).then((result) => {
      setSession(result);
      if (result.partner) setUser({ id: result.partner.id, name: result.partner.name, role: result.partner.role, isSuperadmin: result.partner.isSuperadmin, photoUrl: result.partner.photoUrl });
      else if (result.user) setUser({ id: result.user.id, name: result.user.name, role: 'user', photoUrl: result.user.photoUrl });
      else setUser(null);
    }).catch(() => { setSession(null); setUser(null); });
  }, [city, setUser]);
  return session;
}

function LoadingPage() {
  const t = useT();
  return <main className="page-frame"><div className="page-content"><div className="loading-stack"><span className="skeleton-shimmer loading-skeleton loading-skeleton--title" /><span className="skeleton-shimmer loading-skeleton" />{Array.from({ length: 8 }, (_, i) => <span className="skeleton-shimmer loading-skeleton loading-skeleton--card" key={i} />)}<span className="sr-only">{t('loading')}</span></div></div></main>;
}

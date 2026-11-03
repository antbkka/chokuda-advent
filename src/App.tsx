import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { init, miniApp, themeParams, viewport } from '@telegram-apps/sdk-react';
import type { CityId } from './lib/api';
import { isTelegramWebApp } from './lib/telegram';
import { ThemeRuntime, SnowLayer } from './components/AppShell';
import { ToastProvider } from './components/ui';
import { useT } from './lib/i18n';

const CalendarPage = lazy(() => import('./pages/CalendarPage'));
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
  return <div className="route-transition" key={location.pathname}><Suspense fallback={<LoadingPage />}><Routes location={location}>
    <Route path="/" element={<Navigate to="/rostov" replace />} />
    <Route path="/:city" element={<CityCalendar />} />
    <Route path="/:city/admin" element={<CityAdmin />} />
    <Route path="/:city/partner" element={<CityPartner />} />
    {import.meta.env.DEV && PreviewPage && <Route path="/preview/*" element={<PreviewPage />} />}
    <Route path="*" element={<Navigate to="/rostov" replace />} />
  </Routes></Suspense></div>;
}

function CityCalendar() {
  const { city } = useParams();
  return validCity(city) ? <CalendarPage cityId={city} /> : <Navigate to="/rostov" replace />;
}
function CityAdmin() {
  const { city } = useParams();
  return validCity(city) ? <AdminPage cityId={city} /> : <Navigate to="/rostov" replace />;
}
function CityPartner() {
  const { city } = useParams();
  return validCity(city) ? <PartnerPage cityId={city} /> : <Navigate to="/rostov" replace />;
}

function LoadingPage() {
  const t = useT();
  return <main className="page-frame"><div className="page-content"><div className="loading-stack"><span className="skeleton-shimmer loading-skeleton loading-skeleton--title" /><span className="skeleton-shimmer loading-skeleton" />{Array.from({ length: 8 }, (_, i) => <span className="skeleton-shimmer loading-skeleton loading-skeleton--card" key={i} />)}<span className="sr-only">{t('loading')}</span></div></div></main>;
}

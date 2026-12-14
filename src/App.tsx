import { Component, lazy, Suspense, useEffect, useState, type ErrorInfo, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { themeParams, viewport } from '@telegram-apps/sdk-react';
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

const validCity = (city: string | undefined): city is CityId => city === 'rostov' || city === 'krasnodar';

export default function App() {
  useEffect(() => {
    // Only hide the static boot fallback after React has committed the app.
    // Marking it before createRoot().render() masks startup failures on iOS.
    document.getElementById('root')?.setAttribute('data-app-mounted', 'true');
    document.getElementById('root')?.setAttribute('data-appMounted', 'true');

    if (!isTelegramWebApp()) return;

    // Mount optional SDK components independently: an unsupported viewport or
    // theme event must not prevent Telegram from receiving the ready signal.
    for (const [name, mount] of [
      ['themeParams', () => themeParams.mount()],
      ['viewport', () => viewport.mount()],
    ] as const) {
      try { mount(); }
      catch (error) { console.warn(`Telegram SDK ${name} mount failed.`, error); }
    }

    try { viewport.expand(); }
    catch (error) { console.warn('Telegram viewport expansion failed.', error); }
  }, []);
  return <AppErrorBoundary><ToastProvider><BrowserRouter><ThemeRuntime /><SnowLayer /><AnimatedRoutes /></BrowserRouter></ToastProvider></AppErrorBoundary>;
}

class AppErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false, diagnostic: '' };

  static getDerivedStateFromError(error: Error) {
    return { failed: true, diagnostic: `${error.name}: ${error.message}`.slice(0, 240) };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('CHOKUDA Mini App render failed.', error, info.componentStack);
  }

  render() {
    if (this.state.failed) {
      return <main className="page-frame"><section className="page-content" style={{ display: 'grid', minHeight: '70vh', alignContent: 'center', justifyItems: 'center', gap: 14, textAlign: 'center' }}>
        <h1>Не удалось загрузить приложение</h1>
        <p>Попробуйте обновить CHOKUDA. Ваши подарки и данные не потеряются.</p><code style={{ maxWidth: 'min(100%, 360px)', overflowWrap: 'anywhere', fontSize: 12 }}>CHK-REACT-001: {this.state.diagnostic || 'Ошибка отрисовки интерфейса'}</code>
        <button type="button" onClick={() => window.location.reload()} style={{ border: 0, borderRadius: 999, background: 'var(--accent)', color: '#171717', padding: '13px 22px', fontWeight: 700 }}>Обновить приложение</button>
      </section></main>;
    }
    return this.props.children;
  }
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
    <Route path="*" element={<Navigate to="/rostov" replace />} />
  </Routes></Suspense></div></>;
}

function CityCalendar() {
  const { city } = useParams();
  const session = useCitySession(city);
  if (!validCity(city)) return <Navigate to="/rostov" replace />;
  if (session === undefined) return <LoadingPage />;
  if (session?.partner?.role === 'organizer') return <Navigate to={`/${city}/admin`} replace />;
  if (session?.partner?.role === 'partner' || session?.partner?.role === 'staff') return <Navigate to={`/${city}/partner`} replace />;
  // Resolve the account role before requesting the participant calendar.
  // This avoids a guaranteed 403 calendar request for partner/admin accounts.
  return <CalendarPage cityId={city} />;
}
function CityMail() {
  const { city } = useParams();
  const session = useCitySession(city);
  if (!validCity(city)) return <Navigate to="/rostov" replace />;
  if (session === undefined) return <LoadingPage />;
  if (session?.partner?.role === 'organizer') return <Navigate to={`/${city}/admin`} replace />;
  if (session?.partner?.role === 'partner' || session?.partner?.role === 'staff') return <Navigate to={`/${city}/partner`} replace />;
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
    }).catch((error: unknown) => {
      console.warn('[AUTH SESSION FAILURE]', {
        city,
        error: error instanceof Error ? error.message : String(error),
        online: navigator.onLine,
        origin: window.location.origin,
      });
      setSession(null);
      setUser(null);
    });
  }, [city, setUser]);
  return session;
}

function LoadingPage() {
  const t = useT();
  return <main className="page-frame"><div className="page-content"><div className="loading-stack"><span className="skeleton-shimmer loading-skeleton loading-skeleton--title" /><span className="skeleton-shimmer loading-skeleton" />{Array.from({ length: 8 }, (_, i) => <span className="skeleton-shimmer loading-skeleton loading-skeleton--card" key={i} />)}<span className="sr-only">{t('loading')}</span></div></div></main>;
}

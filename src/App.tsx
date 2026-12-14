import { lazy, Suspense, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { init, miniApp, themeParams, viewport } from '@telegram-apps/sdk-react';
import type { CityId } from './lib/api';
import { isTelegramWebApp, waitForTelegramInitData } from './lib/telegram';
import { api, ApiError, type UserSession } from './lib/api';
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
    const state = window as Window & { __CHOKUDA_BOOT_STAGE__?: string; __CHOKUDA_BOOT_ERROR__?: string };
    state.__CHOKUDA_BOOT_STAGE__ = 'react-mounted';
    document.getElementById('root')?.setAttribute('data-app-mounted', 'true');
    const onResourceError = (event: Event) => {
      const target = event.target as (EventTarget & { src?: string; href?: string }) | null;
      if (target?.src || target?.href) state.__CHOKUDA_BOOT_ERROR__ = `resource-load-failed: ${target.src || target.href}`.slice(0, 240);
    };
    const onRuntimeError = (event: ErrorEvent) => { state.__CHOKUDA_BOOT_ERROR__ = `javascript-error: ${event.message || 'unknown'}`.slice(0, 240); };
    const onRejection = (event: PromiseRejectionEvent) => { state.__CHOKUDA_BOOT_ERROR__ = `unhandled-rejection: ${event.reason instanceof Error ? event.reason.message : String(event.reason)}`.slice(0, 240); };
    window.addEventListener('error', onResourceError, true);
    window.addEventListener('error', onRuntimeError);
    window.addEventListener('unhandledrejection', onRejection);
    if (!isTelegramWebApp()) return () => { window.removeEventListener('error', onResourceError, true); window.removeEventListener('error', onRuntimeError); window.removeEventListener('unhandledrejection', onRejection); };
    try { init(); } catch (error) { console.warn('Telegram SDK initialization failed.', error); }
    for (const [name, mount] of [['themeParams', () => themeParams.mount()], ['viewport', () => viewport.mount()]] as const) {
      try { mount(); } catch (error) { console.warn(`Telegram SDK ${name} mount failed.`, error); }
    }
    try { miniApp.ready(); viewport.expand(); } catch (error) { console.warn('Telegram SDK ready/expand failed.', error); }
    return () => { window.removeEventListener('error', onResourceError, true); window.removeEventListener('error', onRuntimeError); window.removeEventListener('unhandledrejection', onRejection); };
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
    const controller = new AbortController();
    let active = true;
    const state = window as Window & { __CHOKUDA_BOOT_STAGE__?: string; __CHOKUDA_BOOT_ERROR__?: string };
    const load = async () => {
      try {
        state.__CHOKUDA_BOOT_STAGE__ = 'waiting-telegram-init-data';
        if (!await waitForTelegramInitData(5_000, controller.signal)) { setSession(null); setUser(null); return; }
        for (let attempt = 1; attempt <= 3; attempt += 1) {
          try {
            state.__CHOKUDA_BOOT_STAGE__ = `requesting-session-attempt-${attempt}`;
            const result = await api<UserSession>('/api/auth/session', city, { signal: controller.signal });
            if (!active) return;
            state.__CHOKUDA_BOOT_STAGE__ = 'session-ready';
            setSession(result);
            if (result.partner) setUser({ id: result.partner.id, name: result.partner.name, role: result.partner.role, isSuperadmin: result.partner.isSuperadmin, photoUrl: result.partner.photoUrl });
            else if (result.user) setUser({ id: result.user.id, name: result.user.name, role: 'user', photoUrl: result.user.photoUrl });
            else setUser(null);
            return;
          } catch (error) {
            if (controller.signal.aborted || !active) return;
            if (!(error instanceof ApiError) || error.status !== 0 || attempt === 3) throw error;
            await new Promise((resolve) => window.setTimeout(resolve, attempt * 700));
          }
        }
      } catch (error) {
        if (controller.signal.aborted || !active) return;
        state.__CHOKUDA_BOOT_STAGE__ = 'session-failed';
        state.__CHOKUDA_BOOT_ERROR__ = error instanceof Error ? error.message.slice(0, 240) : String(error).slice(0, 240);
        setSession(null); setUser(null);
      }
    };
    void load();
    return () => { active = false; controller.abort(); };
  }, [city, setUser]);
  return session;
}

function LoadingPage() {
  const t = useT();
  const [timedOut, setTimedOut] = useState(false);
  const [diagnostic, setDiagnostic] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const state = window as Window & { __CHOKUDA_BOOT_STAGE__?: string; __CHOKUDA_BOOT_ERROR__?: string };
      setDiagnostic(state.__CHOKUDA_BOOT_ERROR__ || state.__CHOKUDA_BOOT_STAGE__ || 'unknown-stage');
      setTimedOut(true);
    }, 12_000);
    return () => window.clearTimeout(timer);
  }, []);
  if (timedOut) return <main className="page-frame"><section className="page-content" style={{ display: 'grid', minHeight: '70vh', alignContent: 'center', justifyItems: 'center', gap: 14, textAlign: 'center' }}><h1>Не удалось завершить запуск CHOKUDA</h1><p>Проверьте соединение и обновите приложение.</p><code>CHK-BOOT-006: {diagnostic}</code><button type="button" onClick={() => window.location.reload()}>Обновить приложение</button></section></main>;
  return <main className="page-frame"><div className="page-content"><div className="loading-stack"><span className="skeleton-shimmer loading-skeleton loading-skeleton--title" /><span className="skeleton-shimmer loading-skeleton" />{Array.from({ length: 8 }, (_, i) => <span className="skeleton-shimmer loading-skeleton loading-skeleton--card" key={i} />)}<span className="sr-only">{t('loading')}</span></div></div></main>;
}


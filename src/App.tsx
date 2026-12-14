import { Component, lazy, Suspense, useEffect, useState, type ErrorInfo, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { themeParams, viewport } from '@telegram-apps/sdk-react';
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
    const diagnosticWindow = window as Window & { __CHOKUDA_BOOT_STAGE__?: string; __CHOKUDA_BOOT_ERROR__?: string };
    diagnosticWindow.__CHOKUDA_BOOT_STAGE__ = 'react-mounted';
    document.getElementById('root')?.setAttribute('data-app-mounted', 'true');
    document.getElementById('root')?.setAttribute('data-appMounted', 'true');
    const onResourceError = (event: Event) => {
      const target = event.target as (EventTarget & { src?: string; href?: string; tagName?: string }) | null;
      if (target && target !== window && (target.src || target.href)) {
        diagnosticWindow.__CHOKUDA_BOOT_ERROR__ = `resource-load-failed: ${target.src || target.href}`.slice(0, 240);
      }
    };
    const onRuntimeError = (event: ErrorEvent) => {
      diagnosticWindow.__CHOKUDA_BOOT_ERROR__ = `javascript-error: ${event.message || 'unknown'}`.slice(0, 240);
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      diagnosticWindow.__CHOKUDA_BOOT_ERROR__ = `unhandled-rejection: ${reason instanceof Error ? reason.message : String(reason)}`.slice(0, 240);
    };
    window.addEventListener('error', onResourceError, true);
    window.addEventListener('error', onRuntimeError);
    window.addEventListener('unhandledrejection', onRejection);
    if (!isTelegramWebApp()) return;
    for (const [name, mount] of [
      ['themeParams', () => themeParams.mount()],
      ['viewport', () => viewport.mount()],
    ] as const) {
      try { mount(); }
      catch (error) { console.warn(`Telegram SDK ${name} mount failed.`, error); }
    }
    try { viewport.expand(); }
    catch (error) { console.warn('Telegram viewport expansion failed.', error); }
    return () => {
      window.removeEventListener('error', onResourceError, true);
      window.removeEventListener('error', onRuntimeError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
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
  useEffect(() => { if (cityId) setCurrentCity(cityId); }, [cityId, setCurrentCity]);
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
  return session?.partner?.role === 'organizer' ? <AdminPage cityId={city} /> : <Navigate to={`/${city}`} replace />;
}
function CityPartner() {
  const { city } = useParams();
  const session = useCitySession(city);
  if (!validCity(city)) return <Navigate to="/rostov" replace />;
  if (session === undefined) return <LoadingPage />;
  return <PartnerPage cityId={city} />;
}

function useCitySession(city: string | undefined) {
  const [session, setSession] = useState<UserSession | null | undefined>(undefined);
  const setUser = useUiStore((state) => state.setUser);
  useEffect(() => {
    if (!validCity(city) || !isTelegramWebApp()) { setSession(null); setUser(null); return; }
    const controller = new AbortController();
    let active = true;

    const loadSession = async () => {
      const diagnosticWindow = window as Window & { __CHOKUDA_BOOT_STAGE__?: string; __CHOKUDA_BOOT_ERROR__?: string };
      try {
        diagnosticWindow.__CHOKUDA_BOOT_STAGE__ = 'waiting-telegram-init-data';
        const initData = await waitForTelegramInitData(5_000, controller.signal);
        if (!active) return;
        if (!initData) {
          console.warn('[AUTH INIT DATA MISSING]', { city, telegramBridge: true, online: navigator.onLine, origin: window.location.origin });
          setSession(null);
          setUser(null);
          return;
        }

        for (let attempt = 1; attempt <= 3; attempt += 1) {
          try {
            diagnosticWindow.__CHOKUDA_BOOT_STAGE__ = `requesting-session-attempt-${attempt}`;
            const result = await api<UserSession>('/api/auth/session', city, { signal: controller.signal });
            if (!active) return;
            diagnosticWindow.__CHOKUDA_BOOT_STAGE__ = 'session-ready';
            setSession(result);
            if (result.partner) setUser({ id: result.partner.id, name: result.partner.name, role: result.partner.role, isSuperadmin: result.partner.isSuperadmin, photoUrl: result.partner.photoUrl });
            else if (result.user) setUser({ id: result.user.id, name: result.user.name, role: 'user', photoUrl: result.user.photoUrl });
            else setUser(null);
            return;
          } catch (error) {
            if (controller.signal.aborted || !active) return;
            const transient = error instanceof ApiError && error.status === 0;
            if (!transient || attempt === 3) throw error;
            const delayMs = attempt * 700;
            console.warn('[AUTH SESSION RETRY]', { city, attempt, delayMs });
            await new Promise<void>((resolve, reject) => {
              const timer = window.setTimeout(resolve, delayMs);
              const onAbort = () => {
                window.clearTimeout(timer);
                reject(new DOMException('The operation was aborted.', 'AbortError'));
              };
              controller.signal.addEventListener('abort', onAbort, { once: true });
            });
          }
        }
      } catch (error) {
        if (controller.signal.aborted || !active) return;
        console.warn('[AUTH SESSION FAILURE]', {
          city,
          error: error instanceof Error ? error.message : String(error),
          online: navigator.onLine,
          origin: window.location.origin,
        });
        diagnosticWindow.__CHOKUDA_BOOT_STAGE__ = 'session-failed';
        diagnosticWindow.__CHOKUDA_BOOT_ERROR__ = error instanceof Error ? error.message.slice(0, 240) : String(error).slice(0, 240);
        setSession(null);
        setUser(null);
      }
    };
    void loadSession();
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
  if (timedOut) return <main className="page-frame"><section className="page-content" style={{ display: 'grid', minHeight: '70vh', alignContent: 'center', justifyItems: 'center', gap: 14, textAlign: 'center' }}>
    <h1>Не удалось завершить запуск CHOKUDA</h1>
    <p>Проверьте соединение и попробуйте обновить приложение.</p>
    <code style={{ maxWidth: 'min(100%, 360px)', overflowWrap: 'anywhere', fontSize: 12 }}>CHK-BOOT-006: {diagnostic}</code>
    <button type="button" onClick={() => window.location.reload()} style={{ border: 0, borderRadius: 999, background: 'var(--accent)', color: '#171717', padding: '13px 22px', fontWeight: 700 }}>Обновить приложение</button>
  </section></main>;
  return <main className="page-frame"><div className="page-content"><div className="loading-stack"><span className="skeleton-shimmer loading-skeleton loading-skeleton--title" /><span className="skeleton-shimmer loading-skeleton" />{Array.from({ length: 8 }, (_, i) => <span className="skeleton-shimmer loading-skeleton loading-skeleton--card" key={i} />)}<span className="sr-only">{t('loading')}</span></div></div></main>;
}

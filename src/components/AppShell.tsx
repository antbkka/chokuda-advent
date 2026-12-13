import { useEffect, useMemo } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { CalendarDays, CircleUserRound, Camera, Mail, Snowflake, Store } from 'lucide-react';
import { cityLabel, type CityId } from '../lib/api';
import { useT } from '../lib/i18n';
import { useUiStore } from '../lib/store';
import { Avatar, Chip } from './ui';

export function ThemeRuntime() {
  const season = useUiStore((state) => state.season);
  const currentCity = useUiStore((state) => state.currentCity);
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () => {
      const telegramScheme = window.Telegram?.WebApp?.colorScheme;
      const next = telegramScheme ?? (media.matches ? 'dark' : 'light');
      document.documentElement.dataset.theme = next;
      if (currentCity) document.documentElement.dataset.city = currentCity;
      document.documentElement.classList.toggle('season-neutral', season === 'neutral');
      const styles = getComputedStyle(document.documentElement);
      const primary = styles.getPropertyValue('--bg-primary').trim();
      const secondary = styles.getPropertyValue('--bg-secondary').trim();
      const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
      if (themeColor) themeColor.content = primary;
      window.Telegram?.WebApp?.setHeaderColor?.(secondary);
      window.Telegram?.WebApp?.setBackgroundColor?.(primary);
    };
    update();
    media.addEventListener('change', update);
    window.Telegram?.WebApp?.onEvent?.('themeChanged', update);
    return () => { media.removeEventListener('change', update); window.Telegram?.WebApp?.offEvent?.('themeChanged', update); };
  }, [season, currentCity]);
  return null;
}

export function SnowLayer() {
  const season = useUiStore((state) => state.season);
  const currentCity = useUiStore((state) => state.currentCity);
  // Older iPhones run Telegram inside WKWebView; too many independently
  // animated, composited snow layers can exhaust its GPU memory and blank the app.
  const isSmallScreen = typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches;
  const flakes = useMemo(() => Array.from({ length: isSmallScreen ? 28 : 64 }, (_, index) => ({
    left: `${(index * 67 + 13) % 97 + 1}%`, top: `${(index * 43 + 9) % 96}%`,
    delay: `${-((index * 13) % 28)}s`, duration: `${24 + ((index * 7) % 22)}s`,
    size: `${3.8 + ((index * 11) % 4) * 1.1}px`, opacity: `${.9 + ((index * 17) % 5) * .02}`,
    drift: `${((index * 23) % 36) - 18}px`, pink: index % 5 === 0,
  })), [isSmallScreen]);
  if (season !== 'winter') return null;
  return <div className={`snow-layer${currentCity === 'rostov' ? ' snow-layer--rostov' : ''}`} aria-hidden="true">{flakes.map((flake, index) => <i key={index} className={currentCity === 'rostov' && flake.pink ? 'is-pink' : undefined} style={{ left: flake.left, top: flake.top, animationDelay: flake.delay, animationDuration: flake.duration, width: flake.size, height: flake.size, opacity: flake.opacity, '--snow-x': flake.drift } as React.CSSProperties} />)}</div>;
}

export function AppHeader({ cityId, preview = false }: { cityId: CityId; preview?: boolean }) {
  const t = useT();
  const user = useUiStore((state) => state.user);
  const location = useLocation();
  const navigate = useNavigate();
  return <header className="glass-header"><div className="header-inner">
    <Link className="brand-lockup" to={preview ? '/preview/calendar' : `/${cityId}`} aria-label={t('appName')}><span className="brand-mark"><Snowflake size={20} strokeWidth={1.6} /></span><span><strong>{t('appName')}</strong><small>{cityLabel(cityId, useUiStore.getState().language)}</small></span></Link>
    {preview && <Chip tone="accent">{t('previewMode')}</Chip>}
    {user?.role === 'user' && <div className="header-actions">
      <button className="header-account" type="button" onClick={() => navigate(preview ? '/preview/partner' : `/${cityId}/partner`)} aria-label={t('profile')}>
        <Avatar name={user?.name ?? t('profile')} image={user?.photoUrl} size="sm" />
        <span className="header-account__name">{user?.name ?? t('profile')}</span>
      </button>
    </div>}
  </div>
  <nav className="desktop-top-nav" aria-label="Primary">{[
    { path: preview ? '/preview/calendar' : `/${cityId}`, label: t('calendar'), icon: <CalendarDays size={16} /> },
    { path: preview ? '/preview/admin' : `/${cityId}/admin`, label: t('admin'), icon: <CircleUserRound size={16} /> },
    { path: preview ? '/preview/partner' : `/${cityId}/partner`, label: t('partner'), icon: <Store size={16} /> },
  ].filter((item) => item.label === t('calendar') || (item.label === t('admin') && user?.role === 'organizer') || (item.label === t('partner') && user?.role === 'partner')).map((item) => <Link key={item.path} className={location.pathname === item.path ? 'is-active' : ''} to={item.path}>{item.icon}{item.label}</Link>)}</nav>
  </header>;
}

export function MobileNav({ cityId, preview = false }: { cityId: CityId; preview?: boolean }) {
  const t = useT();
  const location = useLocation();
  const user = useUiStore((state) => state.user);
  const unreadCounts = useUiStore((state) => state.unreadCounts);
  const isOrganizer = user?.role === 'organizer';
  const isPartner = user?.role === 'partner';
  if (isOrganizer) return null;
  const items = isOrganizer
    ? []
    : isPartner
      ? [{ path: preview ? '/preview/partner' : `/${cityId}/partner`, label: 'Кабинет', icon: <Store /> }]
      : [{ path: preview ? '/preview/calendar' : `/${cityId}`, label: 'Календарь', icon: <CalendarDays /> }, { path: preview ? '/preview/camera' : `/${cityId}/camera`, label: 'Камера', icon: <Camera /> }, { path: preview ? '/preview/holiday' : `/${cityId}/holiday`, label: 'Почта', icon: <Mail /> }, { path: preview ? '/preview/partner' : `/${cityId}/partner`, label: t('profile'), icon: <Avatar name={user?.name ?? 'P'} image={user?.photoUrl} size="sm" /> }];
  return <nav className="glass-bottom-nav" aria-label="Primary">{items.map((item) => <Link key={item.path} className={location.pathname === item.path ? 'is-active' : ''} to={item.path}>{item.icon}<span>{item.label}</span>{!isOrganizer && !isPartner && !preview && item.label === 'Камера' && unreadCounts.camera > 0 && <i className="nav-unread" aria-label={`Новых фотозаданий: ${unreadCounts.camera}`}>{unreadCounts.camera > 9 ? '9+' : unreadCounts.camera}</i>}{!isOrganizer && !isPartner && !preview && item.label === 'Почта' && unreadCounts.mail > 0 && <i className="nav-unread" aria-label={`Новых сообщений: ${unreadCounts.mail}`}>{unreadCounts.mail > 9 ? '9+' : unreadCounts.mail}</i>}</Link>)}</nav>;
}

export function PageFrame({ cityId, preview = false, children }: { cityId: CityId; preview?: boolean; children: React.ReactNode }) {
  return <div className="page-frame"><AppHeader cityId={cityId} preview={preview} /><main className="app-main">{children}</main><MobileNav cityId={cityId} preview={preview} /></div>;
}

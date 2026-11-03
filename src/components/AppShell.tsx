import { useEffect, useMemo } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { CalendarDays, ChevronDown, CircleUserRound, Moon, Snowflake, Sun, SunMoon } from 'lucide-react';
import { cityLabel, type CityId } from '../lib/api';
import { useT } from '../lib/i18n';
import { useUiStore } from '../lib/store';
import { Avatar, Button, Chip, Popover, Switch } from './ui';

export function ThemeRuntime() {
  const theme = useUiStore((state) => state.theme);
  const season = useUiStore((state) => state.season);
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () => {
      const next = theme === 'system' ? (window.Telegram?.WebApp?.colorScheme ?? (media.matches ? 'dark' : 'light')) : theme;
      document.documentElement.dataset.theme = next;
      document.documentElement.classList.toggle('season-neutral', season === 'neutral');
      const styles = getComputedStyle(document.documentElement);
      window.Telegram?.WebApp?.setHeaderColor?.(styles.getPropertyValue('--bg-secondary').trim());
      window.Telegram?.WebApp?.setBackgroundColor?.(styles.getPropertyValue('--bg-primary').trim());
    };
    update();
    media.addEventListener('change', update);
    window.Telegram?.WebApp?.onEvent?.('themeChanged', update);
    return () => { media.removeEventListener('change', update); window.Telegram?.WebApp?.offEvent?.('themeChanged', update); };
  }, [theme, season]);
  return null;
}

export function SnowLayer() {
  const season = useUiStore((state) => state.season);
  const flakes = useMemo(() => Array.from({ length: 26 }, (_, index) => ({
    left: `${(index * 41 + 7) % 100}%`, delay: `${-((index * 11) % 22)}s`,
    duration: `${18 + ((index * 5) % 16)}s`, size: `${2 + ((index * 7) % 3)}px`,
    drift: `${((index * 17) % 48) - 24}px`,
  })), []);
  if (season !== 'winter') return null;
  return <div className="snow-layer" aria-hidden="true">{flakes.map((flake, index) => <i key={index} style={{ left: flake.left, animationDelay: flake.delay, animationDuration: flake.duration, width: flake.size, height: flake.size, '--snow-x': flake.drift } as React.CSSProperties} />)}</div>;
}

function ThemeSettings() {
  const t = useT();
  const theme = useUiStore((state) => state.theme);
  const season = useUiStore((state) => state.season);
  const language = useUiStore((state) => state.language);
  const setTheme = useUiStore((state) => state.setTheme);
  const setSeason = useUiStore((state) => state.setSeason);
  const setLanguage = useUiStore((state) => state.setLanguage);
  return <div className="settings-popover">
    <div className="settings-popover__heading"><SunMoon size={17} /><strong>{t('theme')}</strong></div>
    <div className="theme-options" role="group" aria-label={t('theme')}>
      {(['light', 'dark', 'system'] as const).map((option) => <button key={option} type="button" className={theme === option ? 'is-selected' : ''} onClick={() => setTheme(option)}>{option === 'light' ? <Sun size={14} /> : option === 'dark' ? <Moon size={14} /> : <SunMoon size={14} />}{t(option)}</button>)}
    </div>
    <Switch checked={season === 'winter'} onCheckedChange={(enabled) => setSeason(enabled ? 'winter' : 'neutral')} label={t('seasonal')} description={t(season)} />
    <div className="settings-popover__language"><span>{t('switchLanguage')}</span><div><button className={language === 'ru' ? 'is-selected' : ''} onClick={() => setLanguage('ru')}>RU</button><button className={language === 'en' ? 'is-selected' : ''} onClick={() => setLanguage('en')}>EN</button></div></div>
  </div>;
}

export function AppHeader({ cityId, preview = false }: { cityId: CityId; preview?: boolean }) {
  const t = useT();
  const user = useUiStore((state) => state.user);
  const location = useLocation();
  const navigate = useNavigate();
  const settingsTrigger = <Button variant="secondary" size="sm" aria-label={t('theme')}><SunMoon size={17} /><span className="settings-trigger__label">{t('theme')}</span><ChevronDown size={13} /></Button>;
  return <header className="glass-header"><div className="header-inner">
    <Link className="brand-lockup" to={preview ? '/preview/calendar' : `/${cityId}`} aria-label={t('appName')}><span className="brand-mark"><Snowflake size={20} strokeWidth={1.6} /></span><span><strong>{t('appName')}</strong><small>{cityLabel(cityId, useUiStore.getState().language)}</small></span></Link>
    {preview && <Chip tone="accent">{t('previewMode')}</Chip>}
    <div className="header-actions">
      <Popover trigger={settingsTrigger}><ThemeSettings /></Popover>
      <button className="header-account" type="button" onClick={() => navigate(preview ? '/preview/partner' : `/${cityId}/partner`)} aria-label={t('profile')}>
        <Avatar name={user?.name ?? t('profile')} size="sm" />
        <span className="header-account__name">{user?.name ?? t('profile')}</span>
      </button>
    </div>
  </div>
  <nav className="desktop-top-nav" aria-label="Primary">{[
    { path: preview ? '/preview/calendar' : `/${cityId}`, label: t('calendar'), icon: <CalendarDays size={16} /> },
    { path: preview ? '/preview/admin' : `/${cityId}/admin`, label: t('admin'), icon: <CircleUserRound size={16} /> },
    { path: preview ? '/preview/partner' : `/${cityId}/partner`, label: t('partner'), icon: <Avatar name="P" size="sm" /> },
  ].filter((item) => item.label !== t('admin') || user?.role === 'organizer').map((item) => <Link key={item.path} className={location.pathname === item.path ? 'is-active' : ''} to={item.path}>{item.icon}{item.label}</Link>)}</nav>
  </header>;
}

export function MobileNav({ cityId, preview = false }: { cityId: CityId; preview?: boolean }) {
  const t = useT();
  const location = useLocation();
  const user = useUiStore((state) => state.user);
  const items = [
    { path: preview ? '/preview/calendar' : `/${cityId}`, label: t('calendar'), icon: <CalendarDays /> },
    { path: preview ? '/preview/admin' : `/${cityId}/admin`, label: t('admin'), icon: <CircleUserRound /> },
    { path: preview ? '/preview/partner' : `/${cityId}/partner`, label: t('profile'), icon: <Avatar name="P" size="sm" /> },
  ];
  return <nav className="glass-bottom-nav" aria-label="Primary">{items.filter((item) => item.label !== t('admin') || user?.role === 'organizer').map((item) => <Link key={item.path} className={location.pathname === item.path ? 'is-active' : ''} to={item.path}>{item.icon}<span>{item.label}</span></Link>)}</nav>;
}

export function PageFrame({ cityId, preview = false, children }: { cityId: CityId; preview?: boolean; children: React.ReactNode }) {
  return <div className="page-frame"><AppHeader cityId={cityId} preview={preview} /><main className="app-main">{children}</main><MobileNav cityId={cityId} preview={preview} /></div>;
}

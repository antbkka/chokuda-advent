import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { format } from 'date-fns';
import { enUS, ru } from 'date-fns/locale';
import { Check, Gift, Snowflake } from 'lucide-react';
import { AppHeader, MobileNav } from '../components/AppShell';
import { DayCard } from '../components/calendar/DayCard';
import { api, cityLabel, type CalendarOffer, type CalendarPayload, type CityId } from '../lib/api';
import { useT } from '../lib/i18n';
import { useUiStore } from '../lib/store';
import { isTelegramWebApp } from '../lib/telegram';
import { BottomSheet, Button, Card, Chip, EmptyState, ProgressBar, SkeletonLoader, useToast } from '../components/ui';
import { WelcomeDialog } from '../components/WelcomeDialog';

const russianNumberWords = ['ноль', 'один', 'два', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять', 'десять', 'одиннадцать', 'двенадцать', 'тринадцать', 'четырнадцать', 'пятнадцать', 'шестнадцать', 'семнадцать', 'восемнадцать', 'девятнадцать'];
function russianDays(count: number) {
  const word = count < 20 ? russianNumberWords[count] : count < 30 ? (count === 20 ? 'двадцать' : 'двадцать ' + russianNumberWords[count - 20]) : count === 30 ? 'тридцать' : 'тридцать один';
  const unit = count % 10 === 1 && count % 100 !== 11 ? 'день' : count % 10 >= 2 && count % 10 <= 4 && (count % 100 < 12 || count % 100 > 14) ? 'дня' : 'дней';
  return `${word[0].toUpperCase() + word.slice(1)} ${unit}`;
}

type CouponResponse = { id: string; qr: string | null; redemptionCode?: string | null; redemptionFormat?: 'qr' | 'text'; shared?: boolean };

export default function CalendarPage({ cityId, preview = false, previewData }: { cityId: CityId; preview?: boolean; previewData?: { city: CalendarPayload['city']; doors?: number; offers: CalendarOffer[] } }) {
  const location = useLocation();
  const t = useT();
  const language = useUiStore((state) => state.language);
  const setUser = useUiStore((state) => state.setUser);
  const user = useUiStore((state) => state.user);
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  const setOpenedDays = useUiStore((state) => state.setOpenedDays);
  const showToast = useToast();
  const [calendar, setCalendar] = useState<CalendarPayload | null>(null);
  const [configuredDoorCount, setConfiguredDoorCount] = useState<number | null>(null);
  const [busy, setBusy] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [selected, setSelected] = useState<CalendarOffer | null>(null);
  const [openingDay, setOpeningDay] = useState<number | null>(null);
  const [revealDay, setRevealDay] = useState<number | null>(null);
  const [viewedDays, setViewedDays] = useState<Set<number>>(() => new Set());
  const openTimer = useRef<number | null>(null);
  const [qr, setQr] = useState<string | null>(null); const [redemptionCode, setRedemptionCode] = useState<string | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [message, setMessage] = useState('');
  const campaign = useMemo(() => { const now = new Date(); return preview ? new Date(2025, 11, 1) : new Date(now.getFullYear() - (now.getMonth() === 0 ? 1 : 0), 11, 1); }, [preview]);
  const [displayNow, setDisplayNow] = useState(() => new Date());
  useEffect(() => { if (preview) return; const timer = window.setInterval(() => setDisplayNow(new Date()), 60_000); return () => window.clearInterval(timer); }, [preview]);
  const displayMonth = !preview && displayNow.getMonth() === 0 ? new Date(displayNow.getFullYear(), 0, 1) : campaign;
  const currentDay = campaign.getMonth() === new Date().getMonth() && campaign.getFullYear() === new Date().getFullYear() ? new Date().getDate() : preview ? 7 : 0;

  useEffect(() => {
    let alive = true;
    if (preview) {
      setCalendar({ city: previewData?.city ?? { id: cityId, name: cityLabel(cityId, language) }, doors: previewData?.doors ?? (cityId === 'rostov' ? 25 : 31), offers: previewData?.offers ?? [] }); setConfiguredDoorCount(previewData?.doors ?? (cityId === 'rostov' ? 25 : 31));
      setUser({ id: 1, name: 'Алина Белова', role: 'user' });
      setOpenedDays((previewData?.offers ?? []).filter((offer) => offer.coupon).map((offer) => offer.door));
      setViewedDays(new Set((previewData?.offers ?? []).filter((offer) => offer.coupon).map((offer) => offer.door)));
      setBusy(false);
      return () => { alive = false; };
    }
    setBusy(true); setLoadError('');
    const calendarRequest = isTelegramWebApp()
      ? api<CalendarPayload>(`/api/calendar/${cityId}`, cityId).then((data) => {
        if (!alive) return;
        setCalendar(data); setConfiguredDoorCount(data.doors);
        setOpenedDays(data.offers.filter((offer) => offer.coupon).map((offer) => offer.door));
        setViewedDays((current) => new Set([...current, ...data.offers.filter((offer) => offer.coupon).map((offer) => offer.door)]));
      }).catch((error: Error) => { if (alive) setLoadError(error.message); })
      : Promise.resolve();
    calendarRequest.catch((error: Error) => { if (alive) setLoadError(error.message); }).finally(() => { if (alive) setBusy(false); });
    return () => { alive = false; };
  }, [cityId, language, preview, previewData, setOpenedDays, setUser, location.pathname]);
  useEffect(() => {
    if (busy || preview) return;
    const identity = user?.role === 'user' ? `user-${user.id}` : 'guest';
    const storageKey = `chokuda:first-launch-welcome:v1:${cityId}:${identity}`;
    try {
      if (window.localStorage.getItem(storageKey) !== 'seen') setWelcomeOpen(true);
    } catch {
      setWelcomeOpen(true);
    }
  }, [busy, cityId, preview, user?.id, user?.role]);

  const dismissWelcome = () => {
    const identity = user?.role === 'user' ? `user-${user.id}` : 'guest';
    const storageKey = `chokuda:first-launch-welcome:v1:${cityId}:${identity}`;
    try { window.localStorage.setItem(storageKey, 'seen'); } catch { /* The dialog still closes when storage is unavailable. */ }
    setWelcomeOpen(false);
  };

  useEffect(() => {
    if (!selected || preview || !isTelegramWebApp()) return;
    const sync = () => { void refresh(); };
    window.addEventListener('focus', sync);
    document.addEventListener('visibilitychange', sync);
    return () => { window.removeEventListener('focus', sync); document.removeEventListener('visibilitychange', sync); };
  }, [selected, preview, cityId]);
  useEffect(() => () => { if (openTimer.current !== null) window.clearTimeout(openTimer.current); }, []);

  const offers = preview ? previewData?.offers ?? [] : calendar?.offers ?? [];
  const doors = Math.min(31, configuredDoorCount ?? calendar?.doors ?? (cityId === 'rostov' ? 25 : 31));
  const offerByDoor = useMemo(() => new Map(offers.map((offer) => [offer.door, offer])), [offers]);
  const opened = Math.min(doors, offers.filter((offer) => Boolean(offer.coupon)).length);
  const cityName = cityLabel(cityId, language);
  const locale = language === 'ru' ? ru : enUS;
  const formattedMonth = format(displayMonth, 'LLLL yyyy', { locale });

  const refresh = async () => {
    if (preview) { const doors = previewData?.doors ?? (cityId === 'rostov' ? 25 : 31); setCalendar({ city: previewData?.city ?? { id: cityId, name: cityLabel(cityId, language) }, doors, offers: previewData?.offers ?? [] }); setConfiguredDoorCount(doors); return; }
    const data = await api<CalendarPayload>(`/api/calendar/${cityId}`, cityId);
    setCalendar(data); setConfiguredDoorCount(data.doors); setOpenedDays(data.offers.filter((offer) => offer.coupon).map((offer) => offer.door));
    if (selected) { const refreshed = data.offers.find((offer) => offer.id === selected.id); if (refreshed) setSelected(refreshed); }
  };
  useEffect(() => { if (preview || !isTelegramWebApp()) return; let active = true; const sync = async () => { if (document.visibilityState !== 'visible') return; try { const data = await api<CalendarPayload>(`/api/calendar/${cityId}`, cityId); if (!active) return; setCalendar(data); setConfiguredDoorCount(data.doors); setOpenedDays(data.offers.filter((offer) => offer.coupon).map((offer) => offer.door)); } catch { /* Retry on the next poll. */ } }; const timer = window.setInterval(() => void sync(), 30_000); return () => { active = false; window.clearInterval(timer); }; }, [cityId, preview, setOpenedDays]);

  const openDay = (day: number) => {
    if (openingDay !== null) return;
    const offer = offerByDoor.get(day);
    setMessage(''); setQr(null);
    if (!offer) { setSelected(null); setMessage(t('noOfferHint')); showToast(t('noOffer'), 'info'); return; }
    setOpeningDay(day);
    setRevealDay(day);
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    openTimer.current = window.setTimeout(() => {
      setViewedDays((current) => new Set(current).add(day));
      setOpeningDay(null); setSelected(offer);
      if (offer.redemption_mode === 'shared' && offer.coupon) setRedemptionCode(offer.promo_code ?? null);
      else if (!preview && offer.coupon && offer.coupon.status !== 'redeemed') api<{ qr: string | null; redemptionCode?: string | null; redemptionFormat?: 'qr' | 'text' }>(`/api/coupons/${offer.coupon.id}/qr`, cityId).then((result) => { setQr(result.qr); setRedemptionCode(result.redemptionCode ?? null); }).catch((error: Error) => showToast(error.message, 'error'));
    }, reducedMotion ? 1 : 1450);
  };

  const claimGift = async () => {
    if (!selected) return;
    if (preview) { setQr(null); setMessage('Подарок закреплён за вашим аккаунтом предпросмотра.'); showToast('Подарок добавлен', 'success'); return; }
    setClaiming(true);
    try {
      const result = await api<CouponResponse>(`/api/offers/${selected.id}/claim`, cityId, { method: 'POST' });
      setQr(result.qr); setRedemptionCode(result.redemptionCode ?? null);
      setMessage('');
      await refresh();
    } catch (error) { showToast((error as Error).message || t('errorGeneric'), 'error'); }
    finally { setClaiming(false); }
  };

  return <div className="app-main"><AppHeader cityId={cityId} preview={preview} /><WelcomeDialog cityId={cityId} open={welcomeOpen} onClose={dismissWelcome} userName={user?.role === 'user' ? user.name : undefined} /><main className="page-content calendar-page">
    <section className="calendar-hero" aria-labelledby="calendar-heading">
      <div className="calendar-hero__copy"><Chip tone="accent"><Snowflake size={13} />{cityName}</Chip><h1 id="calendar-heading">{format(displayMonth, 'LLLL', { locale }).replace(/^./, (letter) => letter.toUpperCase())}<br /><span>{format(displayMonth, 'yyyy')}</span></h1><p>{language === 'ru' ? `${russianDays(doors)}, чтобы находить приятное рядом.` : `${doors} small reasons to find something lovely nearby.`}</p></div>
      <div className="calendar-hero__art" aria-hidden="true"><span className="hero-orbit hero-orbit--one" /><span className="hero-orbit hero-orbit--two" /><span className="hero-crystal"><Snowflake /></span><span className="hero-dot hero-dot--one" /><span className="hero-dot hero-dot--two" /></div>
      <Card className="progress-card"><div className="progress-card__labels"><div><strong>{language === 'ru' ? 'Счётчик открытых подарков' : 'Opened gifts counter'}</strong><span>{language === 'ru' ? `${opened} из ${doors} подарков открыто` : `${opened} of ${doors} gifts opened`}</span></div><span className="progress-card__fraction">{opened}<small>/{doors}</small></span></div><ProgressBar value={doors ? opened / doors * 100 : 0} label={language === 'ru' ? `Счётчик открытых подарков: ${opened} из ${doors}` : `Opened gifts counter: ${opened} of ${doors}`} /></Card>
    </section>

    {!isTelegramWebApp() && !preview && <Card className="telegram-access"><div className="telegram-access__icon"><Gift /></div><div><strong>{t('openInTelegram')}</strong><p>{t('telegramOnly')}</p></div><Chip tone="neutral">{t('profile')}</Chip></Card>}
    {loadError && !preview && <div className="inline-message inline-message--error" role="alert">{loadError}<Button size="sm" variant="secondary" onClick={() => void refresh()}>{t('tryAgain')}</Button></div>}

    <section className="calendar-section" aria-label={t('calendar')}>
      <div className="section-heading"><div><span className="eyebrow">{cityName}</span><h2>{language === 'ru' ? 'Ваш календарь' : 'Your calendar'}</h2></div><Chip tone="neutral">{formattedMonth}</Chip></div>
      {busy ? <div className="day-grid" aria-label={t('loading')}>{Array.from({ length: configuredDoorCount ?? (cityId === 'rostov' ? 25 : 31) }, (_, index) => <SkeletonLoader className="day-skeleton" key={index} />)}</div> : offers.length === 0 && !preview ? <EmptyState icon={<Snowflake />} title={t('emptyCalendar')} description={t('emptyCalendarHint')} /> : <div className="day-grid">
        {Array.from({ length: doors }, (_, index) => {
          const day = index + 1; const offer = offerByDoor.get(day); const hasCoupon = Boolean(offer?.coupon); const canOpen = Boolean(offer && (offer.available || hasCoupon || offer.expired));
          const futureDate = new Date(campaign.getFullYear(), campaign.getMonth(), day);
          const lockedHint = `${t('locked')} ${format(futureDate, 'd MMMM', { locale })}`;
          return <div key={day} className="day-grid-item" style={{ '--day-index': index } as React.CSSProperties}>
            <DayCard day={day} title={offer?.title} opened={canOpen} viewed={viewedDays.has(day)} claimed={hasCoupon} redeemed={offer?.coupon?.status === 'redeemed'} opening={openingDay === day} boxType={offer?.box_type} animationType={offer?.animation_type} today={false} backlog={Boolean(currentDay && day < currentDay && canOpen && !hasCoupon)} disabled={!canOpen || openingDay !== null} lockedHint={lockedHint} onClick={() => openDay(day)} />
          </div>;
        })}
      </div>}
    </section>

  </main><MobileNav cityId={cityId} preview={preview} />

    {revealDay !== null && openingDay !== null && <div className="gift-reveal" aria-hidden="true"><div className="gift-reveal__halo" /><div className="gift-reveal__box"><span className="gift-reveal__lid" /><span className="gift-reveal__base" /><span className="gift-reveal__ribbon" /><span className="gift-reveal__spark gift-reveal__spark--one" /><span className="gift-reveal__spark gift-reveal__spark--two" /></div><span className="gift-reveal__caption">{language === 'ru' ? 'Для вас сюрприз' : 'A surprise for you'}</span></div>}<BottomSheet open={Boolean(selected)} onOpenChange={(open) => { if (!open) { setSelected(null); setQr(null); setRevealDay(null); } }} title={selected?.title ?? t('gift')} description={selected ? `${t('day')} ${String(selected.door).padStart(2, '0')} · ${selected.partner_name ?? cityName}` : undefined}>
      {selected && <div className="gift-sheet-content">
        <div className="gift-sheet__art" aria-hidden="true">{selected.image_url ? <img src={selected.image_url} alt="" /> : <Gift />}</div>
        <div className="gift-sheet__copy"><Chip tone="accent">{t('gift')} · {String(selected.door).padStart(2, '0')}</Chip><p>{selected.description}</p>{selected.terms && <p className="gift-terms"><strong>{t('terms')}</strong>{selected.terms}</p>}{(selected.action_url || selected.partner_booking_url || selected.partner_website_url) && <a className="gift-partner-action" href={selected.action_url || selected.partner_booking_url || selected.partner_website_url!} target="_blank" rel="noopener noreferrer">{selected.action_url ? (selected.action_label || 'Перейти к партнёру') : selected.partner_booking_url ? 'Записаться' : 'Перейти к партнёру'}</a>}</div>
        {selected.coupon?.status === 'redeemed' ? <div className="inline-message inline-message--success"><Check size={17} />Подарок получен</div> : (selected.redemption_mode === 'shared' || selected.redemption_format === 'text') && redemptionCode ? <div className="coupon-code-card"><code>{redemptionCode}</code><Button size="sm" variant="secondary" onClick={() => void navigator.clipboard.writeText(redemptionCode)}>Скопировать код</Button><p>{selected.redemption_mode === 'shared' ? 'Общий промокод акции. Используйте его при покупке на сайте или в кассе партнёра.' : 'Покажите код сотруднику заведения'}</p></div> : selected.redemption_format !== 'text' && qr ? <div className="coupon-qr"><img src={qr} alt="QR code for this gift" /><p>{language === 'ru' ? 'Покажите QR-код сотруднику партнёра. Он действует один раз.' : 'Show this QR code to the partner. It can be redeemed once.'}</p></div> : message ? <div className="inline-message inline-message--success"><Check size={17} />{message}</div> : <Button size="lg" onClick={() => void claimGift()} disabled={claiming || selected.expired}>{claiming ? t('loading') : selected.expired ? (language === 'ru' ? 'Срок предложения истёк' : 'Offer expired') : t('getGift')}</Button>}
      </div>}
    </BottomSheet>
  </div>;
}

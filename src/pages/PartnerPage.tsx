import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowUpRight, Check, Copy, Gift, Percent, ScanLine, Sparkles } from 'lucide-react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { AppHeader, MobileNav } from '../components/AppShell';
import { Avatar, Button, Card, Chip, EmptyState, Input, MetricCard, SkeletonLoader, useToast } from '../components/ui';
import { api, type CalendarOffer, type CityId, type UserSession } from '../lib/api';
import { useT } from '../lib/i18n';
import { useUiStore } from '../lib/store';
type PreviewPartner = { id: number; name: string; category?: string; description?: string; promo_code?: string; logo?: string | null; status?: string };

export default function PartnerPage({ cityId, preview = false, previewData }: { cityId: CityId; preview?: boolean; previewData?: { offers: CalendarOffer[]; partner: PreviewPartner } }) {
  const location = useLocation();
  const t = useT(); const toast = useToast(); const setUser = useUiStore((s) => s.setUser);
  const [session, setSession] = useState<UserSession | null>(null); const [offers, setOffers] = useState<CalendarOffer[]>([]); const [busy, setBusy] = useState(true); const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    if (preview) {
      const person = previewData?.partner;
      setSession({ authenticated: true, kind: 'partner', partner: { id: person?.id ?? 0, name: person?.name ?? t('partner'), cityId, role: 'partner' } });
      setUser({ id: person?.id ?? 0, name: person?.name ?? t('partner'), role: 'partner', photoUrl: person?.logo });
      setOffers(previewData?.offers ?? []);
      setBusy(false);
      return () => { live = false; };
    }
    setBusy(true);
    setError('');
    api<UserSession>('/api/auth/session', cityId)
      .then(async (s) => {
        if (!live) return;
        setSession(s);
        if (s.partner) {
          setUser({ id: s.partner.id, name: s.partner.name, role: s.partner.role, isSuperadmin: s.partner.isSuperadmin, photoUrl: s.partner.photoUrl });
        } else if (s.user) {
          setUser({ id: s.user.id, name: s.user.name, role: 'user', photoUrl: s.user.photoUrl });
        }
        // The profile screen uses the same user-scoped calendar endpoint as the calendar.
        // Previously this request was missing, so a regular user always saw an empty profile.
        if (s.partner?.role === 'partner') {
          const data = await api<CalendarOffer[]>('/api/partner/offers', cityId);
          if (live) setOffers(data);
        } else if (s.user) {
          const data = await api<{ offers: CalendarOffer[] }>(`/api/calendar/${cityId}`, cityId);
          if (live) setOffers(data.offers);
        }
      })
      .catch((e: Error) => { if (live) setError(e.message); })
      .finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [cityId, preview, previewData, setUser, t, location.pathname]);
  const partner = preview ? previewData?.partner : null;
  const name = session?.partner?.name ?? partner?.name ?? t('partner');
  const gifts = useMemo(() => offers.filter((offer) => offer.promo_code), [offers]);
  const issued = offers.reduce((n, offer) => n + (offer.issued ?? 0), 0); const redeemed = offers.reduce((n, offer) => n + (offer.redeemed ?? 0), 0); const ctr = issued ? Math.round(redeemed / issued * 100) : 0;
  const copy = async (code: string) => { try { await navigator.clipboard.writeText(code); toast(t('copied'), 'success'); } catch { toast(code, 'info'); } };
  const isUserProfile = !preview && Boolean(session?.user || session?.partner?.role === 'organizer');
  return <div className="app-main"><AppHeader cityId={cityId} preview={preview} /><main className="page-content partner-page">
    {session?.partner?.role === 'organizer' && !preview ? <Navigate to={`/${cityId}/admin`} replace /> : session?.partner?.role === 'staff' && !preview ? <section className="partner-section"><div className="partner-hero"><div className="partner-hero__copy"><span className="eyebrow">Рабочее место</span><h1>{session.partner.organizationName ?? 'Проверка промокодов'}</h1><p>Сотрудник: {session.partner.name}. Здесь доступна только проверка и погашение промокодов этого заведения.</p></div></div><CouponTools cityId={cityId} /></section> : busy ? <div className="partner-loading"><SkeletonLoader className="partner-avatar-skeleton" /><SkeletonLoader className="partner-title-skeleton" /><SkeletonLoader className="partner-card-skeleton" /></div> : isUserProfile ? <UserProfile cityId={cityId} name={session?.user?.name ?? session?.partner?.name ?? t('profile')} photoUrl={session?.user?.photoUrl ?? session?.partner?.photoUrl} offers={offers} /> : !session?.partner ? <Card><EmptyState icon={<Gift />} title={t('noAccess')} description={error || t('telegramOnly')} action={<Link to={preview ? '/preview/calendar' : `/${cityId}`}><Button>{t('calendar')}</Button></Link>} /></Card> : <>
      {error && <div className="inline-message inline-message--error" role="alert">{error}</div>}
      <motion.section className="partner-hero" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}><div className="partner-hero__copy"><span className="eyebrow">{t('partner')}</span><h1>{name}</h1><p>{partner?.description ?? t('giftsHint')}</p></div><Sparkles className="partner-hero__spark" aria-hidden="true" /></motion.section>
      <CouponTools cityId={cityId} />
      <section className="partner-section"><div className="section-heading"><div><span className="eyebrow">{t('myGifts')}</span><h2>{t('myGifts')}</h2><p>{t('giftsHint')}</p></div></div>
        {gifts.length ? <div className="partner-gift-list">{gifts.map((offer) => <Card className="partner-gift" key={offer.id}><div className="partner-gift__icon"><Gift size={20} /></div><div className="partner-gift__copy"><span>{t('day')} {String(offer.door).padStart(2, '0')}</span><h3>{offer.title}</h3><p>{offer.description}</p><button className="promo-code" onClick={() => void copy(offer.promo_code!)} aria-label={`${t('copyCode')}: ${offer.promo_code}`}><code>{offer.promo_code}</code><Copy size={15} /></button></div><Chip tone="success">{offer.active ? t('published') : t('draft')}</Chip></Card>)}</div> : <Card><EmptyState icon={<Gift />} title={t('noGifts')} description={t('noGiftsHint')} /></Card>}
      </section>
      <section className="partner-section"><div className="section-heading"><div><span className="eyebrow">{t('stats')}</span><h2>{t('stats')}</h2></div></div><div className="partner-metrics"><MetricCard label={t('openDays')} value={offers.length} icon={<Gift />} /><MetricCard label={t('activatedCodes')} value={redeemed} icon={<Check />} tone="mint" /><MetricCard label={t('ctr')} value={`${ctr}%`} icon={<Percent />} tone="warm" /></div></section>
      
    </>}
  </main><MobileNav cityId={cityId} preview={preview} /></div>;
}

function UserProfile({ cityId, name, photoUrl, offers }: { cityId: CityId; name: string; photoUrl?: string | null; offers: CalendarOffer[] }) {
  const t = useT();
  const received = offers.filter((offer) => offer.coupon);
  const redeemed = received.filter((offer) => offer.coupon?.status === 'redeemed');
  const opened = offers.filter((offer) => Date.now() >= Date.parse(offer.opens_at) || Boolean(offer.coupon)).length;
  return <div className="user-profile">
    <section className="user-profile__hero"><Avatar name={name} image={photoUrl} size="lg" /><div><span className="eyebrow">{cityId === 'rostov' ? 'Ростов-на-Дону' : 'Краснодар'}</span><h1>{name}</h1><p>{t('profile')} CHOKUDA</p></div></section>
    <section className="partner-section"><div className="section-heading"><div><span className="eyebrow">{t('stats')}</span><h2>{t('profile')}</h2></div></div><div className="partner-metrics"><MetricCard label={t('opened')} value={opened} icon={<Gift />} /><MetricCard label={t('activatedCodes')} value={received.length} icon={<Check />} tone="mint" /><MetricCard label={t('redeemed')} value={redeemed.length} icon={<Percent />} tone="warm" /></div></section>
    <section className="partner-section"><div className="section-heading"><div><span className="eyebrow">{t('myGifts')}</span><h2>{t('myGifts')}</h2></div></div>{received.length ? <div className="partner-gift-list">{received.map((offer) => <Card className="partner-gift" key={offer.id}><div className="partner-gift__icon"><Gift size={20} /></div><div className="partner-gift__copy"><span>{t('day')} {String(offer.door).padStart(2, '0')}</span><h3>{offer.title}</h3><p>{offer.partner_name ?? offer.description}</p>{offer.partner_description && <p>{offer.partner_description}</p>}{offer.partner_logo_url && <img className="partner-brand-logo" src={offer.partner_logo_url} alt={offer.partner_name ?? 'Логотип партнёра'} />}{offer.partner_address && <small>{offer.partner_address}</small>}{offer.partner_phone && <small>{offer.partner_phone}</small>}<div className="partner-brand-links">{offer.partner_website_url && <a href={offer.partner_website_url} target="_blank" rel="noreferrer">Сайт</a>}{offer.partner_social_url && <a href={offer.partner_social_url} target="_blank" rel="noreferrer">Соцсети</a>}{offer.partner_booking_url && <a href={offer.partner_booking_url} target="_blank" rel="noreferrer">Запись</a>}{(offer.action_url || offer.partner_booking_url || offer.partner_website_url) && <a className="partner-offer-action" href={offer.action_url || offer.partner_booking_url || offer.partner_website_url!} target="_blank" rel="noopener noreferrer">{offer.action_url ? (offer.action_label || 'Перейти к партнёру') : offer.partner_booking_url ? 'Записаться' : 'Перейти к партнёру'}</a>}</div></div><Chip tone={offer.coupon?.status === 'redeemed' ? 'success' : 'accent'}>{offer.coupon?.status === 'redeemed' ? t('redeemed') : t('active')}</Chip></Card>)}</div> : <Card><EmptyState icon={<Gift />} title={t('noGifts')} description={t('noGiftsHint')} /></Card>}</section>
    <Link to={`/${cityId}`}><Button>{t('calendar')}<ArrowUpRight size={16} /></Button></Link>
  </div>;
}

type CouponInspection = { valid: boolean; status: string; error?: string; offer?: { title: string; terms: string; partner: string | null } };
function CouponTools({ cityId }: { cityId: CityId }) {
  const t = useT(); const toast = useToast();
  const [code, setCode] = useState(''); const [inspection, setInspection] = useState<CouponInspection | null>(null); const [scanning, setScanning] = useState(false); const [busy, setBusy] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null); const scannerControls = useRef<{ stop: () => void } | null>(null);
  useEffect(() => {
    if (!scanning || !videoRef.current) return;
    let active = true;
    void import('@zxing/browser').then(async ({ BrowserQRCodeReader }) => {
      if (!active || !videoRef.current) return;
      const { selectPrimaryRearCamera } = await import('../lib/camera');
      const deviceId = await selectPrimaryRearCamera();
      if (!active || !videoRef.current) return;
      return new BrowserQRCodeReader().decodeFromVideoDevice(deviceId, videoRef.current, (result, _error, controls) => {
        scannerControls.current = controls;
        if (result && active) { setCode(result.getText()); setInspection(null); setScanning(false); }
      });
    }).catch(() => { if (active) toast(t('cameraUnavailable'), 'error'); setScanning(false); });
    return () => { active = false; scannerControls.current?.stop(); scannerControls.current = null; };
  }, [scanning, toast, t]);
  const inspect = async (event: React.FormEvent) => { event.preventDefault(); setBusy(true); setInspection(null); const normalized = code.trim(); try { const result = await api<CouponInspection>('/api/partner/coupons/inspect', cityId, { method: 'POST', body: JSON.stringify({ code: normalized }) }); setInspection(result); setCode(normalized); } catch (error) { toast((error as Error).message, 'error'); } finally { setBusy(false); } };
  const redeem = async () => { if (!code || !inspection?.valid) return; setBusy(true); try { await api('/api/partner/coupons/redeem', cityId, { method: 'POST', body: JSON.stringify({ code }) }); setInspection({ ...inspection, valid: false, status: 'redeemed' }); setCode(''); toast(t('couponMarkedRedeemed'), 'success'); } catch (error) { toast((error as Error).message, 'error'); } finally { setBusy(false); } };
  return <section className="partner-section coupon-tools"><div className="section-heading"><div><span className="eyebrow">{t('partnerAccount')}</span><h2>{t('redeemCoupon')}</h2><p>{t('scanGuestCoupon')}</p></div></div><Card className="coupon-tools__card"><div className="coupon-tools__actions"><Button variant="secondary" onClick={() => setScanning((value) => !value)}><ScanLine size={16} />{scanning ? t('stopCamera') : t('scanCode')}</Button></div>{scanning && <video className="coupon-tools__video" ref={videoRef} muted playsInline aria-label={t('redeemCoupon')} />}<form className="coupon-tools__form" onSubmit={(event) => void inspect(event)}><Input label={t('couponCode')} value={code} onChange={(event) => setCode(event.target.value.replace(/[^a-zA-Z0-9-]/g, ''))} placeholder={t('enterCouponCode')} /><Button type="submit" disabled={busy || !code.trim()}>{busy ? t('checking') : t('checkCode')}</Button></form>{inspection && <div className={`coupon-inspection ${inspection.valid ? 'is-valid' : 'is-used'}`} role="status"><strong>{inspection.valid ? t('codeIsValid') : inspection.status === 'redeemed' ? t('codeAlreadyRedeemed') : t('codeInvalid')}</strong>{inspection.offer && <><span>{inspection.offer.title}</span>{inspection.offer.partner && <small>{inspection.offer.partner}</small>}{inspection.offer.terms && <p>{inspection.offer.terms}</p>}</>}{inspection.valid && <Button onClick={() => void redeem()} disabled={busy}>{t('confirmRedemption')}</Button>}</div>}</Card></section>;
}

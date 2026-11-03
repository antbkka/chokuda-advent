import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowUpRight, Check, Copy, Gift, Mail, Percent, ScanLine, Sparkles } from 'lucide-react';
import { Link, Navigate } from 'react-router-dom';
import { AppHeader, MobileNav } from '../components/AppShell';
import { Avatar, Button, Card, Chip, EmptyState, Input, MetricCard, SkeletonLoader, useToast } from '../components/ui';
import { api, type CalendarOffer, type CityId, type UserSession } from '../lib/api';
import { useT } from '../lib/i18n';
import { useUiStore } from '../lib/store';
type PreviewPartner = { id: number; name: string; category?: string; description?: string; promo_code?: string; logo?: string | null; status?: string };

export default function PartnerPage({ cityId, preview = false, previewData }: { cityId: CityId; preview?: boolean; previewData?: { offers: CalendarOffer[]; partner: PreviewPartner } }) {
  const t = useT(); const toast = useToast(); const setUser = useUiStore((s) => s.setUser);
  const [session, setSession] = useState<UserSession | null>(null); const [offers, setOffers] = useState<CalendarOffer[]>([]); const [busy, setBusy] = useState(true); const [error, setError] = useState(''); const [contactUrl, setContactUrl] = useState<string | null>(null);
  useEffect(() => { let live = true; if (preview) { const person = previewData?.partner; setSession({ authenticated: true, kind: 'partner', partner: { id: person?.id ?? 0, name: person?.name ?? t('partner'), cityId, role: 'partner' } }); setUser({ id: person?.id ?? 0, name: person?.name ?? t('partner'), role: 'partner' }); setOffers(previewData?.offers ?? []); setBusy(false); return () => { live = false; }; }
    Promise.all([api<UserSession>('/api/auth/session', cityId), api<{ contactUrl: string | null }>(`/api/public/city/${cityId}`, cityId)]).then(async ([s, config]) => { if (!live) return; setSession(s); setContactUrl(config.contactUrl); if (s.partner) setUser({ id: s.partner.id, name: s.partner.name, role: s.partner.role }); if (s.partner?.role === 'partner') { const data = await api<CalendarOffer[]>('/api/partner/offers', cityId); if (live) setOffers(data); } }).catch((e: Error) => { if (live) setError(e.message); }).finally(() => { if (live) setBusy(false); }); return () => { live = false; }; }, [cityId, preview, setUser]);
  const partner = preview ? previewData?.partner : null;
  const name = session?.partner?.name ?? partner?.name ?? t('partner');
  const gifts = useMemo(() => offers.filter((offer) => offer.promo_code), [offers]);
  const issued = offers.reduce((n, offer) => n + (offer.issued ?? 0), 0); const redeemed = offers.reduce((n, offer) => n + (offer.redeemed ?? 0), 0); const ctr = issued ? Math.round(redeemed / issued * 100) : 0;
  const copy = async (code: string) => { try { await navigator.clipboard.writeText(code); toast(t('copied'), 'success'); } catch { toast(code, 'info'); } };
  if (!preview && session?.partner?.role === 'organizer') return <Navigate to={`/${cityId}/admin`} replace />;
  return <div className="app-main"><AppHeader cityId={cityId} preview={preview} /><main className="page-content partner-page">
    {busy ? <div className="partner-loading"><SkeletonLoader className="partner-avatar-skeleton" /><SkeletonLoader className="partner-title-skeleton" /><SkeletonLoader className="partner-card-skeleton" /></div> : !session?.partner ? <Card><EmptyState icon={<Gift />} title={t('noAccess')} description={t('telegramOnly')} action={<Link to={preview ? '/preview/calendar' : `/${cityId}`}><Button>{t('calendar')}</Button></Link>} /></Card> : <>
      {error && <div className="inline-message inline-message--error" role="alert">{error}</div>}
      <motion.section className="partner-hero" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}><Avatar name={name} image={partner?.logo} size="lg" /><div className="partner-hero__copy"><span className="eyebrow">{t('partner')}</span><h1>{name}</h1><p>{partner?.description ?? t('giftsHint')}</p><Chip tone={partner?.status === 'paused' ? 'warning' : 'success'}><span className="status-dot" />{partner?.status === 'paused' ? t('statusPaused') : t('statusActive')}</Chip></div><Sparkles className="partner-hero__spark" aria-hidden="true" /></motion.section>
      <section className="partner-section"><div className="section-heading"><div><span className="eyebrow">{t('myGifts')}</span><h2>{t('myGifts')}</h2><p>{t('giftsHint')}</p></div><Chip tone="accent">{gifts.length}</Chip></div>
        {gifts.length ? <div className="partner-gift-list">{gifts.map((offer) => <Card className="partner-gift" key={offer.id}><div className="partner-gift__icon"><Gift size={20} /></div><div className="partner-gift__copy"><span>{t('day')} {String(offer.door).padStart(2, '0')}</span><h3>{offer.title}</h3><p>{offer.description}</p><button className="promo-code" onClick={() => void copy(offer.promo_code!)} aria-label={`${t('copyCode')}: ${offer.promo_code}`}><code>{offer.promo_code}</code><Copy size={15} /></button></div><Chip tone="success">{offer.active ? t('published') : t('draft')}</Chip></Card>)}</div> : <Card><EmptyState icon={<Gift />} title={t('noGifts')} description={t('noGiftsHint')} /></Card>}
      </section>
      <section className="partner-section"><div className="section-heading"><div><span className="eyebrow">{t('stats')}</span><h2>{t('stats')}</h2></div></div><div className="partner-metrics"><MetricCard label={t('openDays')} value={offers.length} icon={<Gift />} /><MetricCard label={t('activatedCodes')} value={redeemed} icon={<Check />} tone="mint" /><MetricCard label={t('ctr')} value={`${ctr}%`} icon={<Percent />} tone="warm" /></div></section>
      <CouponTools cityId={cityId} />
      <Card className="partner-contact"><div><span className="eyebrow">{t('contact')}</span><h2>{t('contact')}</h2><p>{contactUrl ? name : t('connectedBotMissing')}</p></div>{contactUrl ? <a className="ui-button ui-button--secondary ui-button--md" href={contactUrl} target="_blank" rel="noreferrer">{t('contact')}<Mail size={16} /><ArrowUpRight size={15} /></a> : <Button variant="secondary" onClick={() => toast(t('connectedBotMissing'), 'info')}>{t('contact')}<Mail size={16} /></Button>}</Card>
    </>}
  </main><MobileNav cityId={cityId} preview={preview} /></div>;
}

type CouponInspection = { valid: boolean; status: string; error?: string; offer?: { title: string; terms: string; partner: string | null } };
function CouponTools({ cityId }: { cityId: CityId }) {
  const toast = useToast();
  const [code, setCode] = useState(''); const [inspection, setInspection] = useState<CouponInspection | null>(null); const [scanning, setScanning] = useState(false); const [busy, setBusy] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null); const scannerControls = useRef<{ stop: () => void } | null>(null);
  useEffect(() => {
    if (!scanning || !videoRef.current) return;
    let active = true;
    void import('@zxing/browser').then(({ BrowserQRCodeReader }) => {
      if (!active || !videoRef.current) return;
      return new BrowserQRCodeReader().decodeFromVideoDevice(undefined, videoRef.current, (result, _error, controls) => {
        scannerControls.current = controls;
        if (result && active) { setCode(result.getText()); setInspection(null); setScanning(false); }
      });
    }).catch(() => { if (active) toast('Camera unavailable. Enter the code manually.', 'error'); setScanning(false); });
    return () => { active = false; scannerControls.current?.stop(); scannerControls.current = null; };
  }, [scanning, toast]);
  const inspect = async (event: React.FormEvent) => { event.preventDefault(); setBusy(true); setInspection(null); const normalized = code.trim().split('/').filter(Boolean).at(-1) ?? ''; try { const result = await api<CouponInspection>('/api/partner/coupons/inspect', cityId, { method: 'POST', body: JSON.stringify({ code: normalized }) }); setInspection(result); setCode(normalized); } catch (error) { toast((error as Error).message, 'error'); } finally { setBusy(false); } };
  const redeem = async () => { if (!code || !inspection?.valid) return; setBusy(true); try { await api('/api/partner/coupons/redeem', cityId, { method: 'POST', body: JSON.stringify({ code }) }); setInspection({ ...inspection, valid: false, status: 'redeemed' }); toast('Coupon marked as redeemed', 'success'); } catch (error) { toast((error as Error).message, 'error'); } finally { setBusy(false); } };
  return <section className="partner-section coupon-tools"><div className="section-heading"><div><span className="eyebrow">Partner account</span><h2>Redeem a coupon</h2><p>Scan a guest QR code or enter the code manually.</p></div></div><Card className="coupon-tools__card"><div className="coupon-tools__actions"><Button variant="secondary" onClick={() => setScanning((value) => !value)}><ScanLine size={16} />{scanning ? 'Stop camera' : 'Scan QR code'}</Button></div>{scanning && <video className="coupon-tools__video" ref={videoRef} muted playsInline aria-label="Coupon QR scanner" />}<form className="coupon-tools__form" onSubmit={(event) => void inspect(event)}><Input label="Coupon code" value={code} onChange={(event) => setCode(event.target.value)} placeholder="Enter code from QR" /><Button type="submit" disabled={busy || !code.trim()}>{busy ? 'Checking?' : 'Check code'}</Button></form>{inspection && <div className={`coupon-inspection ${inspection.valid ? 'is-valid' : 'is-used'}`} role="status"><strong>{inspection.valid ? 'Code is valid' : inspection.status === 'redeemed' ? 'Code already redeemed' : 'Code is invalid'}</strong>{inspection.offer && <><span>{inspection.offer.title}</span>{inspection.offer.partner && <small>{inspection.offer.partner}</small>}{inspection.offer.terms && <p>{inspection.offer.terms}</p>}</>}{inspection.valid && <Button onClick={() => void redeem()} disabled={busy}>Confirm redemption</Button>}</div>}</Card></section>;
}

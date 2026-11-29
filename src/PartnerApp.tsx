import { useEffect, useRef, useState } from 'react';
import { selectPrimaryRearCamera } from './lib/camera';
import type { FormEvent } from 'react';
import { BrowserQRCodeReader } from '@zxing/browser';
import type { IScannerControls } from '@zxing/browser';
import './PartnerApp.css';

type Partner = { id: number; cityId: string; name: string; role: 'partner' | 'organizer'; isSuperadmin?: boolean };
type OfferRow = { id: number; door: number; title: string; description: string; terms: string; image_url: string | null; opens_at: string; expires_at: string | null; max_claims: number | null; partner_id: number | null; active: number; issued: number; redeemed: number | null };
type RedemptionRow = { code: string | null; offer_title: string; partner_name: string | null; redeemed_at: string; method: 'qr' | 'text' };
type PartnerOption = { id: number; name: string };
type PartnerProfile = { description: string; logo_url: string | null; address: string; phone: string; website_url: string | null; social_url: string | null; booking_url: string | null };
type StaffRow = { id: number; name: string; telegram_id: string | null; role: 'partner' | 'organizer'; isSuperadmin: boolean };
type Inspection = { valid: boolean; status: string; error?: string; offer?: { title: string; terms: string; partner: string | null } };
const telegramInitData = () => window.Telegram?.WebApp?.initData ?? '';
export default function PartnerApp({ cityId }: { cityId: string }) {
  const [partner, setPartner] = useState<Partner | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [username, setUsername] = useState(''); const [password, setPassword] = useState('');
  const [code, setCode] = useState(''); const [inspection, setInspection] = useState<Inspection | null>(null);
  const [offers, setOffers] = useState<OfferRow[]>([]); const [redemptions, setRedemptions] = useState<RedemptionRow[]>([]); const [partnerOptions, setPartnerOptions] = useState<PartnerOption[]>([]); const [staff, setStaff] = useState<StaffRow[]>([]); const [error, setError] = useState(''); const [message, setMessage] = useState('');
  const [scanning, setScanning] = useState(false);
  const [profile, setProfile] = useState<PartnerProfile>({ description: '', logo_url: null, address: '', phone: '', website_url: null, social_url: null, booking_url: null });
  const [profileSaved, setProfileSaved] = useState(false);

  const authFetch = async <T,>(url: string, init: RequestInit = {}) => {
    const response = await fetch(url, { ...init, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Advent-City': cityId, 'X-Telegram-Init-Data': telegramInitData(), ...init.headers } });
    const result = await response.json() as T & { error?: string };
    if (!response.ok) throw new Error(result.error || 'Запрос не выполнен.');
    return result;
  };

  useEffect(() => {
    fetch('/api/auth/session', { credentials: 'same-origin', headers: { 'X-Advent-City': cityId, 'X-Telegram-Init-Data': telegramInitData() } }).then((response) => response.json())
      .then((session: { kind?: string; partner?: Partner }) => {
        if (session.kind === 'partner' && session.partner) setPartner(session.partner);
      }).catch((cause: Error) => setError(cause.message)).finally(() => setAuthChecked(true));
  }, [cityId]);

  useEffect(() => {
    if (!partner) return;
    authFetch<OfferRow[]>('/api/partner/offers').then(setOffers).catch((cause: Error) => setError(cause.message));
    authFetch<RedemptionRow[]>('/api/partner/redemptions').then(setRedemptions).catch((cause: Error) => setError(cause.message));
    if (partner.role === 'partner') authFetch<PartnerProfile>('/api/partner/profile').then(setProfile).catch((cause: Error) => setError(cause.message));
    if (partner.role === 'organizer') {
      authFetch<PartnerOption[]>('/api/partner/partners').then(setPartnerOptions).catch((cause: Error) => setError(cause.message));
      authFetch<StaffRow[]>('/api/partner/staff').then(setStaff).catch((cause: Error) => setError(cause.message));
    }
  // Auth state changes only when the login session changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partner]);

  const login = async (event: React.FormEvent) => {
    event.preventDefault(); setError('');
    try {
      const response = await fetch('/api/partner/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Advent-City': cityId, 'X-Telegram-Init-Data': telegramInitData() }, body: JSON.stringify({ username, password, cityId }) });
      const result = await response.json() as { partner?: Partner; error?: string };
      if (!response.ok || !result.partner) throw new Error(result.error || 'Не удалось войти.');
      setPartner(result.partner);
    } catch (cause) { setError((cause as Error).message); }
  };

  const saveProfile = async (event: FormEvent) => {
    event.preventDefault(); setError(''); setProfileSaved(false);
    try { await authFetch('/api/partner/profile', { method: 'PATCH', body: JSON.stringify({ description: profile.description, logoUrl: profile.logo_url, address: profile.address, phone: profile.phone, websiteUrl: profile.website_url, socialUrl: profile.social_url, bookingUrl: profile.booking_url }) }); setProfileSaved(true); }
    catch (cause) { setError((cause as Error).message); }
  };

  const inspectCode = async (value: string) => {
    setError(''); setMessage(''); setInspection(null);
    const parts = value.trim().split('/').filter(Boolean); const normalized = parts[parts.length - 1] ?? '';
    try { const result = await authFetch<Inspection>('/api/partner/coupons/inspect', { method: 'POST', body: JSON.stringify({ code: normalized }) }); setCode(normalized); setInspection(result); }
    catch (cause) { setError((cause as Error).message); }
  };
  const inspect = (event: FormEvent) => { event.preventDefault(); void inspectCode(code); };
  const redeem = async () => {
    try { await authFetch('/api/partner/coupons/redeem', { method: 'POST', body: JSON.stringify({ code }) }); setMessage('Погашение успешно зарегистрировано.'); setInspection(null); setCode(''); const [nextOffers, nextRedemptions] = await Promise.all([authFetch<OfferRow[]>('/api/partner/offers'), authFetch<RedemptionRow[]>('/api/partner/redemptions')]); setOffers(nextOffers); setRedemptions(nextRedemptions); }
    catch (cause) { setError((cause as Error).message); }
  };

  if (!partner) return <main className="partner-page">{!authChecked ? <div className="partner-login">Открываем кабинет…</div> : <form className="partner-login" onSubmit={login}>
    <span className="section-kicker">{cityId === 'krasnodar' ? 'КРАСНОДАР' : 'РОСТОВ-НА-ДОНУ'}</span><h1>Кабинет команды</h1><p>Откройте этот раздел из городского бота в Telegram — сотрудник определяется автоматически по Telegram ID. Если для вашего аккаунта сохранён старый логин, можно войти по нему.</p>
    <label>Логин<input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" required /></label>
    <label>Пароль<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required /></label>
    {error && <div className="inline-alert" role="alert">{error}</div>}<button className="dialog-action">Войти</button>
  </form>}</main>;

  const logout = async () => { await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin', headers: { 'X-Advent-City': cityId } }); setPartner(null); setOffers([]); };
  const issuedCount = offers.reduce((sum, offer) => sum + (offer.issued || 0), 0);
  const redeemedCount = offers.reduce((sum, offer) => sum + (offer.redeemed || 0), 0);
  return <main className="partner-page"><header className="partner-header"><div><span className="section-kicker">{partner.role === 'organizer' ? 'ПАНЕЛЬ ОРГАНИЗАТОРА' : 'КАБИНЕТ ПАРТНЁРА'} · {cityId === 'krasnodar' ? 'КРАСНОДАР' : 'РОСТОВ'}</span><h1>{partner.name}</h1></div><button className="text-button" onClick={logout}>Выйти</button></header>
    <section className="dashboard-stats" aria-label="Показатели"><article><span>{partner.role === 'organizer' ? 'Предложений' : 'Ваших предложений'}</span><strong>{offers.length}</strong><small>{partner.role === 'organizer' ? `${partnerOptions.length} партнёров` : 'в календаре города'}</small></article><article><span>Получено купонов</span><strong>{issuedCount}</strong><small>гости открыли предложения</small></article><article><span>Подарков выдано</span><strong>{redeemedCount}</strong><small>успешно погашено</small></article></section>
    <section className="partner-panel"><h2>Проверка подарка</h2><p>Отсканируйте код гостя или введите его вручную.</p>
      <button className="scan-button" onClick={() => { setScanning((value) => !value); setError(''); }}>{scanning ? 'Остановить камеру' : 'Включить сканер QR'}</button>
      {scanning && <QrScanner onRead={(value) => { setScanning(false); setCode(value); void inspectCode(value); }} onError={setError} />}
      <form className="code-form" onSubmit={inspect}><label htmlFor="coupon-code">Код купона</label><div><input id="coupon-code" value={code} onChange={(event) => setCode(event.target.value)} placeholder="Вставьте код из QR" /><button>Проверить</button></div></form>
      {error && <div className="inline-alert" role="alert">{error}</div>}{message && <div className="inline-note" role="status">{message}</div>}
      {inspection && <div className={`inspection ${inspection.valid ? 'inspection--valid' : 'inspection--used'}`}><strong>{inspection.valid ? 'Код действителен' : inspection.status === 'expired' ? 'Срок действия закончился' : 'Код уже использован'}</strong><span>{inspection.offer?.title}</span>{inspection.offer?.partner && <small>{inspection.offer.partner}</small>}{inspection.offer?.terms && <p>{inspection.offer.terms}</p>}{inspection.valid && <button className="dialog-action" onClick={redeem}>Подтвердить выдачу</button>}</div>}
    </section>
    <section className="partner-panel redemption-history"><div className="panel-title-row"><div><span className="section-kicker">УЧЁТ ПОСЕЩЕНИЙ</span><h2>История погашений</h2></div><span className="panel-count">{redemptions.length} записей</span></div>
      {redemptions.length ? <div className="redemption-history-list">{redemptions.map((item, index) => <article className="redemption-history-row" key={`${item.code ?? 'coupon'}-${item.redeemed_at}-${index}`}><div><strong>{item.offer_title}</strong><small>{item.partner_name ?? 'Партнёр'} · {item.code ?? 'Купон'}</small></div><div className="redemption-history-meta"><strong>{new Date(item.redeemed_at.replace(' ', 'T') + (item.redeemed_at.endsWith('Z') ? '' : 'Z')).toLocaleString('ru-RU')}</strong><small>{item.method === 'qr' ? 'QR-код' : 'Ручной ввод'}</small></div></article>)}</div> : <p className="redemption-history-empty">Пока нет погашенных купонов. После первого использования здесь появятся дата, время и предложение.</p>}
    </section>
    {partner.role === 'organizer' ? <OrganizerPanel offers={offers} partners={partnerOptions} staff={staff} authFetch={authFetch} onReload={() => authFetch<OfferRow[]>('/api/partner/offers').then(setOffers).catch((cause) => setError(cause.message))} onPartnersReload={() => authFetch<PartnerOption[]>('/api/partner/partners').then(setPartnerOptions).catch((cause) => setError(cause.message))} onStaffReload={() => authFetch<StaffRow[]>('/api/partner/staff').then(setStaff).catch((cause) => setError(cause.message))} /> : <>
      <section className="partner-panel partner-profile-editor"><div className="panel-title-row"><div><span className="section-kicker">КАРТОЧКА В КАЛЕНДАРЕ</span><h2>Профиль бренда</h2></div></div><p>Эти данные будут видны участникам в карточках ваших предложений.</p><form onSubmit={(event) => void saveProfile(event)}>
        <label>Описание компании<textarea value={profile.description} maxLength={600} onChange={(event) => setProfile({ ...profile, description: event.target.value })} /></label>
        <label>Ссылка на логотип<input type="url" value={profile.logo_url ?? ''} onChange={(event) => setProfile({ ...profile, logo_url: event.target.value || null })} placeholder="https://…" /></label>
        <label>Адрес<input value={profile.address} onChange={(event) => setProfile({ ...profile, address: event.target.value })} /></label>
        <label>Телефон<input value={profile.phone} onChange={(event) => setProfile({ ...profile, phone: event.target.value })} /></label>
        <label>Сайт<input type="url" value={profile.website_url ?? ''} onChange={(event) => setProfile({ ...profile, website_url: event.target.value || null })} /></label>
        <label>Соцсети<input type="url" value={profile.social_url ?? ''} onChange={(event) => setProfile({ ...profile, social_url: event.target.value || null })} /></label>
        <label>Запись / бронирование<input type="url" value={profile.booking_url ?? ''} onChange={(event) => setProfile({ ...profile, booking_url: event.target.value || null })} /></label>
        {profileSaved && <div className="inline-note" role="status">Карточка бренда сохранена.</div>}<button className="dialog-action">Сохранить карточку</button>
      </form></section>
      <section className="partner-panel my-offers"><div className="panel-title-row"><div><span className="section-kicker">ВАШИ ПРЕДЛОЖЕНИЯ</span><h2>В календаре</h2></div><span className="panel-count">{offers.length} всего</span></div>{offers.length ? <div className="partner-offer-grid">{offers.map((offer) => <article className="partner-offer-card" key={offer.id}>{offer.image_url ? <img src={offer.image_url} alt="" /> : <div className="partner-offer-art" aria-hidden="true">✳</div>}<div><small>ОКОШКО {String(offer.door).padStart(2, '0')}</small><h3>{offer.title}</h3><p>{offer.description}</p><span>{offer.issued ?? 0} купонов · {offer.redeemed ?? 0} выдано</span></div></article>)}</div> : <p>Предложений пока нет. Когда организатор добавит ваше предложение в календарь, оно появится здесь.</p>}</section></>}
  </main>;
}

function QrScanner({ onRead, onError }: { onRead: (value: string) => void; onError: (message: string) => void }) {
  const video = useRef<HTMLVideoElement>(null); const controls = useRef<IScannerControls | null>(null);
  useEffect(() => {
    let active = true; const reader = new BrowserQRCodeReader();
    void selectPrimaryRearCamera().then((deviceId) => {
      if (!active || !video.current) return;
      return reader.decodeFromVideoDevice(deviceId, video.current, (result, error, scannerControls) => {
        controls.current = scannerControls;
        if (result && active) { active = false; onRead(result.getText()); }
        if (error && error.name !== 'NotFoundException' && active) onError('Не удалось прочитать код. Проверьте доступ к камере.');
      });
    }).catch(() => onError('Камера недоступна. Разрешите доступ или введите код вручную.'));
    return () => { active = false; controls.current?.stop(); };
  }, [onError, onRead]);
  return <video className="qr-video" ref={video} muted playsInline />;
}

function OrganizerPanel({ offers, partners, staff, authFetch, onReload, onPartnersReload, onStaffReload }: {
  offers: OfferRow[];
  partners: PartnerOption[];
  staff: StaffRow[];
  authFetch: <T,>(url: string, init?: RequestInit) => Promise<T>;
  onReload: () => void;
  onPartnersReload: () => void;
  onStaffReload: () => void;
}) {
  const [door, setDoor] = useState('1'); const [title, setTitle] = useState(''); const [description, setDescription] = useState('');
  const [terms, setTerms] = useState(''); const [opensAt, setOpensAt] = useState(''); const [expiresAt, setExpiresAt] = useState('');
  const [imageUrl, setImageUrl] = useState(''); const [partnerId, setPartnerId] = useState(''); const [maxClaims, setMaxClaims] = useState('');
  const [formError, setFormError] = useState(''); const [actionError, setActionError] = useState('');
  const createOffer = async (event: FormEvent) => {
    event.preventDefault(); setFormError('');
    try {
      await authFetch('/api/partner/offers', { method: 'POST', body: JSON.stringify({
        door: Number(door), title, description, terms, imageUrl: imageUrl || null,
        opensAt: new Date(opensAt).toISOString(), expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
        partnerId: partnerId ? Number(partnerId) : null, maxClaims: maxClaims ? Number(maxClaims) : null,
      }) });
      setTitle(''); setDescription(''); setTerms(''); setImageUrl(''); setMaxClaims(''); onReload();
    } catch (cause) { setFormError((cause as Error).message); }
  };
  const toggleOffer = async (offer: OfferRow) => {
    setActionError('');
    try { await authFetch(`/api/partner/offers/${offer.id}`, { method: 'PATCH', body: JSON.stringify({ active: !offer.active }) }); onReload(); }
    catch (cause) { setActionError((cause as Error).message); }
  };
  return <section className="partner-panel"><h2>Календарь и предложения</h2>
    {actionError && <div className="inline-alert" role="alert">{actionError}</div>}
    <div className="offer-list">{offers.map((offer) => <article className="offer-row" key={offer.id}>
      <div className="offer-row__info"><strong>Окошко {offer.door}: {offer.title}</strong><small>{offer.issued ?? 0} выдано · {offer.redeemed ?? 0} использовано{offer.max_claims ? ` · лимит ${offer.max_claims}` : ''}</small></div>
      <div className="offer-row__actions"><details className="offer-edit"><summary>Изменить</summary><EditOfferForm offer={offer} partners={partners} authFetch={authFetch} onSaved={onReload} /></details>
        <button className="text-button" onClick={() => void toggleOffer(offer)}>{offer.active ? 'Скрыть' : 'Показать'}</button></div>
    </article>)}</div>
    <details className="offer-editor"><summary>Добавить предложение</summary><form onSubmit={createOffer}>
      <label>Номер окошка<input type="number" min="1" max="25" value={door} onChange={(event) => setDoor(event.target.value)} required /></label>
      <label>Партнёр<select value={partnerId} onChange={(event) => setPartnerId(event.target.value)} required><option value="">Выберите партнёра</option>{partners.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label>Название<input value={title} onChange={(event) => setTitle(event.target.value)} required /></label>
      <label>Описание<textarea value={description} onChange={(event) => setDescription(event.target.value)} required /></label>
      <label>Условия<textarea value={terms} onChange={(event) => setTerms(event.target.value)} /></label>
      <label>Изображение<input type="url" placeholder="Ссылка на фото или логотип" value={imageUrl} onChange={(event) => setImageUrl(event.target.value)} /></label>
      <label>Открыть с<input type="datetime-local" value={opensAt} onChange={(event) => setOpensAt(event.target.value)} required /></label>
      <label>Действует до (необязательно)<input type="datetime-local" value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} /></label>
      <label>Сколько купонов доступно (пусто — без лимита)<input type="number" min="1" value={maxClaims} onChange={(event) => setMaxClaims(event.target.value)} /></label>
      {formError && <div className="inline-alert" role="alert">{formError}</div>}<button className="dialog-action">Сохранить предложение</button>
    </form></details>
    <StaffManagement staff={staff} authFetch={authFetch} onReload={() => { onStaffReload(); onPartnersReload(); }} />
  </section>;
}

function StaffManagement({ staff, authFetch, onReload }: { staff: StaffRow[]; authFetch: <T,>(url: string, init?: RequestInit) => Promise<T>; onReload: () => void }) {
  const [name, setName] = useState(''); const [telegramId, setTelegramId] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setError(''); setBusy(true);
    try { await authFetch('/api/partner/staff', { method: 'POST', body: JSON.stringify({ name, telegramId, role: 'partner' }) }); setName(''); setTelegramId(''); onReload(); }
    catch (cause) { setError((cause as Error).message); } finally { setBusy(false); }
  };
  const remove = async (member: StaffRow) => {
    if (!window.confirm(`Убрать доступ для «${member.name}»?`)) return;
    setError('');
    try { await authFetch(`/api/partner/staff/${member.id}`, { method: 'DELETE' }); onReload(); }
    catch (cause) { setError((cause as Error).message); }
  };
  return <div className="staff-workspace"><div className="panel-title-row"><div><span className="section-kicker">КОМАНДА ГОРОДА</span><h2>Доступы</h2></div><span className="panel-count">{staff.length} активных</span></div>
    <p className="staff-help">Добавьте человека по Telegram ID. Ему не нужны пароль и регистрация — достаточно открыть кабинет из бота этого города.</p>
    <div className="staff-list">{staff.map((member) => <article className="staff-row" key={member.id}><div className="staff-avatar">{member.name.slice(0, 1).toLocaleUpperCase('ru')}</div><div className="staff-person"><strong>{member.name}</strong><small>Telegram ID: {member.telegram_id || 'не привязан'} · {member.role === 'organizer' ? ('Главный администратор') : 'Партнёр'}</small></div>{!member.isSuperadmin && <button className="remove-staff" type="button" onClick={() => void remove(member)}>Убрать</button>}</article>)}</div>
    <form className="staff-add-form" onSubmit={submit}><h3>Добавить в команду</h3><label>Имя или название организации<input value={name} onChange={(event) => setName(event.target.value)} placeholder="Например, Кофейня Север" required /></label><label>Telegram ID<input inputMode="numeric" pattern="[0-9]{5,15}" value={telegramId} onChange={(event) => setTelegramId(event.target.value.replace(/\D/g, ''))} placeholder="Например, 123456789" required /></label><small>Человек может узнать свой ID командой <code>/id</code> у городского бота.</small>{error && <div className="inline-alert" role="alert">{error}</div>}<button className="dialog-action" disabled={busy}>{busy ? 'Добавляем…' : 'Добавить доступ'}</button></form>
  </div>;
}

function toDateInput(value: string | null) {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function EditOfferForm({ offer, partners, authFetch, onSaved }: {
  offer: OfferRow;
  partners: PartnerOption[];
  authFetch: <T,>(url: string, init?: RequestInit) => Promise<T>;
  onSaved: () => void;
}) {
  const [title, setTitle] = useState(offer.title); const [description, setDescription] = useState(offer.description);
  const [terms, setTerms] = useState(offer.terms); const [partnerId, setPartnerId] = useState(String(offer.partner_id ?? ''));
  const [imageUrl, setImageUrl] = useState(offer.image_url ?? ''); const [opensAt, setOpensAt] = useState(toDateInput(offer.opens_at));
  const [expiresAt, setExpiresAt] = useState(toDateInput(offer.expires_at)); const [maxClaims, setMaxClaims] = useState(String(offer.max_claims ?? ''));
  const [error, setError] = useState('');
  const save = async (event: FormEvent) => {
    event.preventDefault(); setError('');
    try {
      await authFetch(`/api/partner/offers/${offer.id}`, { method: 'PATCH', body: JSON.stringify({
        title, description, terms, partnerId: Number(partnerId), imageUrl: imageUrl || null,
        opensAt: new Date(opensAt).toISOString(), expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
        maxClaims: maxClaims ? Number(maxClaims) : null,
      }) });
      onSaved();
    } catch (cause) { setError((cause as Error).message); }
  };
  return <form className="edit-offer-form" onSubmit={save}>
    <label>Партнёр<select value={partnerId} onChange={(event) => setPartnerId(event.target.value)} required>{partners.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
    <label>Название<input value={title} onChange={(event) => setTitle(event.target.value)} required /></label>
    <label>Описание<textarea value={description} onChange={(event) => setDescription(event.target.value)} required /></label>
    <label>Условия<textarea value={terms} onChange={(event) => setTerms(event.target.value)} /></label>
    <label>Изображение<input type="url" value={imageUrl} onChange={(event) => setImageUrl(event.target.value)} /></label>
    <label>Открыть с<input type="datetime-local" value={opensAt} onChange={(event) => setOpensAt(event.target.value)} required /></label>
    <label>Действует до<input type="datetime-local" value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} /></label>
    <label>Лимит купонов<input type="number" min="1" value={maxClaims} onChange={(event) => setMaxClaims(event.target.value)} /></label>
    {error && <div className="inline-alert" role="alert">{error}</div>}<button className="dialog-action">Сохранить изменения</button>
  </form>;
}

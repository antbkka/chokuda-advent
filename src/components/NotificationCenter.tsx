import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Camera, Gift, Mail, X } from 'lucide-react';
import { api, type CityId } from '../lib/api';
import { isTelegramWebApp } from '../lib/telegram';
import { useUiStore } from '../lib/store';

type NotificationTarget = 'camera' | 'mail' | 'calendar' | 'admin-mail' | 'admin-photos';
type AppNotification = { id: number; type: string; title: string; message: string; target: NotificationTarget; created_at: string };
type NotificationPayload = { notifications: AppNotification[]; unread: number; unreadByTarget: { camera: number; mail: number } };

export function NotificationCenter({ cityId }: { cityId: CityId }) {
  const location = useLocation();
  const navigate = useNavigate();
  const setUnreadCounts = useUiStore((state) => state.setUnreadCounts);
  const [queue, setQueue] = useState<AppNotification[]>([]);
  const shown = useRef(new Set<number>());

  useEffect(() => { shown.current.clear(); setQueue([]); }, [cityId]);

  useEffect(() => {
    if (!isTelegramWebApp()) {
      setUnreadCounts({ camera: 0, mail: 0 });
      return;
    }
    let active = true;
    let polling = false;
    const poll = async () => {
      if (polling || document.visibilityState === 'hidden') return;
      polling = true;
      try {
        const payload = await api<NotificationPayload>('/api/notifications', cityId);
        if (!active) return;
        const adminSection = new URLSearchParams(location.search).get('section');
        const openTarget: NotificationTarget | null = /\/camera(?:\/|$)/.test(location.pathname)
          ? 'camera'
          : /\/holiday(?:\/|$)/.test(location.pathname) ? 'mail'
          : /\/admin(?:\/|$)/.test(location.pathname) && adminSection === 'holiday-mail' ? 'admin-mail'
          : /\/admin(?:\/|$)/.test(location.pathname) && adminSection === 'holiday-photos' ? 'admin-photos'
          : location.pathname === `/${cityId}` ? 'calendar' : null;
        const viewed = openTarget ? payload.notifications.filter((item) => item.target === openTarget) : [];
        let readCount = 0;
        if (viewed.length) {
          const results = await Promise.all(viewed.map(async (item) => {
            try { await api(`/api/notifications/${item.id}/read`, cityId, { method: 'POST' }); return item.id; }
            catch { return null; }
          }));
          if (!active) return;
          const readIds = results.filter((id): id is number => id !== null);
          readCount = readIds.length;
          readIds.forEach((id) => shown.current.add(id));
          const viewedIds = new Set(readIds);
          setQueue((current) => current.filter((item) => !viewedIds.has(item.id)));
        }
        setUnreadCounts({
          camera: Math.max(0, payload.unreadByTarget.camera - (openTarget === 'camera' ? readCount : 0)),
          mail: Math.max(0, payload.unreadByTarget.mail - (openTarget === 'mail' ? readCount : 0)),
        });
        const fresh = payload.notifications.filter((item) => item.target !== openTarget && !shown.current.has(item.id));
        if (fresh.length) {
          fresh.forEach((item) => shown.current.add(item.id));
          setQueue((current) => {
            const ids = new Set(current.map((item) => item.id));
            return [...current, ...fresh.filter((item) => !ids.has(item.id))];
          });
        }
      } catch (error) {
        // A user may still be completing the first Telegram auth handshake.
        if (import.meta.env.DEV) console.debug('Notifications are not available yet.', error);
      } finally { polling = false; }
    };
    // Notifications are non-critical for first paint; let the calendar render first.
    const initialTimer = window.setTimeout(() => void poll(), 5_000);
    const timer = window.setInterval(() => void poll(), 30_000);
    const onVisible = () => { if (document.visibilityState === 'visible') void poll(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { active = false; window.clearTimeout(initialTimer); window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [cityId, location.pathname, location.search, setUnreadCounts]);

  const current = queue[0];
  if (!current) return null;
  const dismiss = () => setQueue((items) => items.slice(1));
  const open = async () => {
    try {
      await api(`/api/notifications/${current.id}/read`, cityId, { method: 'POST' });
      const counts = useUiStore.getState().unreadCounts;
      if (current.target === 'camera' || current.target === 'mail') setUnreadCounts({ ...counts, [current.target]: Math.max(0, counts[current.target] - 1) });
    } catch (error) { console.warn('Could not mark notification as read.', error); }
    dismiss();
    if (current.target === 'admin-mail' || current.target === 'admin-photos') {
      navigate(`/${cityId}/admin?section=${current.target === 'admin-mail' ? 'holiday-mail' : 'holiday-photos'}`);
    } else if (current.target === 'calendar') {
      navigate(`/${cityId}`);
    } else {
      navigate(`/${cityId}/${current.target === 'mail' ? 'holiday' : 'camera'}`);
    }
  };
  const Icon = current.target === 'calendar' ? Gift : current.target === 'camera' || current.target === 'admin-photos' ? Camera : Mail;
  const targetLabel = current.target === 'calendar' ? 'календарь' : current.target === 'camera' ? 'камеру' : current.target === 'mail' ? 'почту' : 'модерацию';
  return <div className="notification-toast" role="dialog" aria-live="polite" aria-label="Новое уведомление">
    <div className="notification-toast__icon"><Icon size={19} /></div>
    <div className="notification-toast__copy"><strong>{current.title}</strong><span>{current.message}</span><button type="button" onClick={() => void open()}>Открыть {targetLabel}</button></div>
    <button type="button" className="notification-toast__close" onClick={dismiss} aria-label="Закрыть уведомление"><X size={17} /></button>
    {queue.length > 1 && <span className="notification-toast__count">+{queue.length - 1}</span>}
  </div>;
}

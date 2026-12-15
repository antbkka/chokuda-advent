import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { Camera, Image as ImageIcon, Mail, RefreshCw, X, Sparkles, Send, Clock3 } from 'lucide-react';
import { AppHeader, MobileNav } from '../components/AppShell';
import { api, errorText, type CityId } from '../lib/api';
import { CollagePages } from '../components/CollagePages';
import { downloadFileFromMiniApp, isTelegramWebApp } from '../lib/telegram';
import { requestCameraStream } from '../lib/camera';
import { useUiStore } from '../lib/store';
import { Button, Card, Chip, EmptyState, Switch, Textarea, useToast } from '../components/ui';

type Task = { id: number; door: number; type: 'wish' | 'photo'; title: string; description: string; max_photos: number };
type PhotoTaskSubmission = { task_id: number; status: 'pending' | 'accepted'; count: number };
type SentWish = { id: number; message: string; status: string; delivery_status: string; created_at: string; delivered_at: string | null };
type ReceivedWish = { source: 'participant' | 'editorial'; id: number; message: string; created_at: string | null };
type HolidayData = { photoTaskSubmissions: PhotoTaskSubmission[]; wishes: SentWish[]; receivedWishes?: ReceivedWish[]; wishesEnabled: boolean; collage: { id: number; url: string; status: string; created_at: string } | null };
type CameraDimensions = { width: number; height: number };

function cameraDiagnostic(error: unknown, stage: string): string {
  const name = error instanceof DOMException ? error.name : error instanceof Error ? error.name || 'Error' : 'UnknownError';
  const message = error instanceof Error ? error.message : String(error ?? 'Unknown error');
  const codes: Record<string, string> = { NotAllowedError: 'CAM-001', SecurityError: 'CAM-002', NotFoundError: 'CAM-003', NotReadableError: 'CAM-004', OverconstrainedError: 'CAM-005', AbortError: 'CAM-006', TypeError: 'CAM-007' };
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const telegram = (window as Window & { Telegram?: { WebApp?: { version?: string; platform?: string } } }).Telegram?.WebApp;
  const details: Record<string, string | boolean> = { code: codes[name] ?? 'CAM-000', error: name, stage, message: message.slice(0, 180), secureContext: window.isSecureContext, mediaDevices: Boolean(navigator.mediaDevices), getUserMedia: typeof navigator.mediaDevices?.getUserMedia === 'function', platform: nav.userAgentData?.platform || navigator.platform || 'unknown', userAgent: navigator.userAgent.slice(0, 180), telegramVersion: telegram?.version || 'unknown', telegramPlatform: telegram?.platform || 'unknown' };
  return Object.entries(details).map(([key, value]) => key + ': ' + value).join('\n');
}

export default function HolidayPage({ cityId, section = 'all' }: { cityId: CityId; section?: 'all' | 'camera' | 'mail' }) {
  const location = useLocation();
  const toast = useToast();
  const setUser = useUiStore((state) => state.setUser);
  const [data, setData] = useState<HolidayData | null>(null);
  const [photoTasks, setPhotoTasks] = useState<Task[]>([]);
  const [wishTasks, setWishTasks] = useState<Task[]>([]);
  const [wish, setWish] = useState('');
  const [selectedWishTaskId, setSelectedWishTaskId] = useState<number | null>(null);
  const [busy, setBusy] = useState(true);
  const [wishBusy, setWishBusy] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [selectedTask, setSelectedTask] = useState<Task | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [previewDimensions, setPreviewDimensions] = useState<CameraDimensions | null>(null);
  const [facing, setFacing] = useState<'user' | 'environment'>('environment');
  const [cameraError, setCameraError] = useState('');
  const [cameraDiagnosticText, setCameraDiagnosticText] = useState('');
  const [cameraReady, setCameraReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [collagePreview, setCollagePreview] = useState<{ previewUrl: string; pageCount: number } | null>(null);
  const [collageBusy, setCollageBusy] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const pendingCameraRequest = useRef<Promise<MediaStream> | null>(null);

  // iOS Telegram's WKWebView requires getUserMedia to be called directly
  // inside a user gesture. Calling it from useEffect loses that activation.
  const requestCameraFromGesture = (nextFacing: 'user' | 'environment') => {
    if (!navigator.mediaDevices?.getUserMedia) {
      pendingCameraRequest.current = Promise.reject(new Error('CAMERA_UNSUPPORTED'));
      return;
    }
    pendingCameraRequest.current = requestCameraStream(nextFacing);
  };

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  const load = useCallback(async () => {
    if (!isTelegramWebApp()) { setBusy(false); return; }
    try {
      const [holiday, calendar, session] = await Promise.all([
        api<HolidayData>('/api/holiday/me', cityId),
        api<{ holidayTasks?: Task[] }>(`/api/calendar/${cityId}`, cityId),
        api<{ user?: { id: number; name: string; photoUrl?: string | null }; partner?: { id: number; name: string; role: 'partner' | 'organizer'; photoUrl?: string | null } }>('/api/auth/session', cityId),
      ]);
      setData(holiday);
      const availableTasks = calendar.holidayTasks ?? [];
      setPhotoTasks(availableTasks.filter((task) => task.type === 'photo'));
      setWishTasks(availableTasks.filter((task) => task.type === 'wish'));
      if (session.user) setUser({ id: session.user.id, name: session.user.name, role: 'user', photoUrl: session.user.photoUrl });
      else if (session.partner) setUser({ id: session.partner.id, name: session.partner.name, role: session.partner.role, photoUrl: session.partner.photoUrl });
    } catch (error) { toast((error as Error).message, 'error'); }
    finally { setBusy(false); }
  }, [cityId, setUser, toast]);

  useEffect(() => { void load(); }, [load, location.pathname]);

  useEffect(() => {
    if (!cameraOpen || preview) { setCameraReady(false); stopCamera(); return; }
    let active = true;
    setCameraReady(false);
    setCameraError('');
    setCameraDiagnosticText('');
    let cameraStage = 'getUserMedia';

    const streamRequest = pendingCameraRequest.current;
    pendingCameraRequest.current = null;
    if (!streamRequest) {
      setCameraError('Нажмите «Открыть камеру» ещё раз, чтобы разрешить доступ к камере.');
      return () => { active = false; stopCamera(); };
    }

    void (async () => {
      try {
        const stream = await streamRequest;
        if (!active) { stream.getTracks().forEach((track) => track.stop()); return; }
        cameraStage = 'attach-video';
        streamRef.current = stream;
        const video = videoRef.current;
        if (!video) {
          setCameraError('Не удалось подготовить окно камеры. Закройте его и откройте снова.');
          return;
        }
        video.muted = true;
        video.defaultMuted = true;
        video.autoplay = true;
        video.playsInline = true;
        video.srcObject = stream;
        try {
          cameraStage = 'video-play';
          await video.play();
        } catch (error) {
          console.warn('Camera video play() was rejected.', error);
          if (active) {
            setCameraError('Камера открылась, но изображение не запустилось.');
            setCameraDiagnosticText(cameraDiagnostic(error, cameraStage));
          }
        }
      } catch (error) {
        if (active) {
          setCameraReady(false);
          const name = error instanceof DOMException ? error.name : '';
          const message = error instanceof Error && error.message === 'MAIN_CAMERA_NOT_IDENTIFIED'
            ? 'Не удалось надёжно определить основную камеру 1×. Съёмка на сверхширокоугольную камеру отключена. Проверьте разрешение камеры и попробуйте снова.'
            : error instanceof Error && error.message === 'MAIN_CAMERA_SELECTION_MISMATCH'
              ? 'Устройство выбрало не ту камеру. Снимок не будет сохранён. Попробуйте снова.'
              : name === 'NotAllowedError' || name === 'SecurityError'
                ? 'Telegram не получил разрешение на камеру. Закройте Mini App, снова откройте его и разрешите доступ.'
                : name === 'NotFoundError' || name === 'OverconstrainedError'
                  ? 'Не удалось найти выбранную камеру на устройстве.'
              : name === 'NotReadableError'
                ? 'Камера занята другим приложением. Закройте его и попробуйте снова.'
                : 'Не удалось запустить камеру. Закройте её и попробуйте снова.';
          const diagnostic = cameraDiagnostic(error, cameraStage);
          console.error('Camera initialization failed.', { name, error, diagnostic });
          setCameraError(message);
          setCameraDiagnosticText(diagnostic);
        }
      }
    })();
    return () => { active = false; stopCamera(); };
  }, [cameraOpen, facing, preview, stopCamera]);
  useEffect(() => {
    if (!cameraOpen) return;
    document.documentElement.classList.add('camera-open');
    document.body.classList.add('camera-open');
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setCameraOpen(false); setPreview(null); setPreviewDimensions(null); setSelectedTask(null); setCameraError(''); stopCamera();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.documentElement.classList.remove('camera-open');
      document.body.classList.remove('camera-open');
    };
  }, [cameraOpen, stopCamera]);

  useEffect(() => {
    if (!collagePreview) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setCollagePreview(null);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [collagePreview?.previewUrl]);

  const photoTaskSubmissions = useMemo(() => new Map((data?.photoTaskSubmissions ?? []).map((item) => [item.task_id, item])), [data?.photoTaskSubmissions]);

  const openCamera = (task: Task) => {
    stopCamera();
    requestCameraFromGesture('environment');
    setSelectedTask(task);
    setPreview(null);
    setPreviewDimensions(null);
    setFacing('environment');
    setCameraOpen(true);
  };

  const switchCamera = () => {
    const nextFacing = facing === 'environment' ? 'user' : 'environment';
    stopCamera();
    requestCameraFromGesture(nextFacing);
    setCameraReady(false);
    setCameraError('');
    setCameraDiagnosticText('');
    setFacing(nextFacing);
  };

  const retakePhoto = () => {
    requestCameraFromGesture(facing);
    setPreview(null);
    setPreviewDimensions(null);
    setCameraReady(false);
    setCameraError('');
  };

  const closeCamera = () => {
    setCameraOpen(false);
    setCameraReady(false);
    setPreview(null);
    setPreviewDimensions(null);
    setSelectedTask(null);
    setCameraError('');
    stopCamera();
  };

  const takePhoto = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) return;
    const canvas = document.createElement('canvas');
    // Preserve the camera's native detail up to 4K on the long edge; never upscale.
    const scale = Math.min(1, 3840 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) { setCameraError('Не удалось подготовить снимок. Попробуйте ещё раз.'); return; }
    // Keep the captured image in its natural orientation. The mirrored
    // selfie preview is a UI convention; it should not mirror the saved photo.
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    // Capture in JPEG for compatibility with iOS Telegram WebView and older browsers.
    // The upload endpoint converts the received image to WebP on the server.
    const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
    if (!dataUrl.startsWith('data:image/jpeg;base64,')) {
      setCameraError('Не удалось подготовить снимок в совместимом формате. Попробуйте ещё раз.');
      return;
    }
    if (dataUrl.length > 13 * 1024 * 1024) { setCameraError('Снимок получился слишком большим. Попробуй сделать фото ещё раз.'); return; }
    setPreview(dataUrl);
    setPreviewDimensions({ width: canvas.width, height: canvas.height });
    stopCamera();
  };

  const upload = async () => {
    if (!preview || !selectedTask || saving) return;
    setSaving(true);
    try {
      await api('/api/holiday/photos', cityId, {
        method: 'POST',
        body: JSON.stringify({ taskId: selectedTask.id, dataUrl: preview, width: previewDimensions?.width ?? 0, height: previewDimensions?.height ?? 0 }),
      });
      closeCamera();
      await load();
      toast('Фото сохранено.', 'success');
    } catch (error) { toast((error as Error).message, 'error'); }
    finally { setSaving(false); }
  };

  const openCollage = async () => {
    if (!data?.collage || collageBusy) return;
    setCollageBusy(true);
    try {
      const link = await api<{ url: string; pageCount?: number }>(`/api/holiday/collages/${data.collage.id}/download-link`, cityId);
      setCollagePreview({ previewUrl: link.url, pageCount: link.pageCount ?? 1 });
    } catch (error) {
      toast(errorText(error, 'Не удалось открыть коллаж. Попробуйте ещё раз.'), 'error');
    } finally {
      setCollageBusy(false);
    }
  };


  const sendWish = async () => {
    const task = wishTasks.find((item) => item.id === selectedWishTaskId);
    if (!task || wish.trim().length < 10 || wishBusy) return;
    setWishBusy(true);
    try {
      await api('/api/holiday/wishes', cityId, { method: 'POST', body: JSON.stringify({ taskId: task.id, message: wish.trim() }) });
      setWish('');
      setSelectedWishTaskId(null);
      toast('Пожелание отправлено на модерацию', 'success');
      await load();
    } catch (error) { toast((error as Error).message, 'error'); }
    finally { setWishBusy(false); }
  };

  const showMail = section !== 'camera';
  const showCamera = section !== 'mail';
  const openPreview = Boolean(preview);

  return <div className="app-main">
    <AppHeader cityId={cityId} />
    <main className={`page-content holiday-page ${section === 'mail' ? 'holiday-page--mail' : 'holiday-page--camera'}`}>
      <div className="section-heading holiday-heading">
        <div><span className="eyebrow">{cityId === 'rostov' ? 'Ростов-на-Дону' : 'Краснодар'}</span><h1>{showCamera && showMail ? 'Почта и кадры' : showCamera ? (cityId === 'krasnodar' ? 'Лови моменты декабря' : 'Камера') : 'Почта'}</h1><p>{showCamera && showMail ? 'Твои пожелания и декабрьские задания.' : showCamera ? (cityId === 'krasnodar' ? 'Фотографируй свои новогодние дни и собирай коллекцию снимков в стиле Polaroid.' : 'Фотозадания и камера — итоговый сюрприз в конце декабря.') : (cityId === 'krasnodar' ? 'Отправляй новогодние пожелания и получай тёплые послания от жителей своего города.' : 'Новогодние пожелания и тёплые сообщения твоего города.')}</p></div>
        {showCamera && <Chip tone="accent">Декабрь в кадре</Chip>}
      </div>

      {showMail && <section className="holiday-section holiday-mail-section">
        <Card className="holiday-card holiday-compose-card">
          <div className="holiday-card-heading"><span className="holiday-card-icon"><Mail size={18} /></span><div><h2>{cityId === 'krasnodar' ? 'Почта новогодних чудес 💌' : 'Почта новогодних чудес'}</h2><p>{cityId === 'krasnodar' ? 'Оставь доброе пожелание для другого участника адвента. После модерации оно появится в его почтовом ящике. А тебе тоже могут прийти анонимные послания от жителей Краснодара!' : 'Напиши тёплое пожелание — после модерации оно попадёт участнику твоего города.'}</p></div></div>
          <Switch checked={data?.wishesEnabled ?? true} onCheckedChange={(enabled) => { void api('/api/holiday/preferences', cityId, { method: 'PUT', body: JSON.stringify({ enabled }) }).then(() => { setData((current) => current ? { ...current, wishesEnabled: enabled } : current); }).catch((error) => toast((error as Error).message, 'error')); }} label="Получать анонимные пожелания" description={cityId === 'krasnodar' ? 'Можно отключить получение писем, но продолжать отправлять свои.' : 'Можно отключить получение писем, не отключая отправку своих пожеланий.'} />
          {wishTasks.length > 0 ? (
            <div className="holiday-task-list">
              {wishTasks.map((task) => (
                <Card key={task.id} className="holiday-task-card">
                  <div className="holiday-task-copy">
                    <Chip tone="accent">День {task.door}</Chip>
                    <h3>{task.title}</h3>
                    {task.description && <p>{task.description}</p>}
                  </div>
                  <Button onClick={() => { setSelectedWishTaskId(task.id); setWish(''); }}>
                    <Mail size={16} /> Написать пожелание
                  </Button>
                </Card>
              ))}
            </div>
          ) : (
            <div className="holiday-inline-empty"><Clock3 size={17} /><span>{cityId === 'krasnodar' ? 'Почтовое задание пока закрыто. Как только оно откроется, здесь появится возможность отправить своё пожелание.' : 'Почтовое задание пока закрыто. Когда оно откроется, здесь появится карточка задания.'}</span></div>
          )}
          {selectedWishTaskId !== null && wishTasks.some((task) => task.id === selectedWishTaskId) && (
            <div className="holiday-wish-editor">
              <Textarea value={wish} onChange={(event) => setWish(event.target.value)} maxLength={1000} placeholder="Напиши тёплое пожелание…" />
              <div className="holiday-compose-footer">
                <span>{wish.length}/1000</span>
                <div>
                  <Button variant="ghost" disabled={wishBusy} onClick={() => { setSelectedWishTaskId(null); setWish(''); }}>Отмена</Button>
                  <Button disabled={wish.trim().length < 10 || wishBusy} onClick={() => void sendWish()}>{wishBusy ? 'Отправляем…' : <><Send size={15} /> Отправить</>}</Button>
                </div>
              </div>
            </div>
          )}
        </Card>
        {(data?.receivedWishes?.length ?? 0) > 0 && <div className="holiday-section-block"><div className="holiday-section-title"><h2>Тебе написали</h2><Chip tone="accent">{data?.receivedWishes?.length}</Chip></div><div className="received-wishes">{data?.receivedWishes?.map((item) => <Card className="received-wish-card" key={`${item.source}-${item.id}`}><span className="holiday-card-icon"><Mail size={17} /></span><p>{item.message}</p><small>Анонимное пожелание · {item.created_at ? new Date(item.created_at).toLocaleDateString('ru-RU') : 'только что'}</small></Card>)}</div></div>}
        {(data?.wishes?.length ?? 0) > 0 && <div className="holiday-section-block"><div className="holiday-section-title"><h2>Мои отправленные пожелания</h2><span>{data?.wishes?.length}</span></div><div className="sent-wishes">{data?.wishes?.slice(0, 5).map((item) => <Card className="sent-wish-row" key={item.id}><p>{item.message}</p><Chip tone={item.status === 'delivered' ? 'success' : item.status === 'rejected' ? 'warning' : 'neutral'}>{item.status === 'delivered' ? 'Доставлено' : item.status === 'rejected' ? 'Не принято' : item.status === 'approved' ? 'Одобрено' : 'На модерации'}</Chip></Card>)}</div></div>}
      </section>}

      {showCamera && <>
        <section className="holiday-section holiday-tasks">
          <div className="holiday-section-title"><h2>Фотозадания</h2><span>{photoTasks.length}</span></div>
          {photoTasks.length ? <div className="holiday-task-list">{photoTasks.map((task) => {
            const submission = photoTaskSubmissions.get(task.id);
            const complete = Boolean(submission);
            return <Card key={task.id} className="holiday-task-card">
              <div className="holiday-task-copy"><Chip tone="accent">День {task.door}</Chip><h3>{task.title}</h3>{task.description && <p>{task.description}</p>}<span className="holiday-task-limit">{submission ? 'Фото сохранено' : 'Одно фото на задание'}</span></div>
              <Button disabled={complete || busy} onClick={() => openCamera(task)}><Camera size={17} /> {complete ? 'Задание выполнено' : 'Сделать фото'}</Button>
            </Card>;
          })}</div> : <Card className="holiday-empty-card"><EmptyState icon={<Camera />} title="Фотозадания пока закрыты" description="Открытые задания появятся здесь." /></Card>}
        </section>
        <section className="holiday-section holiday-album-section">
          <Card className="holiday-card holiday-album-card holiday-album-card--teaser">
            <div className="holiday-section-title"><div className="holiday-card-heading-inline"><Sparkles size={19} /><h2>{cityId === 'krasnodar' ? 'Твоя зима в кадре' : 'Твой декабрь в кадре'}</h2></div><Chip tone="accent">Сюрприз</Chip></div>
            <div className="holiday-album-empty"><ImageIcon size={36} /><div><strong>Каждый момент останется с нами</strong><span>Сейчас фотографии скрыты. Итоговый коллаж станет доступен в дату отправки.</span></div></div>
            {data?.collage?.status === 'ready' ? <button type="button" className="holiday-collage-card holiday-collage-card--ready" onClick={() => void openCollage()} disabled={collageBusy}><span className="holiday-collage-icon"><Sparkles size={17} /></span><span className="holiday-collage-copy"><strong>{cityId === 'krasnodar' ? 'Твоя зима в кадре готова!' : 'Твой декабрь в кадре готов!'}</strong><span>{cityId === 'krasnodar' ? 'Каждый снимок станет маленьким воспоминанием о зиме. Делись моментами, а мы сохраним их в особенном формате.' : 'Все сохранённые моменты собраны в твой новогодний коллаж.'}</span></span><Chip tone="success">{collageBusy ? 'Открываем…' : 'Посмотреть'}</Chip></button> : <div className="holiday-collage-card"><span className="holiday-collage-icon"><Sparkles size={17} /></span><div><strong>{cityId === 'krasnodar' ? 'Твоя зима в кадре' : 'Твой декабрь в кадре'}</strong><span>{cityId === 'krasnodar' ? 'Каждый снимок станет маленьким воспоминанием о зиме. Делись моментами, а мы сохраним их в особенном формате.' : data?.collage?.status === 'pending' ? 'Собираем твой итоговый коллаж.' : 'Итоговый коллаж станет подарком в дату отправки.'}</span></div><Chip tone="neutral">Сюрприз</Chip></div>}
          </Card>
        </section>
      </>}
      {busy && <div className="holiday-loading" aria-hidden="true"><span /><span /></div>}
    </main>
    {!cameraOpen && <MobileNav cityId={cityId} />}
    {collagePreview && createPortal(<div className="collage-viewer" role="dialog" aria-modal="true" aria-label="Твой декабрь в кадре" onClick={() => setCollagePreview(null)}>
      <div className="collage-viewer__panel" onClick={(event) => event.stopPropagation()}>
        <div className="collage-viewer__top"><strong>Твой декабрь в кадре</strong><button type="button" onClick={() => setCollagePreview(null)} aria-label="Закрыть коллаж"><X size={20} /></button></div>
        <div className="collage-viewer__image"><CollagePages url={collagePreview.previewUrl} pageCount={collagePreview.pageCount} title="Твой декабрь в кадре" /></div>
        <div className="collage-viewer__bottom"><Button onClick={async () => { try { await downloadFileFromMiniApp(collagePreview.previewUrl, 'CHOKUDA-december-collage.pdf'); } catch (error) { toast(errorText(error, 'Не удалось скачать PDF. Попробуйте ещё раз.'), 'error'); } }}>Скачать PDF</Button></div>
      </div>
    </div>, document.body)}
    {cameraOpen && createPortal(<div className={`camera-overlay ${openPreview ? 'camera-overlay--preview' : ''}`} role="dialog" aria-modal="true" aria-label="Камера CHOKUDA">
      <div className="camera-panel">
        <header className="camera-topbar"><button className="camera-close" type="button" onClick={closeCamera} aria-label="Закрыть камеру"><X /></button><div><span>День {selectedTask?.door}</span><strong>{selectedTask?.title ?? 'Твой кадр'}</strong></div><span className="camera-topbar__mark">CHOKUDA</span></header>
        <div className="camera-viewfinder">
          {preview ? <img className="camera-preview" src={preview} alt="Предпросмотр фотографии" /> : <><video ref={videoRef} className="camera-video" playsInline muted autoPlay onLoadedData={() => setCameraReady(true)} /><div className="camera-viewfinder__corners" aria-hidden="true"><i /><i /><i /><i /></div>{cameraError && <div className="camera-error" role="alert">{cameraError}{cameraDiagnosticText && <div className="camera-diagnostic"><pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{cameraDiagnosticText}</pre><Button type="button" variant="secondary" onClick={() => { if (!navigator.clipboard?.writeText) { toast('Буфер обмена недоступен. Выделите текст диагностики вручную.', 'error'); return; } void navigator.clipboard.writeText(cameraDiagnosticText).then(() => toast('Диагностика скопирована.', 'success')).catch(() => toast('Не удалось скопировать. Выделите текст диагностики вручную.', 'error')); }}>Скопировать код ошибки</Button></div>}</div>}</>}
        </div>
        <footer className="camera-controls">
          {preview ? <><p>Так выглядит твой кадр?</p><div className="camera-actions"><Button variant="secondary" onClick={retakePhoto} disabled={saving}><RefreshCw size={16} /> Переснять</Button><Button onClick={() => void upload()} disabled={saving}>{saving ? 'Сохраняем…' : 'Сохранить фото'}</Button></div></> : <><div className="camera-options"><Button variant="secondary" onClick={switchCamera}><RefreshCw size={15} /> {facing === 'environment' ? 'Перевернуть' : 'Основная камера'}</Button></div><button type="button" className="camera-shutter" onClick={takePhoto} disabled={Boolean(cameraError) || !cameraReady} aria-label="Сделать снимок"><span /></button><small>{cameraReady ? 'Снимок сохранится и войдёт в итоговый коллаж' : cameraError || 'Подключаем камеру…'}</small></>}
        </footer>
      </div>
    </div>, document.body)}
  </div>;
}
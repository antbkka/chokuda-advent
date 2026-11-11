import { useEffect, useState } from 'react';
import { ImageOff, Loader2 } from 'lucide-react';

/**
 * Renders a collage PDF as page images. Telegram WebViews (especially on
 * Android) have no built-in PDF viewer, so an <iframe src="…pdf"> shows an
 * empty white box. The server exposes every PDF page as JPEG via `?page=N`
 * on the same short-lived signed link, so the preview works everywhere.
 */
export function CollagePages({ url, pageCount, title }: { url: string; pageCount: number; title: string }) {
  const pages = Math.max(1, pageCount);
  return <div className="collage-pages" aria-label={title}>
    {Array.from({ length: pages }, (_, index) => <CollagePage key={`${url}-${index}`} src={`${url}${url.includes('?') ? '&' : '?'}page=${index + 1}`} label={`${title}, страница ${index + 1} из ${pages}`} />)}
    {pages > 1 && <p className="collage-pages__hint">Страниц в PDF: {pages}. Прокрутите, чтобы посмотреть все.</p>}
  </div>;
}

function CollagePage({ src, label }: { src: string; label: string }) {
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  useEffect(() => { setState('loading'); }, [src]);
  return <figure className={`collage-page collage-page--${state}`}>
    {state === 'loading' && <span className="collage-page__status"><Loader2 className="collage-page__spinner" size={22} aria-hidden="true" />Загружаем страницу…</span>}
    {state === 'error' && <span className="collage-page__status"><ImageOff size={22} aria-hidden="true" />Не удалось загрузить страницу. Закройте предпросмотр и откройте его снова.</span>}
    <img src={src} alt={label} loading="lazy" decoding="async" onLoad={() => setState('ready')} onError={() => setState('error')} />
  </figure>;
}

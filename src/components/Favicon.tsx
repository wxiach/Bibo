import { useEffect, useRef, useState } from 'react';
import { faviconSrc } from '@/lib/bookmarks';
import { detectIconTone, getCachedIconTone, type IconTone } from '@/lib/iconTone';
import { cn } from '@/lib/cn';

export function Favicon({
  url,
  fallbackText,
  iconUrl,
  className,
}: {
  url: string;
  fallbackText: string;
  iconUrl?: string;
  className?: string;
}) {
  const browserSrc = faviconSrc(url);
  const [preferDirect, setPreferDirect] = useState(Boolean(iconUrl));
  const [failed, setFailed] = useState(false);
  const src = preferDirect && iconUrl ? iconUrl : browserSrc;
  const imgRef = useRef<HTMLImageElement>(null);
  const [tone, setTone] = useState<IconTone>(() => getCachedIconTone(src) || 'normal');
  const ch = (fallbackText || '?').trim().slice(0, 1).toUpperCase() || '?';

  useEffect(() => {
    setPreferDirect(Boolean(iconUrl));
    setFailed(false);
  }, [iconUrl, url]);

  useEffect(() => {
    const cached = getCachedIconTone(src);
    if (cached) {
      setTone(cached);
      return;
    }

    // Memory-cached images can already be complete on mount without firing onLoad.
    const el = imgRef.current;
    if (el && el.complete && el.naturalWidth > 0) {
      setTone(detectIconTone(el, src));
    } else {
      setTone('normal');
    }
  }, [src]);

  if (!src || failed) {
    return (
      <span
        aria-hidden="true"
        className={cn(
          'shrink-0 inline-flex items-center justify-center rounded-xs bg-subtle text-ink3 font-mono font-semibold select-none',
          className,
        )}
      >
        {ch}
      </span>
    );
  }

  const handleImgError = () => {
    if (preferDirect && browserSrc) {
      setPreferDirect(false);
    } else {
      setFailed(true);
    }
  };

  // Keep padding on the outer span so inverting dark-mono icons does not invert the backing chip.
  return (
    <span
      className={cn(
        'shrink-0 inline-flex items-center justify-center rounded-xs bg-ico-bg select-none overflow-hidden',
        tone === 'dark-color' && 'dark:bg-ico-bg-light',
        className,
      )}
    >
      <img
        ref={imgRef}
        src={src}
        alt=""
        draggable={false}
        loading="lazy"
        decoding="async"
        onError={handleImgError}
        onLoad={(e) => setTone(detectIconTone(e.currentTarget, src))}
        className={cn(
          'w-full h-full object-contain',
          tone === 'dark-mono' && 'dark:invert dark:brightness-95',
        )}
      />
    </span>
  );
}

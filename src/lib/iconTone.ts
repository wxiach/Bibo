export type IconTone = 'normal' | 'dark-mono' | 'dark-color';

const toneCache = new Map<string, IconTone>();
let sharedCanvas: HTMLCanvasElement | null = null;

export function classifyIconPixels(data: Uint8ClampedArray): IconTone {
  let visibleCount = 0;
  let lumSum = 0;
  let chromaSum = 0;
  let brightCount = 0;

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a <= 48) continue;

    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);

    visibleCount += 1;
    lumSum += lum;
    chromaSum += chroma;
    if (lum >= 175) brightCount += 1;
  }

  if (visibleCount === 0) return 'normal';

  const avgLum = lumSum / visibleCount;
  const avgChroma = chromaSum / visibleCount;
  const brightRatio = brightCount / visibleCount;

  // Icons with clear bright regions (such as white glyphs on dark tiles) are already legible in dark mode.
  if (avgLum >= 82 || brightRatio >= 0.08) return 'normal';

  return avgChroma < 26 ? 'dark-mono' : 'dark-color';
}

export function getCachedIconTone(cacheKey: string): IconTone | undefined {
  return toneCache.get(cacheKey);
}

export function clearIconToneCache(): void {
  toneCache.clear();
}

export function detectIconTone(img: HTMLImageElement, cacheKey: string): IconTone {
  const cached = toneCache.get(cacheKey);
  if (cached) return cached;

  if (typeof document === 'undefined' || !img.naturalWidth || !img.naturalHeight) {
    return 'normal';
  }

  try {
    if (!sharedCanvas) {
      sharedCanvas = document.createElement('canvas');
      sharedCanvas.width = 16;
      sharedCanvas.height = 16;
    }

    const ctx = sharedCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return 'normal';

    ctx.clearRect(0, 0, 16, 16);
    ctx.drawImage(img, 0, 0, 16, 16);
    const { data } = ctx.getImageData(0, 0, 16, 16);
    const tone = classifyIconPixels(data);
    toneCache.set(cacheKey, tone);
    return tone;
  } catch {
    // If the browser taints canvas reads for internal _favicon URLs, fall back to a light backing chip.
    toneCache.set(cacheKey, 'dark-color');
    return 'dark-color';
  }
}

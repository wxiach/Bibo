import type { BatchRenameInput } from './ai.ts';
import {
  contextKeyForUrl,
  isIconRefreshFresh,
  saveBookmarkContextsPatch,
  type BookmarkContextMap,
} from './bookmarkContextStore.ts';
import { faviconSrc, isHttpUrl } from './bookmarks.ts';
import { t } from './i18n.ts';
import { clearIconToneCache } from './iconTone.ts';

const MISSING_ICON_PROBE_URL = 'https://__bibo_missing_icon_probe__.invalid/';
const UNSAFE_REFRESH_PATH_RE =
  /\/(?:logout|signout|logoff|sign-out|log-out|delete|remove)\b|[?&](?:action|op|cmd)=(?:logout|signout|delete|remove)\b/i;

export function isSafeUrlForIconRefresh(rawUrl: string): boolean {
  if (!isHttpUrl(rawUrl)) return false;
  return !UNSAFE_REFRESH_PATH_RE.test(rawUrl);
}

export function pixelsEqual(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function sampleFaviconPixels(imgUrl: string): Promise<Uint8ClampedArray | null> {
  if (!imgUrl || typeof document === 'undefined' || typeof Image === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const finish = (val: Uint8ClampedArray | null) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    const timer = setTimeout(() => finish(null), 1500);
    img.onload = () => {
      clearTimeout(timer);
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 16;
        canvas.height = 16;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx || !img.naturalWidth || !img.naturalHeight) {
          finish(null);
          return;
        }
        ctx.clearRect(0, 0, 16, 16);
        ctx.drawImage(img, 0, 0, 16, 16);
        finish(ctx.getImageData(0, 0, 16, 16).data);
      } catch {
        finish(null);
      }
    };
    img.onerror = () => {
      clearTimeout(timer);
      finish(null);
    };
    img.src = imgUrl;
  });
}

async function detectMissingFaviconUrls(
  urls: ReadonlyArray<string>,
  signal?: AbortSignal,
): Promise<string[]> {
  const probeUrl = faviconSrc(MISSING_ICON_PROBE_URL);
  if (!probeUrl) return [];
  const probePixels = await sampleFaviconPixels(probeUrl);
  if (!probePixels || signal?.aborted) return [];

  const missing: string[] = [];
  const chunkSize = 8;
  for (let i = 0; i < urls.length; i += chunkSize) {
    if (signal?.aborted) break;
    const slice = urls.slice(i, i + chunkSize);
    const results = await Promise.all(
      slice.map(async (url) => {
        const px = await sampleFaviconPixels(faviconSrc(url));
        return { url, isMissing: !px || pixelsEqual(px, probePixels) };
      }),
    );
    for (const r of results) {
      if (r.isMissing) missing.push(r.url);
    }
  }
  return missing;
}

export async function refreshSingleUrlInBackgroundTab(
  url: string,
  timeoutMs = 5500,
  signal?: AbortSignal,
): Promise<boolean> {
  if (
    signal?.aborted ||
    typeof chrome === 'undefined' ||
    !chrome.tabs?.create ||
    !chrome.tabs?.remove ||
    !chrome.tabs?.onUpdated
  ) {
    return false;
  }

  let tabId: number | undefined;
  try {
    const tab = await chrome.tabs.create({ url, active: false });
    tabId = tab.id;
    if (typeof tabId !== 'number') return false;
    if (signal?.aborted) return false;

    const targetTabId = tabId;
    await new Promise<void>((resolve) => {
      let done = false;
      let settleTimer: ReturnType<typeof setTimeout> | null = null;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(hardTimer);
        if (settleTimer) clearTimeout(settleTimer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        signal?.removeEventListener('abort', finish);
        resolve();
      };

      const scheduleFinish = (delayMs: number) => {
        if (settleTimer) return;
        settleTimer = setTimeout(finish, delayMs);
      };

      const onUpdated = (id: number, changeInfo: { status?: string; favIconUrl?: string }) => {
        if (id !== targetTabId) return;
        if (changeInfo.favIconUrl) {
          scheduleFinish(350);
        } else if (changeInfo.status === 'complete') {
          scheduleFinish(500);
        }
      };

      const hardTimer = setTimeout(finish, timeoutMs);
      chrome.tabs.onUpdated.addListener(onUpdated);
      signal?.addEventListener('abort', finish, { once: true });
    });
    return !signal?.aborted;
  } catch {
    return false;
  } finally {
    if (typeof tabId === 'number') {
      try {
        await chrome.tabs.remove(tabId);
      } catch {}
    }
  }
}

export async function refreshMissingIconsForStage1(params: {
  items: ReadonlyArray<BatchRenameInput>;
  dupDropIds: Set<string>;
  contexts: BookmarkContextMap;
  signal: AbortSignal;
  onStageText: (text: string) => void;
  concurrency?: number;
  maxPerRun?: number;
  perTabTimeoutMs?: number;
}): Promise<BookmarkContextMap> {
  const {
    items,
    dupDropIds,
    contexts,
    signal,
    onStageText,
    concurrency = 2,
    maxPerRun = 20,
    perTabTimeoutMs = 5500,
  } = params;

  if (
    signal.aborted ||
    typeof chrome === 'undefined' ||
    !chrome.tabs?.create ||
    !chrome.tabs?.remove ||
    !chrome.tabs?.onUpdated
  ) {
    return contexts;
  }

  const candidates: string[] = [];
  const seenKeys = new Set<string>();
  for (const it of items) {
    if (dupDropIds.has(it.id) || !isSafeUrlForIconRefresh(it.url)) continue;
    const key = contextKeyForUrl(it.url);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    if (!isIconRefreshFresh(contexts[key])) {
      candidates.push(it.url);
    }
  }

  if (candidates.length === 0) return contexts;
  const missingUrls = (await detectMissingFaviconUrls(candidates, signal)).slice(0, maxPerRun);
  if (missingUrls.length === 0 || signal.aborted) return contexts;

  onStageText(t('organizeStageRefreshIcons', [0, missingUrls.length]));
  const attemptedUrls: string[] = [];
  let cursor = 0;
  let completed = 0;

  const worker = async () => {
    while (cursor < missingUrls.length) {
      if (signal.aborted) return;
      const idx = cursor;
      cursor += 1;
      const url = missingUrls[idx];
      const ran = await refreshSingleUrlInBackgroundTab(url, perTabTimeoutMs, signal);
      if (ran) attemptedUrls.push(url);
      completed += 1;
      if (!signal.aborted) {
        onStageText(t('organizeStageRefreshIcons', [completed, missingUrls.length]));
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, missingUrls.length) }, () => worker()),
  );

  clearIconToneCache();
  if (attemptedUrls.length === 0) return contexts;

  const now = Date.now();
  return saveBookmarkContextsPatch(
    attemptedUrls.map((url) => ({
      url,
      patch: { iconCheckedAt: now },
    })),
  );
}

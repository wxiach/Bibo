const PUBLIC_META_ORIGINS = ['https://*/*', 'http://*/*'] as const;

const MAX_HTML_BYTES = 256 * 1024;
const MAX_EXCERPT_CHARS = 800;
const FETCH_TIMEOUT_MS = 4500;

const LOGIN_OR_CHALLENGE_TITLE_RE =
  /^(?:sign\s*in|log\s*in|login|just\s+a\s+moment|attention\s+required|access\s+denied|403\s+forbidden|404\s+not\s+found|verify\s+you\s+are\s+human|请登录|登录|安全验证|访问受限)$/i;

export interface FetchedPageMeta {
  rawTitle?: string;
  description?: string;
  h1?: string;
  excerpt?: string;
  iconUrl?: string;
}

export function isPrivateOrInternalHost(rawUrl: string): boolean {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    return true;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return true;

  const host = u.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  if (!host.includes('.')) return true;

  // Reject IPv4 private, loopback, link-local, and raw IP literals (common for company intranets/UAT boxes).
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return true;
  if (host.startsWith('[') || host.includes(':')) return true;

  return false;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : '';
    });
}

function cleanSnippet(raw: string, maxLen: number): string {
  return decodeHtmlEntities(raw.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function extractMetaAttr(html: string, attrName: string, attrValue: string): string {
  const tagRe = /<meta\b[^>]*>/gi;
  let m: RegExpExecArray | null = tagRe.exec(html);
  while (m) {
    const tag = m[0];
    const keyMatch = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
    const foundVal = (keyMatch?.[1] || keyMatch?.[2] || keyMatch?.[3] || '').trim().toLowerCase();
    if (foundVal === attrValue.toLowerCase()) {
      const contentMatch = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
      const val = contentMatch?.[1] ?? contentMatch?.[2] ?? contentMatch?.[3] ?? '';
      const cleaned = cleanSnippet(val, 260);
      if (cleaned) return cleaned;
    }
    m = tagRe.exec(html);
  }
  return '';
}

function stripBlockTags(html: string, tags: ReadonlyArray<string>): string {
  let out = html.replace(/<!--[\s\S]*?-->/g, ' ');
  for (const tag of tags) {
    out = out.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, 'gi'), ' ');
  }
  return out;
}

function extractBodyExcerpt(html: string): string {
  const bodyMatch = /<body\b[^>]*>([\s\S]*?)(?:<\/body>|$)/i.exec(html);
  const rawBody = bodyMatch ? bodyMatch[1] : html.replace(/<head\b[^>]*>[\s\S]*?<\/head>/i, '');
  if (!rawBody) return '';

  const baseClean = stripBlockTags(rawBody, [
    'script',
    'style',
    'noscript',
    'svg',
    'template',
    'iframe',
    'footer',
  ]);

  // Prefer semantic <main> or <article> content when it has enough text.
  const mainMatch = /<(?:main|article)\b[^>]*>([\s\S]*?)<\/(?:main|article)>/i.exec(baseClean);
  if (mainMatch?.[1]) {
    const mainText = cleanSnippet(stripBlockTags(mainMatch[1], ['nav', 'aside']), MAX_EXCERPT_CHARS);
    if (mainText.length >= 120) return mainText;
  }

  const noChromeText = cleanSnippet(
    stripBlockTags(baseClean, ['nav', 'header', 'aside']),
    MAX_EXCERPT_CHARS,
  );
  if (noChromeText.length >= 120) return noChromeText;

  return cleanSnippet(baseClean, MAX_EXCERPT_CHARS);
}

function extractIconUrl(html: string, baseUrl?: string): string {
  if (!baseUrl) return '';
  let origin = '';
  try {
    const u = new URL(baseUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    origin = u.origin;
  } catch {
    return '';
  }

  const linkRe = /<link\b[^>]*>/gi;
  let m: RegExpExecArray | null = linkRe.exec(html);
  let fallbackApple = '';
  while (m) {
    const tag = m[0];
    const relMatch = /\brel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const rel = (relMatch?.[1] || relMatch?.[2] || relMatch?.[3] || '').toLowerCase();
    if (rel.includes('icon')) {
      const hrefMatch = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
      const rawHref = (hrefMatch?.[1] || hrefMatch?.[2] || hrefMatch?.[3] || '').trim();
      if (rawHref && !rawHref.startsWith('data:')) {
        try {
          const resolved = new URL(rawHref, baseUrl);
          if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
            if (!rel.includes('apple-touch-icon')) return resolved.href;
            if (!fallbackApple) fallbackApple = resolved.href;
          }
        } catch {}
      }
    }
    m = linkRe.exec(html);
  }
  return fallbackApple || `${origin}/favicon.ico`;
}

export function parseHtmlMetadata(html: string, baseUrl?: string): FetchedPageMeta | null {
  if (!html) return null;

  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const titleText = titleMatch?.[1] ? cleanSnippet(titleMatch[1], 140) : '';
  const ogTitle = extractMetaAttr(html, 'property', 'og:title');
  const rawTitle = titleText || ogTitle;

  if (rawTitle && LOGIN_OR_CHALLENGE_TITLE_RE.test(rawTitle)) {
    return null;
  }

  const description =
    extractMetaAttr(html, 'name', 'description') ||
    extractMetaAttr(html, 'property', 'og:description') ||
    extractMetaAttr(html, 'name', 'twitter:description');

  const h1Match = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
  const h1 = h1Match?.[1] ? cleanSnippet(h1Match[1], 140) : '';
  const excerpt = extractBodyExcerpt(html);
  const iconUrl = extractIconUrl(html, baseUrl);

  if (!rawTitle && !description && !h1 && !excerpt) return null;
  return {
    ...(rawTitle ? { rawTitle } : {}),
    ...(description ? { description } : {}),
    ...(h1 ? { h1 } : {}),
    ...(excerpt ? { excerpt } : {}),
    ...(iconUrl ? { iconUrl } : {}),
  };
}

export async function hasPublicMetaPermission(): Promise<boolean> {
  if (typeof chrome === 'undefined' || !chrome.permissions?.contains) return false;
  try {
    return await chrome.permissions.contains({ origins: [...PUBLIC_META_ORIGINS] });
  } catch {
    return false;
  }
}

export async function requestPublicMetaPermissionWithError(): Promise<{
  granted: boolean;
  error?: string;
}> {
  if (typeof chrome === 'undefined' || !chrome.permissions?.request) {
    return { granted: false, error: 'Permissions API unavailable' };
  }
  try {
    // Call permissions.request directly without a prior await so the browser user gesture is preserved.
    const granted = await chrome.permissions.request({ origins: [...PUBLIC_META_ORIGINS] });
    return { granted: Boolean(granted) };
  } catch (err) {
    return {
      granted: false,
      error: err instanceof Error ? err.message : String(err || 'Permission request failed'),
    };
  }
}

export async function requestPublicMetaPermission(): Promise<boolean> {
  const res = await requestPublicMetaPermissionWithError();
  return res.granted;
}

async function readHeadChunk(res: Response): Promise<string> {
  if (!res.body?.getReader) {
    return (await res.text()).slice(0, MAX_HTML_BYTES);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let totalBytes = 0;
  let text = '';
  try {
    while (totalBytes < MAX_HTML_BYTES) {
      const { value, done } = await reader.read();
      if (done || !value) break;
      totalBytes += value.byteLength;
      text += decoder.decode(value, { stream: true });
      if (/<\/body>/i.test(text)) break;
    }
    text += decoder.decode();
  } finally {
    try {
      await reader.cancel();
    } catch {}
  }
  return text;
}

export async function fetchPublicPageMeta(
  url: string,
  signal?: AbortSignal,
): Promise<FetchedPageMeta | null> {
  if (isPrivateOrInternalHost(url)) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer);
      return null;
    }
    signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    const res = await fetch(url, {
      method: 'GET',
      credentials: 'omit',
      redirect: 'follow',
      signal: controller.signal,
      headers: { Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1' },
    });
    if (!res.ok) return null;
    if (res.url && isPrivateOrInternalHost(res.url)) {
      try {
        await res.body?.cancel();
      } catch {}
      return null;
    }
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (contentType && !contentType.includes('text/html') && !contentType.includes('xhtml')) {
      try {
        await res.body?.cancel();
      } catch {}
      return null;
    }
    const html = await readHeadChunk(res);
    return parseHtmlMetadata(html, res.url || url);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

export async function fetchPublicMetasBatch(params: {
  urls: ReadonlyArray<string>;
  concurrency?: number;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}): Promise<Map<string, FetchedPageMeta>> {
  const { urls, signal, onProgress } = params;
  const uniqueUrls = [...new Set(urls.filter((u) => !isPrivateOrInternalHost(u)))];
  const results = new Map<string, FetchedPageMeta>();
  if (uniqueUrls.length === 0) return results;

  const concurrency = Math.max(1, Math.min(8, params.concurrency ?? 6));
  let cursor = 0;
  let completed = 0;
  onProgress?.(0, uniqueUrls.length);

  const worker = async () => {
    while (cursor < uniqueUrls.length) {
      if (signal?.aborted) return;
      const idx = cursor;
      cursor += 1;
      const url = uniqueUrls[idx];
      const meta = await fetchPublicPageMeta(url, signal);
      if (meta) results.set(url, meta);
      completed += 1;
      if (!signal?.aborted) onProgress?.(completed, uniqueUrls.length);
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, uniqueUrls.length) }, () => worker()),
  );
  return results;
}

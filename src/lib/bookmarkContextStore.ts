import type { AuditFolderSummary, BatchRenameInput, BatchRenameSuggestion } from './ai.ts';
import { normalizeUrlForDedup } from './urlRules.ts';

export const BOOKMARK_CONTEXT_STORAGE_KEY = 'bibo_bookmark_context_v1';
const LEGACY_BOOKMARK_CONTEXT_STORAGE_KEY = 'puffin_bookmark_context_v1';
const MAX_STORED_CONTEXTS = 2000;
const FETCH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const FAILED_FETCH_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const ICON_CHECK_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface StoredBookmarkContext {
  url?: string;
  rawTitle?: string;
  h1?: string;
  description?: string;
  excerpt?: string;
  summary?: string;
  iconUrl?: string;
  source: 'tab' | 'fetch';
  capturedAt: number;
  fetchFailed?: boolean;
  bodyChecked?: boolean;
  iconCheckedAt?: number;
}

export type BookmarkContextPatch = Partial<StoredBookmarkContext> & {
  source?: 'tab' | 'fetch';
  clearRawExcerpt?: boolean;
};

export type BookmarkContextMap = Record<string, StoredBookmarkContext>;

function cleanText(raw: unknown, maxLen: number): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const s = raw.replace(/\s+/g, ' ').trim().slice(0, maxLen);
  return s || undefined;
}

function hasStorageLocal(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    Boolean(chrome.storage?.local?.get) &&
    Boolean(chrome.storage?.local?.set)
  );
}

export function contextKeyForUrl(url: string): string {
  return normalizeUrlForDedup(url);
}

export function isContextFreshForFetch(entry: StoredBookmarkContext | undefined, now = Date.now()): boolean {
  if (!entry) return false;
  // Tab captures come from the live rendered page (including logged-in/intranet pages); never overwrite with unauthenticated fetch.
  if (entry.source === 'tab') return true;
  if (entry.fetchFailed) return now - entry.capturedAt < FAILED_FETCH_TTL_MS;
  // Entries with an AI-distilled summary or completed body check stay fresh for 30 days.
  if (!entry.summary && !entry.excerpt && !entry.bodyChecked) return false;
  return now - entry.capturedAt < FETCH_TTL_MS;
}

export function isIconRefreshFresh(entry: StoredBookmarkContext | undefined, now = Date.now()): boolean {
  if (!entry?.iconCheckedAt) return false;
  return now - entry.iconCheckedAt < ICON_CHECK_TTL_MS;
}

export function countRichBookmarkContexts(map: BookmarkContextMap): number {
  let count = 0;
  for (const entry of Object.values(map)) {
    if (
      !entry.fetchFailed &&
      (entry.summary || entry.rawTitle || entry.description || entry.h1 || entry.excerpt)
    ) {
      count += 1;
    }
  }
  return count;
}

export function mergeBookmarkContextEntry(
  prev: StoredBookmarkContext | undefined,
  patch: BookmarkContextPatch,
  now = Date.now(),
): StoredBookmarkContext {
  const incomingIsTab = patch.source === 'tab';
  const prevIsTab = prev?.source === 'tab';

  // Keep richer tab-captured page text when an unauthenticated fetch arrives later.
  const useIncomingText = !prevIsTab || incomingIsTab;
  const url = cleanText(patch.url, 600) || prev?.url;
  const rawTitle = useIncomingText
    ? cleanText(patch.rawTitle, 140) || prev?.rawTitle
    : prev?.rawTitle || cleanText(patch.rawTitle, 140);
  const h1 = useIncomingText
    ? cleanText(patch.h1, 140) || prev?.h1
    : prev?.h1 || cleanText(patch.h1, 140);
  const description = useIncomingText
    ? cleanText(patch.description, 260) || prev?.description
    : prev?.description || cleanText(patch.description, 260);
  const incomingSummary = cleanText(patch.summary, 360);
  const incomingExcerpt = cleanText(patch.excerpt, 800);
  // When a live tab supplies fresh rendered text without a new summary, drop any stale fetch-only summary so AI re-summarizes from real DOM text.
  const invalidateStaleSummary = Boolean(incomingIsTab && incomingExcerpt && !incomingSummary && !prevIsTab);
  const summary = incomingSummary || (invalidateStaleSummary ? undefined : prev?.summary);
  const iconUrl = cleanText(patch.iconUrl, 400) || prev?.iconUrl;
  const rawExcerpt = useIncomingText
    ? incomingExcerpt || prev?.excerpt
    : prev?.excerpt || incomingExcerpt;
  // Drop bulky raw scraped HTML once a distilled summary has been saved.
  const excerpt = patch.clearRawExcerpt && summary ? undefined : rawExcerpt;

  const source: 'tab' | 'fetch' = prevIsTab || incomingIsTab ? 'tab' : 'fetch';
  const hasRichText = Boolean(summary || rawTitle || h1 || description || excerpt);
  const fetchFailed =
    !hasRichText &&
    !incomingIsTab &&
    !prevIsTab &&
    Boolean(patch.fetchFailed ?? prev?.fetchFailed);
  const bodyChecked = Boolean(summary || excerpt || patch.bodyChecked || prev?.bodyChecked);
  const iconCheckedAt =
    typeof patch.iconCheckedAt === 'number'
      ? Math.max(patch.iconCheckedAt, prev?.iconCheckedAt || 0)
      : prev?.iconCheckedAt;

  // Preserve capturedAt when a patch only records an icon refresh so content/failure TTLs are not extended.
  const hasContentUpdate = Boolean(
    patch.capturedAt !== undefined ||
    incomingIsTab ||
    patch.rawTitle !== undefined ||
    patch.h1 !== undefined ||
    patch.description !== undefined ||
    patch.excerpt !== undefined ||
    patch.summary !== undefined ||
    patch.fetchFailed !== undefined ||
    patch.bodyChecked !== undefined,
  );
  const capturedAt = patch.capturedAt ?? (prev && !hasContentUpdate ? prev.capturedAt : now);

  return {
    ...(url ? { url } : {}),
    ...(rawTitle ? { rawTitle } : {}),
    ...(h1 ? { h1 } : {}),
    ...(description ? { description } : {}),
    ...(excerpt ? { excerpt } : {}),
    ...(summary ? { summary } : {}),
    ...(iconUrl ? { iconUrl } : {}),
    ...(fetchFailed ? { fetchFailed: true } : {}),
    ...(bodyChecked ? { bodyChecked: true } : {}),
    ...(iconCheckedAt ? { iconCheckedAt } : {}),
    source,
    capturedAt,
  };
}

function pruneContextMap(map: BookmarkContextMap): BookmarkContextMap {
  const entries = Object.entries(map);
  if (entries.length <= MAX_STORED_CONTEXTS) return map;
  entries.sort((a, b) => (b[1].capturedAt || 0) - (a[1].capturedAt || 0));
  return Object.fromEntries(entries.slice(0, MAX_STORED_CONTEXTS));
}

// Serialize storage read-modify-write mutations so concurrent batches never clobber earlier summaries.
let storageWriteQueue: Promise<unknown> = Promise.resolve();

function enqueueStorageWrite<T>(task: () => Promise<T>): Promise<T> {
  const run = storageWriteQueue.then(task, task);
  storageWriteQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export async function loadBookmarkContexts(): Promise<BookmarkContextMap> {
  if (!hasStorageLocal()) return {};
  try {
    const res = await chrome.storage.local.get([
      BOOKMARK_CONTEXT_STORAGE_KEY,
      LEGACY_BOOKMARK_CONTEXT_STORAGE_KEY,
    ]);
    const raw = res?.[BOOKMARK_CONTEXT_STORAGE_KEY];
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      return raw as BookmarkContextMap;
    }
    const legacy = res?.[LEGACY_BOOKMARK_CONTEXT_STORAGE_KEY];
    if (legacy && typeof legacy === 'object' && !Array.isArray(legacy)) {
      const migrated = legacy as BookmarkContextMap;
      try {
        await chrome.storage.local.set({ [BOOKMARK_CONTEXT_STORAGE_KEY]: migrated });
        if (typeof chrome.storage.local.remove === 'function') {
          await chrome.storage.local.remove(LEGACY_BOOKMARK_CONTEXT_STORAGE_KEY);
        }
      } catch {}
      return migrated;
    }
    return {};
  } catch {
    return {};
  }
}

export function saveBookmarkContextsPatch(
  patches: ReadonlyArray<{
    url: string;
    patch: BookmarkContextPatch;
  }>,
): Promise<BookmarkContextMap> {
  return enqueueStorageWrite(async () => {
    const current = await loadBookmarkContexts();
    if (patches.length === 0) return current;

    const now = Date.now();
    const next: BookmarkContextMap = { ...current };
    let mutated = false;

    for (const item of patches) {
      const key = contextKeyForUrl(item.url);
      if (!key) continue;
      next[key] = mergeBookmarkContextEntry(next[key], { url: item.url, ...item.patch }, now);
      mutated = true;
    }

    if (!mutated) return current;
    const pruned = pruneContextMap(next);

    if (hasStorageLocal()) {
      try {
        await chrome.storage.local.set({ [BOOKMARK_CONTEXT_STORAGE_KEY]: pruned });
      } catch {}
    }
    return pruned;
  });
}

export function updateBookmarkContextSummary(
  key: string,
  rawSummary: string,
): Promise<BookmarkContextMap> {
  return enqueueStorageWrite(async () => {
    const current = await loadBookmarkContexts();
    const prev = current[key];
    if (!prev) return current;
    const summary = cleanText(rawSummary, 360);
    const nextEntry: StoredBookmarkContext = {
      ...prev,
      ...(summary ? { summary, bodyChecked: true } : {}),
      capturedAt: Date.now(),
    };
    if (!summary) delete nextEntry.summary;
    else {
      delete nextEntry.excerpt;
      delete nextEntry.fetchFailed;
    }
    const next: BookmarkContextMap = { ...current, [key]: nextEntry };
    if (hasStorageLocal()) {
      try {
        await chrome.storage.local.set({ [BOOKMARK_CONTEXT_STORAGE_KEY]: next });
      } catch {}
    }
    return next;
  });
}

export async function persistBatchSummaries(
  batch: ReadonlyArray<BatchRenameSuggestion>,
): Promise<void> {
  const patches = batch
    .filter((row) => Boolean(row.url && row.summary?.trim()))
    .map((row) => ({
      url: row.url,
      patch: { summary: row.summary!.trim(), clearRawExcerpt: true, bodyChecked: true },
    }));
  if (patches.length > 0) {
    await saveBookmarkContextsPatch(patches);
  }
}

export function deleteBookmarkContextKey(key: string): Promise<BookmarkContextMap> {
  return enqueueStorageWrite(async () => {
    const current = await loadBookmarkContexts();
    if (!(key in current)) return current;
    const next: BookmarkContextMap = { ...current };
    delete next[key];
    if (hasStorageLocal()) {
      try {
        await chrome.storage.local.set({ [BOOKMARK_CONTEXT_STORAGE_KEY]: next });
      } catch {}
    }
    return next;
  });
}

export function clearBookmarkContexts(): Promise<void> {
  return enqueueStorageWrite(async () => {
    if (!hasStorageLocal()) return;
    try {
      await chrome.storage.local.set({ [BOOKMARK_CONTEXT_STORAGE_KEY]: {} });
      if (typeof chrome.storage.local.remove === 'function') {
        await chrome.storage.local.remove(LEGACY_BOOKMARK_CONTEXT_STORAGE_KEY);
      }
    } catch {}
  });
}

function normalizeForChurnCheck(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\s·\-—–_|/\\:：,，.。()（）[\]【】]+/g, '')
    .trim();
}

export function shouldSuppressTitleChurn(
  originalTitle: string,
  candidateTitle: string,
): boolean {
  const orig = originalTitle.trim();
  const next = candidateTitle.trim();
  if (!next || orig === next) return true;
  if (normalizeForChurnCheck(orig) === normalizeForChurnCheck(next)) return true;

  // Never strip the purpose suffix from an already well-formed "Name · purpose" title.
  const dotParts = orig.split(/\s*·\s*/);
  if (dotParts.length >= 2) {
    const baseName = dotParts[0].trim();
    if (baseName && normalizeForChurnCheck(next) === normalizeForChurnCheck(baseName)) {
      return true;
    }
  }

  const hasObviousNoise =
    /^\(\d+\)\s*/.test(orig) ||
    /\s[-—|_]\s.+/.test(orig) ||
    /(?:^|\s)(?:首页|主页|登录|home|login|sign\s*in)$/i.test(orig);

  // Do not artificially truncate a clean, noise-free title into a shorter substring.
  if (
    !hasObviousNoise &&
    orig.length <= 42 &&
    next.length < orig.length &&
    normalizeForChurnCheck(orig).includes(normalizeForChurnCheck(next))
  ) {
    return true;
  }

  return false;
}

export function attachContextToAuditFolders(
  auditFolders: AuditFolderSummary[],
  contexts: BookmarkContextMap,
): AuditFolderSummary[] {
  return auditFolders.map((f) => ({
    ...f,
    samples: f.samples.map((s) => {
      const ctx = s.url ? contexts[contextKeyForUrl(s.url)] : undefined;
      const summaryText =
        s.description ||
        ctx?.summary ||
        [ctx?.description, ctx?.excerpt ? ctx.excerpt.slice(0, 180) : ''].filter(Boolean).join(' | ');
      return {
        ...s,
        ...(summaryText ? { description: summaryText.slice(0, 260) } : {}),
      };
    }),
  }));
}

export function attachContextToItems(
  items: BatchRenameInput[],
  contexts: BookmarkContextMap,
): BatchRenameInput[] {
  return items.map((it) => {
    const ctx = contexts[contextKeyForUrl(it.url)];
    if (!ctx) return it;
    if (ctx.summary) {
      return {
        ...it,
        ...(ctx.rawTitle ? { rawTitle: ctx.rawTitle } : {}),
        summary: ctx.summary,
      };
    }
    return {
      ...it,
      ...(ctx.rawTitle ? { rawTitle: ctx.rawTitle } : {}),
      ...(ctx.h1 ? { h1: ctx.h1 } : {}),
      ...(ctx.description ? { description: ctx.description } : {}),
      ...(ctx.excerpt ? { excerpt: ctx.excerpt } : {}),
    };
  });
}

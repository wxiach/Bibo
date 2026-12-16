import { callModelJson, toCleanId } from './aiClient.ts';
import { shouldSuppressTitleChurn } from './bookmarkContextStore.ts';
import { isChineseLocale, t } from './i18n.ts';
import type { PageContext } from './pageContext.ts';
import type { AiConfig, FlatFolder } from './types.ts';

export { shouldSuppressTitleChurn };

export {
  MODEL_OPTIONS,
  MODEL_ORIGIN,
  hasModelPermission,
  isAiReady,
  parseJsonLoose,
  requestModelPermission,
  testModelConnection,
} from './aiClient.ts';
export {
  auditFolderStructure,
  validateFolderAuditSuggestions,
  type AuditFolderSummary,
  type FolderAuditActionType,
  type FolderAuditSuggestion,
} from './aiAudit.ts';

export interface BookmarkAiSuggestion {
  folderId: string;
  title: string;
  summary?: string;
}

export async function suggestBookmarkWithAi(params: {
  ai: AiConfig;
  url: string;
  rawTitle: string;
  folders: FlatFolder[];
  pageContext?: PageContext;
  signal?: AbortSignal;
}): Promise<BookmarkAiSuggestion> {
  const { ai, url, rawTitle, folders, pageContext, signal } = params;
  const folderLines = folders
    .filter((f) => !f.isRoot)
    .map((f) => `${f.id}|${f.pathLabel}`)
    .join('\n');

  const purposeLang = isChineseLocale() ? 'Simplified Chinese' : 'English';
  const systemPrompt = [
    'You are a browser bookmark assistant. Using the page title, URL, page excerpt, and existing folder list, return strictly valid JSON:',
    '{"folderId":"existing folder ID","title":"clear bookmark title expressing full purpose","summary":"factual 2-3 sentence summary (80-160 chars) covering page type, core purpose/sections, domain, and real usage"}',
    'Rules:',
    '1. Pick the best matching folderId from the provided list (prefer specific subfolders; place articles or posts in a reading-list folder if one exists).',
    '2. Clarity and full purpose take priority over brevity—NEVER artificially shorten or abbreviate a title just to make it look shorter. Remove ONLY pure noise (unread counts, SEO marketing slogans, duplicate brand aliases like "A | B", redundant "Home/Login" labels, and repeated platform suffixes) without inventing facts. When page excerpt contradicts promotional SEO text in title/description, trust the actual page excerpt.',
    '3. Keep full meaningful nouns, document topics, project/repo namespaces, and environment or module tags intact. When the page is a specific folder, workspace, or view inside a web app/cloud drive (shown by breadcrumbs, headings, or item list in excerpt), include that specific folder/topic name (e.g., "Site · Folder/Topic") instead of generic app names.',
    `4. Express the website's purpose clearly: whenever the core name alone is not immediately self-explanatory (codenames, repos, niche/AI tools, communities, or internal systems) and the page info clearly explains its purpose, format it as "Name · clear purpose" in ${purposeLang}. Skip "· purpose" only for universally obvious portals (e.g., YouTube, Gmail) or titles that already state their full purpose.`,
    `5. summary: write a factual 2-3 sentence summary (80-160 chars in ${purposeLang}) covering page type (console/repo/docs/forum/article/tool), main purpose and key sections/features, domain/ecosystem, and real usage positioning based on actual excerpt content rather than SEO hype; return "" if page info is insufficient.`,
  ].join('\n');

  const userLines = [`Original title: ${rawTitle}`, `URL: ${url}`];
  if (pageContext?.h1) userLines.push(`Page heading: ${pageContext.h1}`);
  if (pageContext?.description) userLines.push(`Description: ${pageContext.description}`);
  if (pageContext?.excerpt) userLines.push(`Excerpt: ${pageContext.excerpt}`);
  userLines.push('Available folders (ID|Path):', folderLines || '(no subfolders)');

  const { data } = await callModelJson<{
    folderId?: string | number;
    title?: string;
    summary?: string;
  }>(
    ai,
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userLines.join('\n') },
    ],
    { maxTokens: 420, timeoutMs: 9500, signal },
  );

  const validIds = new Set(folders.map((f) => f.id));
  const rawFid = toCleanId(data.folderId);
  const folderId = rawFid && validIds.has(rawFid) ? rawFid : '';
  const title = typeof data.title === 'string' ? data.title.trim().slice(0, 80) : '';
  const summary = typeof data.summary === 'string' ? data.summary.trim().slice(0, 360) : '';

  return { folderId, title, ...(summary ? { summary } : {}) };
}

export interface BatchRenameInput {
  id: string;
  title: string;
  url: string;
  folderId: string;
  folderPath: string;
  rawTitle?: string;
  h1?: string;
  description?: string;
  excerpt?: string;
  summary?: string;
}

export interface BatchRenameSuggestion {
  id: string;
  url: string;
  originalFolderId: string;
  originalFolderPath: string;
  suggestedFolderId: string;
  suggestedFolderPath: string;
  folderChanged: boolean;
  originalTitle: string;
  suggestedTitle: string;
  titleChanged: boolean;
  reason: string;
  changed: boolean;
  topic?: string;
  rank?: number;
  summary?: string;
}

export function chunkItemsByFolder(
  items: BatchRenameInput[],
  batchSize: number,
): BatchRenameInput[][] {
  const cap = Math.max(1, batchSize);
  const groups = new Map<string, BatchRenameInput[]>();
  for (const item of items) {
    const key = item.folderId || '__root__';
    const list = groups.get(key) || [];
    list.push(item);
    groups.set(key, list);
  }

  const chunks: BatchRenameInput[][] = [];
  let current: BatchRenameInput[] = [];

  for (const group of groups.values()) {
    if (group.length > cap) {
      if (current.length > 0) {
        chunks.push(current);
        current = [];
      }
      for (let i = 0; i < group.length; i += cap) {
        chunks.push(group.slice(i, i + cap));
      }
      continue;
    }

    if (current.length > 0 && current.length + group.length > cap) {
      chunks.push(current);
      current = [];
    }
    current.push(...group);
  }

  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

function buildBatchSystemPrompt(includeRename: boolean, includeCategory: boolean): string {
  const reasonLang = isChineseLocale() ? 'Simplified Chinese' : 'English';
  const noChangeText = t('reasonNoChange');

  const titleRules = [
    'Use rawTitle, description, h1, excerpt, and url as ground truth whenever provided instead of relying solely on the current title; when actual body content (excerpt) contradicts promotional SEO buzzwords in title or description, trust the real body content.',
    'Clarity and complete purpose take priority over brevity—NEVER artificially shorten, truncate, or abbreviate a title just to reduce word count. Strip pure noise ONLY: unread counts, SEO marketing slogans, redundant "Home/Login/首页/登录" labels, and repeated platform suffixes. Never invent facts.',
    'Preserve full meaningful nouns, document topics, project/repo namespaces, and environment or module tags intact.',
    `Make every site's purpose obvious at a glance: whenever a bookmark name alone does not clearly explain what the site is for (codenames, repos, AI/dev tools, niche services, communities) and the page context or original title states its purpose, format it as "Name · clear purpose" in ${reasonLang}. Leave universally obvious household portals (e.g., YouTube, Gmail) and already self-explanatory full titles clean without redundant commentary.`,
    'ANTI-DRIFT & STABILITY: If the current title already clearly expresses the page\'s full purpose without obvious noise, keep it EXACTLY unchanged—never reword or shorten it for minor style preference. Never re-shorten or strip the purpose from an accurate "Name · purpose" title, though you MAY correct a clearly inaccurate purpose when real body content (excerpt) proves it wrong. If page context is missing and purpose cannot be reliably determined from title + URL, keep the original title and folder unchanged instead of guessing.',
  ];

  if (includeRename && includeCategory) {
    return [
      'You are a restrained batch bookmark organizer. Respect the user\'s existing titles and folder placements. Return strictly valid JSON:',
      '{"items":[{"id":"original ID","title":"suggested title","folderId":"suggested folder ID","topic":"short category label","rank":1,"summary":"factual 2-3 sentence summary (80-160 chars)","reason":"short reason"}]}',
      'Rules:',
      `1. Title cleanup: ${titleRules.join(' ')}`,
      '2. Folder placement: folderId must come from the provided folder list. Group by business/task scenario rather than file/site format; avoid leaving 1-2 orphan direct bookmarks in a parent folder that already has scenario subfolders (move orphans into the matching subfolder). Respect where the user already placed multi-purpose sites (such as forums, communities, blogs, or social platforms that span both casual browsing and tech/AI topics)—do NOT move them across top-level categories just because of SEO keywords in their description. Suggest a folder change ONLY when a bookmark is unambiguously misplaced.',
      `3. Ordering & summary: set "topic" to a short consistent sub-scenario label in ${reasonLang}, "rank" to 1 (core/production/daily portal), 2 (test/ops docs/reference tools), or 3 (learning/articles/one-off pages), and "summary" to a factual 2-3 sentence summary (80-160 chars in ${reasonLang}) covering page type (portal/console/repo/docs/forum/article), core purpose & main sections/features, domain/ecosystem, and real usage positioning based on actual body content (excerpt) or existing summary rather than SEO hype (return "" if page context is missing/unreachable and cannot be reliably known).`,
      `4. Keep original title and folderId unchanged when already clear and reasonable (set reason to "${noChangeText}"). Write reason concisely in ${reasonLang}.`,
      '5. Never omit or modify any id; return one entry for every input item.',
    ].join('\n');
  }
  if (includeRename) {
    return [
      'You are a restrained batch bookmark title cleaner. Return strictly valid JSON:',
      '{"items":[{"id":"original ID","title":"suggested title","reason":"short reason"}]}',
      'Rules:',
      `1. ${titleRules[0]}`,
      `2. ${titleRules[1]} ${titleRules[2]}`,
      `3. Keep titles unchanged when already clear (set reason to "${noChangeText}"). Write reason concisely in ${reasonLang}.`,
      '4. Never omit or modify any id; return one entry for every input item.',
    ].join('\n');
  }
  return [
    'You are a restrained batch bookmark categorizer. Respect the user\'s existing folders and suggest a different folder ONLY when the current one is clearly misplaced. Return strictly valid JSON:',
    '{"items":[{"id":"original ID","folderId":"suggested folder ID","reason":"short reason"}]}',
    'Rules:',
    '1. folderId must come from the provided folder list. Prefer specific subfolders only when clearly more appropriate.',
    `2. Keep the original folderId if already reasonable (set reason to "${noChangeText}"). Write reason concisely in ${reasonLang}.`,
    '3. Never omit or modify any id; return one entry for every input item.',
  ].join('\n');
}

type BatchApiPayload = {
  items?: Array<{
    id?: string | number;
    title?: string;
    folderId?: string | number;
    topic?: string;
    rank?: number;
    summary?: string;
    reason?: string;
  }>;
};

async function requestBatchWithRetry(params: {
  ai: AiConfig;
  systemPrompt: string;
  userContent: string;
  chunkLength: number;
  thinking: boolean;
  signal: AbortSignal;
}): Promise<BatchApiPayload | null> {
  const { ai, systemPrompt, userContent, chunkLength, thinking, signal } = params;
  const authErrors = new Set([t('errInvalidApiKey'), t('errInsufficientBalance'), t('errPermissionDenied')]);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await callModelJson<BatchApiPayload>(
        ai,
        [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent },
        ],
        {
          thinking,
          maxTokens: thinking ? 16384 : Math.min(2600, chunkLength * 100 + 200),
          timeoutMs: thinking ? 120_000 : 30_000,
          signal,
        },
      );
      return res.data;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      const msg = err instanceof Error ? err.message : '';
      if (attempt === 1 || authErrors.has(msg)) throw err;
      await new Promise((r) => setTimeout(r, 800));
    }
  }
  return null;
}

function mapBatchResponse(params: {
  chunk: BatchRenameInput[];
  data: BatchApiPayload | null;
  includeRename: boolean;
  includeCategory: boolean;
  folderById: Map<string, string>;
}): BatchRenameSuggestion[] {
  const { chunk, data, includeRename, includeCategory, folderById } = params;
  const byId = new Map<
    string,
    { title: string; folderId: string; topic: string; rank: number; summary: string; reason: string }
  >();

  for (const row of Array.isArray(data?.items) ? data.items : []) {
    if (!row) continue;
    const id = toCleanId(row.id);
    if (!id) continue;
    const fid = toCleanId(row.folderId);
    const cleanTitle = typeof row.title === 'string' ? row.title.trim().slice(0, 80) : '';
    const cleanTopic = typeof row.topic === 'string' ? row.topic.trim().slice(0, 24) : '';
    const cleanSummary = typeof row.summary === 'string' ? row.summary.trim().slice(0, 360) : '';
    const rankNum = Number(row.rank);
    const cleanRank = rankNum === 1 || rankNum === 2 || rankNum === 3 ? rankNum : 2;
    byId.set(id, {
      title: cleanTitle,
      folderId: fid && folderById.has(fid) ? fid : '',
      topic: cleanTopic,
      rank: cleanRank,
      summary: cleanSummary,
      reason: typeof row.reason === 'string' ? row.reason.trim().slice(0, 28) : '',
    });
  }

  return chunk.map((src) => {
    const hit = byId.get(src.id);
    const rawCandidateTitle = includeRename && hit?.title ? hit.title : src.title;
    const suppressed = includeRename && shouldSuppressTitleChurn(src.title, rawCandidateTitle);
    const suggestedTitle = suppressed ? src.title : rawCandidateTitle;
    const titleChanged = includeRename && suggestedTitle !== src.title;
    const suggestedFolderId = includeCategory && hit?.folderId ? hit.folderId : src.folderId;
    const folderChanged = includeCategory && suggestedFolderId !== src.folderId;
    const suggestedFolderPath = folderById.get(suggestedFolderId) || src.folderPath;
    const changed = titleChanged || folderChanged;
    let fallbackReason = t('reasonNoChange');
    if (changed) {
      fallbackReason = folderChanged && !titleChanged ? t('reasonCategory') : t('reasonRename');
    }
    return {
      id: src.id,
      url: src.url,
      originalFolderId: src.folderId,
      originalFolderPath: src.folderPath,
      suggestedFolderId,
      suggestedFolderPath,
      folderChanged,
      originalTitle: src.title,
      suggestedTitle,
      titleChanged,
      reason: changed ? hit?.reason || fallbackReason : t('reasonNoChange'),
      changed,
      topic: hit?.topic || '',
      rank: hit?.rank || 2,
      ...(hit?.summary ? { summary: hit.summary } : {}),
    };
  });
}

export async function batchSuggestRenames(params: {
  ai: AiConfig;
  items: BatchRenameInput[];
  includeRename?: boolean;
  includeCategory?: boolean;
  folders?: Array<{ id: string; pathLabel: string }>;
  batchSize?: number;
  concurrency?: number;
  thinking?: boolean;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number, batchResults: BatchRenameSuggestion[]) => void;
}): Promise<BatchRenameSuggestion[]> {
  const {
    ai,
    items,
    includeRename = true,
    includeCategory = false,
    folders = [],
    thinking = true,
    signal,
    onProgress,
  } = params;

  if (items.length === 0 || (!includeRename && !includeCategory)) {
    return [];
  }

  const batchSize = params.batchSize ?? (thinking ? 30 : 20);
  const concurrency = Math.max(1, Math.min(3, params.concurrency ?? 2));
  const folderById = new Map(folders.map((f) => [f.id, f.pathLabel]));
  const folderLines = folders.map((f) => `${f.id}|${f.pathLabel}`).join('\n');
  const systemPrompt = buildBatchSystemPrompt(includeRename, includeCategory);

  const chunks = chunkItemsByFolder(items, batchSize);
  const resultsByChunk: BatchRenameSuggestion[][] = new Array(chunks.length);
  let nextChunkIdx = 0;
  let completedItems = 0;

  // Use an internal controller so one failed worker aborts sibling requests before stale progress writes.
  const poolController = new AbortController();
  const onExternalAbort = () => poolController.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const processChunk = async (chunkIdx: number) => {
    if (poolController.signal.aborted) throw new DOMException('Aborted', 'AbortError');
    const chunk = chunks[chunkIdx];
    const payload = chunk.map((it) => ({
      id: it.id,
      folderId: it.folderId,
      folder: it.folderPath,
      title: it.title,
      url: it.url,
      ...(it.rawTitle && it.rawTitle !== it.title ? { rawTitle: it.rawTitle } : {}),
      ...(it.summary ? { summary: it.summary } : {}),
      ...(it.h1 ? { h1: it.h1 } : {}),
      ...(it.description ? { description: it.description } : {}),
      ...(it.excerpt ? { excerpt: it.excerpt } : {}),
    }));

    const userContent = includeCategory
      ? `Available folders (ID|Path):\n${folderLines}\n\nBookmarks:\n${JSON.stringify(payload)}`
      : JSON.stringify(payload);

    const data = await requestBatchWithRetry({
      ai,
      systemPrompt,
      userContent,
      chunkLength: chunk.length,
      thinking,
      signal: poolController.signal,
    });
    if (poolController.signal.aborted) throw new DOMException('Aborted', 'AbortError');

    const batchResults = mapBatchResponse({
      chunk,
      data,
      includeRename,
      includeCategory,
      folderById,
    });

    resultsByChunk[chunkIdx] = batchResults;
    completedItems += chunk.length;
    if (!poolController.signal.aborted) {
      onProgress?.(Math.min(completedItems, items.length), items.length, batchResults);
    }
  };

  try {
    const workerCount = Math.min(concurrency, chunks.length);
    const workers: Promise<void>[] = [];
    for (let w = 0; w < workerCount; w += 1) {
      workers.push(
        (async () => {
          while (nextChunkIdx < chunks.length) {
            if (poolController.signal.aborted) throw new DOMException('Aborted', 'AbortError');
            const idx = nextChunkIdx;
            nextChunkIdx += 1;
            try {
              await processChunk(idx);
            } catch (err) {
              poolController.abort(err);
              throw err;
            }
          }
        })(),
      );
    }
    await Promise.all(workers);
    return resultsByChunk.flat();
  } finally {
    if (signal) signal.removeEventListener('abort', onExternalAbort);
  }
}

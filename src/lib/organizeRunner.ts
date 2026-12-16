import {
  auditFolderStructure,
  batchSuggestRenames,
  hasModelPermission,
  isAiReady,
  requestModelPermission,
  type AuditFolderSummary,
  type BatchRenameInput,
  type BatchRenameSuggestion,
  type FolderAuditSuggestion,
} from './ai.ts';
import {
  attachContextToAuditFolders,
  attachContextToItems,
  contextKeyForUrl,
  isContextFreshForFetch,
  loadBookmarkContexts,
  persistBatchSummaries,
  saveBookmarkContextsPatch,
  type BookmarkContextMap,
} from './bookmarkContextStore.ts';
import { collectScopeSubtreeIds, findNode } from './bookmarks.ts';
import { buildInitialDupStates, scanDuplicateBookmarks, type DupGroupState } from './dedup.ts';
import { refreshMissingIconsForStage1 } from './faviconRefresh.ts';
import { t } from './i18n.ts';
import {
  preserveRootShortcuts,
  projectItemsForConfirmedStructure,
  restoreProjectedBatchOriginals,
  scanEmptyFolders,
  type FlatFolderOption,
  type ScopeOption,
} from './organizePlan.ts';
import {
  fetchPublicMetasBatch,
  hasPublicMetaPermission,
  isPrivateOrInternalHost,
  requestPublicMetaPermission,
} from './pageMetaFetch.ts';
import type { AiConfig } from './types.ts';

export interface Stage1Callbacks {
  onStageText: (text: string) => void;
  onError: (msg: string) => void;
  onDuplicates: (states: DupGroupState[]) => void;
  onEmptyFolders: (rows: FolderAuditSuggestion[]) => void;
  onStructureAudit: (summary: string, suggestions: FolderAuditSuggestion[]) => void;
}

export interface Stage1Result {
  dupDropIds: Set<string>;
  dupCount: number;
  emptyCount: number;
  structureSuggestions: FolderAuditSuggestion[];
  folderOrder: string[];
  contexts: BookmarkContextMap;
  aiAvailable: boolean;
  permissionDenied: boolean;
}

export interface Stage2Callbacks {
  onStageText: (text: string) => void;
  onProgress?: (done: number, total: number) => void;
  onRenameBatch: (batch: BatchRenameSuggestion[]) => void;
}

async function enrichMissingPublicContexts(params: {
  items: ReadonlyArray<BatchRenameInput>;
  dupDropIds: Set<string>;
  existing: BookmarkContextMap;
  publicMetaPermitted?: boolean;
  signal: AbortSignal;
  onStageText: (text: string) => void;
}): Promise<BookmarkContextMap> {
  const { items, dupDropIds, existing, publicMetaPermitted, signal, onStageText } = params;
  const missingUrls: string[] = [];
  const seenKeys = new Set<string>();

  for (const it of items) {
    if (dupDropIds.has(it.id) || isPrivateOrInternalHost(it.url)) continue;
    const key = contextKeyForUrl(it.url);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    if (!isContextFreshForFetch(existing[key])) {
      missingUrls.push(it.url);
    }
  }

  if (missingUrls.length === 0) return existing;

  // Prefer the permission result acquired synchronously in the click gesture; fall back to contains/request.
  let canFetchPublic = publicMetaPermitted;
  if (canFetchPublic === undefined) {
    canFetchPublic = (await hasPublicMetaPermission()) || (await requestPublicMetaPermission());
  }
  if (!canFetchPublic || signal.aborted) return existing;

  onStageText(t('organizeStageFetchMeta', [0, missingUrls.length]));
  const fetched = await fetchPublicMetasBatch({
    urls: missingUrls,
    concurrency: 6,
    signal,
    onProgress: (done, total) => {
      onStageText(t('organizeStageFetchMeta', [done, total]));
    },
  });

  if (signal.aborted) return existing;

  // Cache both succeeded fetches and failed attempts so unreachable/login-walled URLs are not retried every run.
  const patches = missingUrls.map((url) => {
    const meta = fetched.get(url);
    return {
      url,
      patch: meta
        ? { rawTitle: meta.rawTitle, description: meta.description, h1: meta.h1, excerpt: meta.excerpt, iconUrl: meta.iconUrl, bodyChecked: true, source: 'fetch' as const }
        : { source: 'fetch' as const, fetchFailed: true, bodyChecked: true },
    };
  });
  return saveBookmarkContextsPatch(patches);
}

export async function runOrganizeStage1(params: {
  ai: AiConfig;
  rootId: string;
  activeScope: ScopeOption;
  auditFolders: AuditFolderSummary[];
  runFolderAudit?: boolean;
  enrichMetadata?: boolean;
  refreshIcons?: boolean;
  publicMetaPermitted?: boolean;
  signal: AbortSignal;
  callbacks: Stage1Callbacks;
}): Promise<Stage1Result> {
  const {
    ai,
    rootId,
    activeScope,
    auditFolders,
    runFolderAudit = true,
    enrichMetadata = true,
    refreshIcons = true,
    publicMetaPermitted,
    signal,
    callbacks,
  } = params;

  const dupDropIds = new Set<string>();
  let dupCount = 0;

  callbacks.onStageText(t('organizeStageScanLocal'));
  if (typeof chrome !== 'undefined' && typeof chrome.bookmarks?.getTree === 'function') {
    const [treeRoot] = await chrome.bookmarks.getTree();
    const rootNode = findNode(treeRoot, rootId) || treeRoot?.children?.[0];
    if (rootNode) {
      const dupRes = scanDuplicateBookmarks(rootNode);
      const scopeIdSet = new Set(activeScope.items.map((it) => it.id));
      const filteredGroups =
        activeScope.id === '__all__'
          ? dupRes.groups
          : dupRes.groups.filter((g) => g.entries.some((e) => scopeIdSet.has(e.id)));
      dupCount = filteredGroups.length;
      for (const g of filteredGroups) {
        for (const entry of g.entries) {
          if (entry.id !== g.defaultKeepId) dupDropIds.add(entry.id);
        }
      }
      callbacks.onDuplicates(buildInitialDupStates(filteredGroups));
    }
  }

  const scopeFolderIds = collectScopeSubtreeIds(activeScope.id, auditFolders);
  const emptyFolders = scanEmptyFolders(auditFolders, scopeFolderIds);
  callbacks.onEmptyFolders(emptyFolders);

  let contexts = await loadBookmarkContexts();
  if (refreshIcons) {
    contexts = await refreshMissingIconsForStage1({
      items: activeScope.items,
      dupDropIds,
      contexts,
      signal,
      onStageText: callbacks.onStageText,
    });
  }

  const buildBaseResult = (aiAvailable: boolean, permissionDenied: boolean): Stage1Result => ({
    dupDropIds,
    dupCount,
    emptyCount: emptyFolders.length,
    structureSuggestions: [],
    folderOrder: [],
    contexts,
    aiAvailable,
    permissionDenied,
  });

  if (!isAiReady(ai)) return buildBaseResult(false, false);

  const granted = (await hasModelPermission()) || (await requestModelPermission());
  if (!granted) {
    callbacks.onError(t('errPermissionDenied'));
    return buildBaseResult(false, true);
  }

  if (enrichMetadata) {
    contexts = await enrichMissingPublicContexts({
      items: activeScope.items,
      dupDropIds,
      existing: contexts,
      publicMetaPermitted,
      signal,
      onStageText: callbacks.onStageText,
    });
  }

  let structureSuggestions: FolderAuditSuggestion[] = [];
  let folderOrder: string[] = [];
  const auditTargets = scopeFolderIds
    ? auditFolders.filter((f) => scopeFolderIds.has(f.id))
    : auditFolders;
  const shouldAudit =
    runFolderAudit &&
    (activeScope.id === '__all__' ? auditTargets.length > 0 : auditTargets.length > 1);
  if (shouldAudit) {
    callbacks.onStageText(t('organizeStageAudit'));
    const enrichedFolders = attachContextToAuditFolders(auditTargets, contexts);
    const auditRes = await auditFolderStructure({
      ai,
      rootId,
      folders: enrichedFolders,
      signal,
    });
    structureSuggestions = auditRes.suggestions.filter((s) => s.type !== 'delete_empty');
    folderOrder = auditRes.folderOrder;
    callbacks.onStructureAudit(auditRes.summary, structureSuggestions);
  }

  return {
    dupDropIds,
    dupCount,
    emptyCount: emptyFolders.length,
    structureSuggestions,
    folderOrder,
    contexts,
    aiAvailable: true,
    permissionDenied: false,
  };
}

export async function runOrganizeStage2(params: {
  ai: AiConfig;
  rootId: string;
  activeScope: ScopeOption;
  dupDropIds: Set<string>;
  targetFolders: FlatFolderOption[];
  confirmedStructure?: ReadonlyArray<FolderAuditSuggestion>;
  contexts?: BookmarkContextMap;
  includeRename?: boolean;
  includeCategory?: boolean;
  signal: AbortSignal;
  callbacks: Stage2Callbacks;
}): Promise<number> {
  const {
    ai,
    rootId,
    activeScope,
    dupDropIds,
    targetFolders,
    confirmedStructure = [],
    contexts = {},
    includeRename = true,
    includeCategory = true,
    signal,
    callbacks,
  } = params;

  const baseItems = activeScope.items.filter((it) => !dupDropIds.has(it.id));
  if ((!includeRename && !includeCategory) || baseItems.length === 0) {
    return 0;
  }

  const { projectedItems, origById } = projectItemsForConfirmedStructure(
    baseItems,
    confirmedStructure,
    targetFolders,
  );
  const itemsForAi = attachContextToItems(projectedItems, contexts);

  let actionLabel = t('organizeStageActionCategory');
  if (includeRename && includeCategory) actionLabel = t('organizeStageActionBoth');
  else if (includeRename) actionLabel = t('organizeStageActionRename');

  callbacks.onStageText(t('organizeStageProgress', [actionLabel, 0, itemsForAi.length]));
  callbacks.onProgress?.(0, itemsForAi.length);

  let foundChanged = 0;
  await batchSuggestRenames({
    ai,
    items: itemsForAi,
    includeRename,
    includeCategory: includeCategory && targetFolders.length > 0,
    folders: targetFolders,
    batchSize: 30,
    concurrency: 2,
    thinking: true,
    signal,
    onProgress: (done, total, batch) => {
      if (signal.aborted) return;
      callbacks.onStageText(t('organizeStageProgress', [actionLabel, done, total]));
      callbacks.onProgress?.(done, total);
      const normalized = restoreProjectedBatchOriginals(
        preserveRootShortcuts(batch, rootId),
        origById,
      );
      void persistBatchSummaries(normalized);
      foundChanged += normalized.filter((b) => b.changed).length;
      callbacks.onRenameBatch(normalized);
    },
  });
  return foundChanged;
}

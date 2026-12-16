import type { AuditFolderSummary, BatchRenameInput, BatchRenameSuggestion, FolderAuditSuggestion } from './ai.ts';
import { contextKeyForUrl, type BookmarkContextMap } from './bookmarkContextStore.ts';
import { isInboxFolderTitle } from './bookmarks.ts';
import { t } from './i18n.ts';
import type { BookmarkItem, FolderNode } from './types.ts';

export const PLANNED_FOLDER_PREFIX = '__planned__:';

export interface ScopeOption {
  id: string;
  label: string;
  items: BatchRenameInput[];
}

export interface FlatFolderOption {
  id: string;
  parentId?: string;
  title?: string;
  pathLabel: string;
}

export interface BookmarkRenameChange {
  id: string;
  originalTitle: string;
  nextTitle: string;
  originalFolderId: string;
  nextFolderId: string;
}

export function collectFlatFolders(tops: FolderNode[]): FlatFolderOption[] {
  const out: FlatFolderOption[] = [];

  const walk = (folder: FolderNode, prefix: string) => {
    const pathLabel = prefix ? `${prefix} / ${folder.title}` : folder.title;
    out.push({ id: folder.id, parentId: folder.parentId, title: folder.title, pathLabel });
    for (const child of folder.children) {
      walk(child, pathLabel);
    }
  };

  for (const top of tops) {
    walk(top, '');
  }
  return out;
}

export function collectAuditFolders(
  tops: FolderNode[],
  contexts?: BookmarkContextMap,
): AuditFolderSummary[] {
  const out: AuditFolderSummary[] = [];

  const walk = (folder: FolderNode, prefix: string) => {
    const path = prefix ? `${prefix} / ${folder.title}` : folder.title;
    out.push({
      id: folder.id,
      parentId: folder.parentId,
      depth: folder.depth,
      title: folder.title,
      path,
      directCount: folder.items.length,
      totalCount: folder.totalCount,
      samples: folder.items.slice(0, 40).map((it) => {
        const ctx = contexts?.[contextKeyForUrl(it.url)];
        return {
          id: it.id,
          title: it.title,
          host: it.host,
          url: it.url,
          ...(ctx?.description ? { description: ctx.description } : {}),
        };
      }),
    });

    for (const child of folder.children) {
      walk(child, path);
    }
  };

  for (const top of tops) {
    walk(top, '');
  }
  return out;
}

export function scanEmptyFolders(
  auditFolders: AuditFolderSummary[],
  scopeFolderIds?: Set<string>,
): FolderAuditSuggestion[] {
  const emptyIds = new Set(
    auditFolders
      .filter((f) => f.totalCount === 0 && !isInboxFolderTitle(f.title))
      .map((f) => f.id),
  );

  const out: FolderAuditSuggestion[] = [];
  for (const f of auditFolders) {
    if (!emptyIds.has(f.id)) continue;
    if (scopeFolderIds && !scopeFolderIds.has(f.id)) continue;
    // Skip empty child folders whose parent is also empty so removing the parent handles both cleanly.
    if (emptyIds.has(f.parentId) && (!scopeFolderIds || scopeFolderIds.has(f.parentId))) continue;
    out.push({
      uid: `local-empty-${f.id}`,
      type: 'delete_empty',
      folderId: f.id,
      folderPath: f.path,
      reason: t('reasonEmptyFolder'),
    });
  }
  return out;
}

export function collectScopeItems(
  tops: FolderNode[],
  loose: BookmarkItem[],
  rootId: string,
): ScopeOption[] {
  const options: ScopeOption[] = [];
  const rootLabel = t('rootFolderLabel');

  const walk = (folder: FolderNode, prefix: string, out: BatchRenameInput[]) => {
    const path = prefix ? `${prefix} / ${folder.title}` : folder.title;
    for (const it of folder.items) {
      out.push({ id: it.id, title: it.title, url: it.url, folderId: folder.id, folderPath: path });
    }
    for (const child of folder.children) {
      walk(child, path, out);
    }
  };

  const rootItems: BatchRenameInput[] = loose.map((it) => ({
    id: it.id,
    title: it.title,
    url: it.url,
    folderId: rootId,
    folderPath: rootLabel,
  }));

  const allItems: BatchRenameInput[] = [...rootItems];
  for (const top of tops) {
    walk(top, '', allItems);
  }

  options.push({ id: '__all__', label: t('scopeAllLabel', allItems.length), items: allItems });

  if (rootItems.length > 0) {
    options.push({
      id: rootId,
      label: t('scopeFolderLabel', [rootLabel, rootItems.length]),
      items: rootItems,
    });
  }

  const pushFolderOption = (folder: FolderNode, prefix: string) => {
    const path = prefix ? `${prefix} / ${folder.title}` : folder.title;
    const subItems: BatchRenameInput[] = [];
    walk(folder, prefix, subItems);
    if (subItems.length > 0) {
      const indent = folder.depth > 1 ? '　'.repeat(folder.depth - 1) : '';
      options.push({
        id: folder.id,
        label: `${indent}${t('scopeFolderLabel', [path, subItems.length])}`,
        items: subItems,
      });
    }
    for (const child of folder.children) {
      pushFolderOption(child, path);
    }
  };

  for (const top of tops) {
    pushFolderOption(top, '');
  }

  return options;
}

function resolveEffectiveFolderIds(
  confirmedStructure: ReadonlyArray<FolderAuditSuggestion>,
): Map<string, string> {
  const mergeMap = new Map<string, string>();
  for (const act of confirmedStructure) {
    if (act.type === 'merge' && act.sourceId && act.targetId && act.sourceId !== act.targetId) {
      mergeMap.set(act.sourceId, act.targetId);
    }
  }
  const resolved = new Map<string, string>();
  for (const srcId of mergeMap.keys()) {
    let cur = srcId;
    const seen = new Set<string>();
    while (mergeMap.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      cur = mergeMap.get(cur)!;
    }
    resolved.set(srcId, cur);
  }
  return resolved;
}

export function projectItemsForConfirmedStructure(
  items: ReadonlyArray<BatchRenameInput>,
  confirmedStructure: ReadonlyArray<FolderAuditSuggestion>,
  targetFolders: ReadonlyArray<FlatFolderOption>,
): {
  projectedItems: BatchRenameInput[];
  origById: Map<string, { folderId: string; folderPath: string }>;
} {
  const mergedTo = resolveEffectiveFolderIds(confirmedStructure);
  const targetPathById = new Map(targetFolders.map((f) => [f.id, f.pathLabel]));
  const origById = new Map<string, { folderId: string; folderPath: string }>();
  const projectedItems = items.map((it) => {
    origById.set(it.id, { folderId: it.folderId, folderPath: it.folderPath });
    const effectiveId = mergedTo.get(it.folderId) || it.folderId;
    return {
      ...it,
      folderId: effectiveId,
      folderPath: targetPathById.get(effectiveId) || it.folderPath,
    };
  });
  return { projectedItems, origById };
}

export function restoreProjectedBatchOriginals(
  batch: ReadonlyArray<BatchRenameSuggestion>,
  origById: ReadonlyMap<string, { folderId: string; folderPath: string }>,
): BatchRenameSuggestion[] {
  return batch.map((row) => {
    const orig = origById.get(row.id);
    if (!orig) return row;
    if (!row.folderChanged) {
      return {
        ...row,
        originalFolderId: orig.folderId,
        originalFolderPath: orig.folderPath,
        suggestedFolderId: orig.folderId,
        suggestedFolderPath: orig.folderPath,
      };
    }
    return { ...row, originalFolderId: orig.folderId, originalFolderPath: orig.folderPath };
  });
}

export function buildProjectedFolders(
  flatFolders: FlatFolderOption[],
  auditSuggestions: FolderAuditSuggestion[],
  rootId: string,
): FlatFolderOption[] {
  const removedIds = new Set<string>();
  const mergeTargetById = new Map<string, string>();
  const renameById = new Map<string, string>();
  const moveParentById = new Map<string, string>();

  for (const act of auditSuggestions) {
    if (act.type === 'merge' && act.sourceId) {
      removedIds.add(act.sourceId);
      if (act.targetId && act.targetId !== act.sourceId) {
        mergeTargetById.set(act.sourceId, act.targetId);
      }
    } else if (act.type === 'delete_empty' && act.folderId) {
      removedIds.add(act.folderId);
    } else if (act.type === 'rename' && act.folderId && act.newName?.trim()) {
      renameById.set(act.folderId, act.newName.trim());
    } else if (act.type === 'move_folder' && act.folderId && act.targetParentId) {
      moveParentById.set(act.folderId, act.targetParentId);
    }
  }

  const resolveEffectiveParent = (parentId: string | undefined): string | undefined => {
    let cur = parentId;
    const seen = new Set<string>();
    while (cur && mergeTargetById.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      cur = mergeTargetById.get(cur);
    }
    return cur;
  };

  const byId = new Map(flatFolders.map((f) => [f.id, f]));
  const leafTitle = (f: FlatFolderOption) =>
    f.title || f.pathLabel.split(' / ').pop() || f.pathLabel;

  // Rebuild paths by following parentId chains so chained renames, merges, or duplicate sibling names never collide.
  const pathById = new Map<string, string>();
  const computePath = (id: string, visiting = new Set<string>()): string => {
    const cached = pathById.get(id);
    if (cached !== undefined) return cached;
    const node = byId.get(id);
    if (!node) return '';
    if (visiting.has(id)) return renameById.get(id) || leafTitle(node);
    visiting.add(id);

    const name = renameById.get(id) || leafTitle(node);
    const nextParentId = resolveEffectiveParent(moveParentById.get(id) ?? node.parentId);
    let fullPath = name;
    if (nextParentId && nextParentId !== rootId && byId.has(nextParentId)) {
      const parentPath = computePath(nextParentId, visiting);
      if (parentPath) fullPath = `${parentPath} / ${name}`;
    } else if (!node.parentId && !moveParentById.has(id)) {
      const parts = node.pathLabel.split(' / ');
      parts[parts.length - 1] = name;
      fullPath = parts.join(' / ');
    }
    pathById.set(id, fullPath);
    return fullPath;
  };

  const projected: FlatFolderOption[] = [];
  for (const f of flatFolders) {
    const pathLabel = computePath(f.id);
    if (removedIds.has(f.id)) continue;
    projected.push({
      id: f.id,
      parentId: resolveEffectiveParent(moveParentById.get(f.id) ?? f.parentId),
      title: renameById.get(f.id) || leafTitle(f),
      pathLabel,
    });
  }

  for (const act of auditSuggestions) {
    if (act.type !== 'create' || !act.newName?.trim()) continue;
    const cleanName = act.newName.trim();
    const isRootParent = !act.parentId || act.parentId === rootId;
    const parentLabel = isRootParent
      ? ''
      : pathById.get(act.parentId!) || act.parentPath || '';
    const fullPath = parentLabel ? `${parentLabel} / ${cleanName}` : cleanName;
    projected.push({
      id: `${PLANNED_FOLDER_PREFIX}${act.uid}`,
      parentId: act.parentId || rootId,
      title: cleanName,
      pathLabel: t('folderPlannedSuffix', fullPath),
    });
  }

  return projected;
}

export function indexBookmarksByFolder(tops: FolderNode[]): {
  byFolder: Map<string, BookmarkItem[]>;
  byId: Map<string, BookmarkItem>;
} {
  const byFolder = new Map<string, BookmarkItem[]>();
  const byId = new Map<string, BookmarkItem>();

  const walk = (folder: FolderNode): BookmarkItem[] => {
    const list: BookmarkItem[] = [...folder.items];
    for (const it of folder.items) byId.set(it.id, it);
    for (const child of folder.children) list.push(...walk(child));
    byFolder.set(folder.id, list);
    return list;
  };

  for (const top of tops) walk(top);
  return { byFolder, byId };
}

export function preserveRootShortcuts(
  batch: BatchRenameSuggestion[],
  rootId: string,
): BatchRenameSuggestion[] {
  // Root bookmarks act as toolbar shortcuts; keep them at root and apply title suggestions only.
  return batch.map((item) => {
    if (item.originalFolderId === rootId && item.folderChanged) {
      const titleOnlyChanged = item.titleChanged;
      return {
        ...item,
        suggestedFolderId: item.originalFolderId,
        suggestedFolderPath: item.originalFolderPath,
        folderChanged: false,
        changed: titleOnlyChanged,
        reason: titleOnlyChanged ? item.reason : t('reasonRootShortcut'),
      };
    }
    return item;
  });
}

export function buildTransferredDupSuggestion(params: {
  source: Pick<
    BatchRenameSuggestion,
    'suggestedTitle' | 'suggestedFolderId' | 'suggestedFolderPath' | 'reason'
  >;
  nextEntry: {
    id: string;
    title: string;
    url: string;
    folderId: string;
    folderPath: string;
  };
  rootId: string;
  includeRename: boolean;
  includeCategory: boolean;
}): BatchRenameSuggestion {
  const { source, nextEntry, rootId, includeRename, includeCategory } = params;
  const suggestedTitle =
    includeRename && source.suggestedTitle.trim() ? source.suggestedTitle.trim() : nextEntry.title;
  const titleChanged = includeRename && suggestedTitle !== nextEntry.title;
  const suggestedFolderId =
    includeCategory && source.suggestedFolderId ? source.suggestedFolderId : nextEntry.folderId;
  const suggestedFolderPath =
    includeCategory && source.suggestedFolderId
      ? source.suggestedFolderPath || nextEntry.folderPath
      : nextEntry.folderPath;
  const folderChanged = includeCategory && suggestedFolderId !== nextEntry.folderId;
  const changed = titleChanged || folderChanged;

  const [normalized] = preserveRootShortcuts(
    [
      {
        id: nextEntry.id,
        url: nextEntry.url,
        originalFolderId: nextEntry.folderId,
        originalFolderPath: nextEntry.folderPath,
        suggestedFolderId,
        suggestedFolderPath,
        folderChanged,
        originalTitle: nextEntry.title,
        suggestedTitle,
        titleChanged,
        reason: changed ? source.reason : t('reasonNoChange'),
        changed,
      },
    ],
    rootId,
  );
  return normalized;
}

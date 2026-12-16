import type { FolderAuditSuggestion } from './ai.ts';
import { applySemanticOrdering, type BookmarkSortMeta } from './bookmarkSort.ts';
import { isInsideFolder } from './bookmarks.ts';
import { applyDuplicateCleanup } from './dedup.ts';
import { t } from './i18n.ts';
import {
  PLANNED_FOLDER_PREFIX,
  type BookmarkRenameChange,
} from './organizePlan.ts';
import { saveSnapshot } from './snapshots.ts';

export async function isFolderTrulyEmpty(folderId: string): Promise<boolean> {
  try {
    const [node] = await chrome.bookmarks.getSubTree(folderId);
    if (!node) return false;

    const hasAnyLink = (n: chrome.bookmarks.BookmarkTreeNode): boolean => {
      if (n.url) return true;
      return (n.children || []).some(hasAnyLink);
    };
    return !hasAnyLink(node);
  } catch {
    return false;
  }
}

function measureSubtreeFolderHeight(node: chrome.bookmarks.BookmarkTreeNode): number {
  let maxChild = 0;
  for (const c of node.children || []) {
    if (!c.url) {
      maxChild = Math.max(maxChild, measureSubtreeFolderHeight(c));
    }
  }
  return 1 + maxChild;
}

async function measureDepthFromRoot(nodeId: string, rootId: string): Promise<number> {
  let depth = 0;
  let cur: string | undefined = nodeId;
  while (cur && cur !== rootId && depth < 10) {
    const nodes: chrome.bookmarks.BookmarkTreeNode[] = await chrome.bookmarks.get(cur);
    const node = nodes[0];
    if (!node) return -1;
    depth += 1;
    cur = node.parentId;
  }
  return cur === rootId ? depth : -1;
}

async function applyBookmarkChanges(
  changes: BookmarkRenameChange[],
  skipIds: Set<string>,
): Promise<number> {
  let ok = 0;

  for (const row of changes) {
    if (skipIds.has(row.id)) continue;
    const nextTitle = row.nextTitle.trim();
    if (!nextTitle) continue;

    try {
      let touched = false;
      if (nextTitle !== row.originalTitle) {
        await chrome.bookmarks.update(row.id, { title: nextTitle });
        touched = true;
      }

      if (row.nextFolderId && row.nextFolderId !== row.originalFolderId) {
        await chrome.bookmarks.move(row.id, { parentId: row.nextFolderId });
        touched = true;
      }

      if (touched) ok += 1;
    } catch {}
  }

  return ok;
}

async function applyCreateActions(
  rootId: string,
  auditSuggestions: FolderAuditSuggestion[],
  removedIds: Set<string>,
  explicitMovedIds: Set<string>,
): Promise<{ plannedToRealId: Map<string, string>; applied: number }> {
  const plannedToRealId = new Map<string, string>();
  let applied = 0;

  for (const act of auditSuggestions) {
    if (act.type !== 'create' || !act.newName) continue;
    try {
      const created = await chrome.bookmarks.create({
        parentId: act.parentId || rootId,
        title: act.newName,
      });
      plannedToRealId.set(`${PLANNED_FOLDER_PREFIX}${act.uid}`, created.id);
      for (const bid of act.moveBookmarkIds || []) {
        if (removedIds.has(bid) || explicitMovedIds.has(bid)) continue;
        try {
          await chrome.bookmarks.move(bid, { parentId: created.id });
        } catch {}
      }
      applied += 1;
    } catch {
      // Skip creations whose parent folder was deleted after scanning so later phases can continue.
    }
  }

  return { plannedToRealId, applied };
}

async function applyRenameActions(auditSuggestions: FolderAuditSuggestion[]): Promise<number> {
  let applied = 0;
  for (const act of auditSuggestions) {
    if (act.type !== 'rename' || !act.folderId || !act.newName) continue;
    try {
      await chrome.bookmarks.update(act.folderId, { title: act.newName });
      applied += 1;
    } catch {}
  }
  return applied;
}

async function applyFolderMoveActions(
  rootId: string,
  auditSuggestions: FolderAuditSuggestion[],
): Promise<number> {
  let applied = 0;
  for (const act of auditSuggestions) {
    if (act.type !== 'move_folder' || !act.folderId || !act.targetParentId) continue;
    if (act.folderId === act.targetParentId) continue;
    if (await isInsideFolder(act.targetParentId, act.folderId)) continue;
    try {
      const [srcNode] = await chrome.bookmarks.getSubTree(act.folderId);
      const dstDepth = await measureDepthFromRoot(act.targetParentId, rootId);
      if (!srcNode || dstDepth < 0) continue;
      if (dstDepth + measureSubtreeFolderHeight(srcNode) > 3) continue;
      await chrome.bookmarks.move(act.folderId, { parentId: act.targetParentId });
      applied += 1;
    } catch {}
  }
  return applied;
}

function buildMergeResolver(auditSuggestions: FolderAuditSuggestion[]): (fid: string) => string {
  const mergeParentMap = new Map<string, string>();
  for (const act of auditSuggestions) {
    if (act.type === 'merge' && act.sourceId && act.targetId && act.sourceId !== act.targetId) {
      mergeParentMap.set(act.sourceId, act.targetId);
    }
  }
  return (fid: string): string => {
    let cur = fid;
    const visited = new Set<string>();
    while (mergeParentMap.has(cur) && !visited.has(cur)) {
      visited.add(cur);
      cur = mergeParentMap.get(cur)!;
    }
    return cur;
  };
}

function hasAnyBookmarkLink(node: chrome.bookmarks.BookmarkTreeNode): boolean {
  if (node.url) return true;
  return (node.children || []).some(hasAnyBookmarkLink);
}

function measureNonEmptySubtreeFolderHeight(node: chrome.bookmarks.BookmarkTreeNode): number {
  let maxChild = 0;
  for (const c of node.children || []) {
    if (!c.url && hasAnyBookmarkLink(c)) {
      maxChild = Math.max(maxChild, measureNonEmptySubtreeFolderHeight(c));
    }
  }
  return 1 + maxChild;
}

function measureNonEmptyChildFolderHeight(node: chrome.bookmarks.BookmarkTreeNode): number {
  let maxChild = 0;
  for (const c of node.children || []) {
    if (!c.url && hasAnyBookmarkLink(c)) {
      maxChild = Math.max(maxChild, measureNonEmptySubtreeFolderHeight(c));
    }
  }
  return maxChild;
}

async function applyMergeActions(
  rootId: string,
  auditSuggestions: FolderAuditSuggestion[],
  resolveFinalFolderId: (fid: string) => string,
): Promise<number> {
  let applied = 0;
  for (const act of auditSuggestions) {
    if (act.type !== 'merge' || !act.sourceId || !act.targetId || act.sourceId === act.targetId) {
      continue;
    }
    const finalTargetId = resolveFinalFolderId(act.targetId);
    if (finalTargetId === act.sourceId) continue;
    if (await isInsideFolder(finalTargetId, act.sourceId)) continue;

    try {
      const [srcNode] = await chrome.bookmarks.getSubTree(act.sourceId);
      const dstDepth = await measureDepthFromRoot(finalTargetId, rootId);
      if (!srcNode || dstDepth < 0) continue;
      // Guard the 3-level folder depth limit before moving any child so merges remain atomic.
      if (dstDepth + measureNonEmptyChildFolderHeight(srcNode) > 3) continue;

      for (const child of srcNode.children || []) {
        if (!child.url && (await isFolderTrulyEmpty(child.id))) {
          await chrome.bookmarks.removeTree(child.id);
          continue;
        }
        await chrome.bookmarks.move(child.id, { parentId: finalTargetId });
      }
      if (await isFolderTrulyEmpty(act.sourceId)) {
        await chrome.bookmarks.removeTree(act.sourceId);
      }
      applied += 1;
    } catch {}
  }
  return applied;
}

async function applyEmptyDeleteActions(auditSuggestions: FolderAuditSuggestion[]): Promise<number> {
  let applied = 0;
  for (const act of auditSuggestions) {
    if (act.type !== 'delete_empty' || !act.folderId) continue;
    if (await isFolderTrulyEmpty(act.folderId)) {
      try {
        await chrome.bookmarks.removeTree(act.folderId);
        applied += 1;
      } catch {}
    }
  }
  return applied;
}

export interface UnifiedOrganizeApplyResult {
  deletedDup: number;
  renamedOrMoved: number;
  auditApplied: number;
  reorderedFolders: number;
}

export async function applyUnifiedOrganizePlan(params: {
  rootId: string;
  dupDeleteIds: string[];
  auditSuggestions: FolderAuditSuggestion[];
  renameChanges: BookmarkRenameChange[];
  applyOrdering?: boolean;
  scopeFolderIds?: Set<string>;
  folderOrder?: ReadonlyArray<string>;
  bookmarkMeta?: ReadonlyMap<string, BookmarkSortMeta>;
}): Promise<UnifiedOrganizeApplyResult> {
  const {
    rootId,
    dupDeleteIds,
    auditSuggestions,
    renameChanges,
    applyOrdering = false,
    scopeFolderIds,
    folderOrder,
    bookmarkMeta,
  } = params;

  // Always save a local snapshot before mutating bookmarks so any batch apply is reversible.
  await saveSnapshot(rootId, t('snapshotReasonBeforeOrganize'));

  const dupRes = await applyDuplicateCleanup(dupDeleteIds);
  const removedIds = new Set<string>(dupRes.deletedIds);

  // Track bookmarks with explicit moves so create.moveBookmarkIds does not move them twice.
  const explicitMovedIds = new Set<string>();
  for (const r of renameChanges) {
    if (r.nextFolderId && r.nextFolderId !== r.originalFolderId) {
      explicitMovedIds.add(r.id);
    }
  }

  const created = await applyCreateActions(rootId, auditSuggestions, removedIds, explicitMovedIds);
  let auditApplied = created.applied;
  auditApplied += await applyRenameActions(auditSuggestions);
  auditApplied += await applyFolderMoveActions(rootId, auditSuggestions);

  const resolveFinalFolderId = buildMergeResolver(auditSuggestions);
  const resolvedRenameChanges: BookmarkRenameChange[] = renameChanges.map((r) => {
    let nextFolderId = r.nextFolderId;
    if (nextFolderId.startsWith(PLANNED_FOLDER_PREFIX)) {
      // If the user unchecked the planned folder, keep the bookmark in its original folder.
      nextFolderId = created.plannedToRealId.get(nextFolderId) || r.originalFolderId;
    } else if (nextFolderId && nextFolderId !== r.originalFolderId) {
      nextFolderId = resolveFinalFolderId(nextFolderId);
    }
    return { ...r, nextFolderId };
  });

  const renamedOrMoved =
    resolvedRenameChanges.length > 0
      ? await applyBookmarkChanges(resolvedRenameChanges, removedIds)
      : 0;

  auditApplied += await applyMergeActions(rootId, auditSuggestions, resolveFinalFolderId);
  auditApplied += await applyEmptyDeleteActions(auditSuggestions);

  const reorderedFolders = applyOrdering
    ? await applySemanticOrdering({
        rootId,
        scopeFolderIds,
        folderOrder,
        bookmarkMeta,
      })
    : 0;

  return { deletedDup: dupRes.deleted, renamedOrMoved, auditApplied, reorderedFolders };
}

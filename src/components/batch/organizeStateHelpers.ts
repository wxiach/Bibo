import { useEffect, useRef, useState } from 'react';
import type { SelectableAuditRow } from '@/components/batch/OrganizeFolderList';
import {
  hasModelPermission,
  requestModelPermission,
  type BatchRenameSuggestion,
} from '@/lib/ai';
import type { UnifiedOrganizeApplyResult } from '@/lib/batchApply';
import type { BookmarkSortMeta } from '@/lib/bookmarkSort';
import type { DupGroupState } from '@/lib/dedup';
import { t } from '@/lib/i18n';
import {
  buildTransferredDupSuggestion,
  type BookmarkRenameChange,
  type FlatFolderOption,
} from '@/lib/organizePlan';
import {
  hasPublicMetaPermission,
  isPrivateOrInternalHost,
  requestPublicMetaPermissionWithError,
} from '@/lib/pageMetaFetch';

export type OrganizePhase =
  | 'idle'
  | 'running_stage1'
  | 'confirm_folders'
  | 'running_stage2'
  | 'review'
  | 'applying';

export interface EditableBookmarkRow extends BatchRenameSuggestion {
  titleSelected: boolean;
  folderSelected: boolean;
  draftTitle: string;
  draftFolderId: string;
}

export interface OrganizeSummaryCounts {
  dupTotal: number;
  dupSelected: number;
  emptyTotal: number;
  emptySelected: number;
  titleTotal: number;
  titleSelected: number;
  structureTotal: number;
  structureSelected: number;
  moveTotal: number;
  moveSelected: number;
  totalSelected: number;
}

export function computeOrganizeCounts(params: {
  dupStates: DupGroupState[];
  dupDeleteCount: number;
  emptyRows: SelectableAuditRow[];
  structureRows: SelectableAuditRow[];
  titleRows: EditableBookmarkRow[];
  moveRows: EditableBookmarkRow[];
}): OrganizeSummaryCounts {
  const { dupStates, dupDeleteCount, emptyRows, structureRows, titleRows, moveRows } = params;
  const dupTotal = dupStates.reduce((sum, st) => sum + Math.max(0, st.group.entries.length - 1), 0);
  const dupSelected = dupDeleteCount;
  const emptyTotal = emptyRows.length;
  const emptySelected = emptyRows.filter((r) => r.selected).length;
  const titleTotal = titleRows.length;
  const titleSelected = titleRows.filter(
    (r) => r.titleSelected && r.draftTitle.trim() && r.draftTitle.trim() !== r.originalTitle,
  ).length;
  const structureTotal = structureRows.length;
  const structureSelected = structureRows.filter((r) => r.selected).length;
  const moveTotal = moveRows.length;
  const moveSelected = moveRows.filter(
    (r) => r.folderSelected && r.draftFolderId !== r.originalFolderId,
  ).length;

  return {
    dupTotal,
    dupSelected,
    emptyTotal,
    emptySelected,
    titleTotal,
    titleSelected,
    structureTotal,
    structureSelected,
    moveTotal,
    moveSelected,
    totalSelected: dupSelected + emptySelected + titleSelected + structureSelected + moveSelected,
  };
}

export function buildBookmarkChangesToApply(
  rows: EditableBookmarkRow[],
): BookmarkRenameChange[] {
  const changes: BookmarkRenameChange[] = [];
  for (const r of rows) {
    const nextTitle =
      r.titleSelected && r.draftTitle.trim() ? r.draftTitle.trim() : r.originalTitle;
    const nextFolderId = r.folderSelected ? r.draftFolderId : r.originalFolderId;
    if (nextTitle !== r.originalTitle || nextFolderId !== r.originalFolderId) {
      changes.push({
        id: r.id,
        originalTitle: r.originalTitle,
        nextTitle,
        originalFolderId: r.originalFolderId,
        nextFolderId,
      });
    }
  }
  return changes;
}

export function transferDupKeepBookmarkRow(params: {
  rows: EditableBookmarkRow[];
  prevKeepId: string;
  nextEntry: {
    id: string;
    title: string;
    url: string;
    folderId: string;
    folderPath: string;
  };
  folderPathById: Map<string, string>;
  rootId: string;
}): EditableBookmarkRow[] {
  const { rows, prevKeepId, nextEntry, folderPathById, rootId } = params;
  if (rows.some((r) => r.id === nextEntry.id)) return rows;
  const sourceRow = rows.find((r) => r.id === prevKeepId);
  if (!sourceRow) return rows;

  const transferred = buildTransferredDupSuggestion({
    source: {
      suggestedTitle: sourceRow.draftTitle.trim() || sourceRow.suggestedTitle,
      suggestedFolderId: sourceRow.draftFolderId,
      suggestedFolderPath:
        folderPathById.get(sourceRow.draftFolderId) || sourceRow.suggestedFolderPath,
      reason: sourceRow.reason,
    },
    nextEntry,
    rootId,
    includeRename: true,
    includeCategory: true,
  });

  return [
    ...rows,
    {
      ...transferred,
      titleSelected: transferred.titleChanged && sourceRow.titleSelected,
      folderSelected: transferred.folderChanged && sourceRow.folderSelected,
      draftTitle: transferred.suggestedTitle,
      draftFolderId: transferred.suggestedFolderId,
    },
  ];
}

export function buildBookmarkSortMetaMap(
  rows: ReadonlyArray<EditableBookmarkRow>,
): Map<string, BookmarkSortMeta> {
  const map = new Map<string, BookmarkSortMeta>();
  for (const r of rows) {
    if (r.topic || r.rank) {
      map.set(r.id, { topic: r.topic || '', rank: r.rank || 2 });
    }
  }
  return map;
}

export function useOrganizePermissions() {
  const hasModelRef = useRef(false);
  const hasPublicMetaRef = useRef(false);
  const [hasPublicMeta, setHasPublicMeta] = useState(true);
  const [grantingPublicMeta, setGrantingPublicMeta] = useState(false);

  useEffect(() => {
    const syncPerms = () => {
      void hasModelPermission().then((ok) => {
        hasModelRef.current = ok;
      });
      void hasPublicMetaPermission().then((ok) => {
        hasPublicMetaRef.current = ok;
        setHasPublicMeta(ok);
      });
    };
    syncPerms();
    if (typeof chrome === 'undefined' || !chrome.permissions) return;
    chrome.permissions.onAdded?.addListener(syncPerms);
    chrome.permissions.onRemoved?.addListener(syncPerms);
    return () => {
      chrome.permissions.onAdded?.removeListener(syncPerms);
      chrome.permissions.onRemoved?.removeListener(syncPerms);
    };
  }, []);

  // Must be invoked synchronously inside the click handler before any await to preserve the user gesture.
  const requestStartPermissions = (
    aiReady: boolean,
    items: ReadonlyArray<{ url: string }>,
  ): {
    modelPermPromise: Promise<boolean> | null;
    publicMetaPermPromise: Promise<{ granted: boolean; error?: string }> | null;
    cachedPublicMeta: boolean;
  } => {
    if (!aiReady) {
      return { modelPermPromise: null, publicMetaPermPromise: null, cachedPublicMeta: false };
    }
    if (!hasModelRef.current) {
      // Request required AI API permission separately so declining optional all-sites access never blocks AI organize.
      const modelPermPromise = requestModelPermission().then((ok) => {
        hasModelRef.current = ok;
        return ok;
      });
      return {
        modelPermPromise,
        publicMetaPermPromise: null,
        cachedPublicMeta: hasPublicMetaRef.current,
      };
    }
    const hasPublic = items.some((it) => !isPrivateOrInternalHost(it.url));
    if (hasPublic && !hasPublicMetaRef.current) {
      return {
        modelPermPromise: null,
        publicMetaPermPromise: requestPublicMetaPermissionWithError(),
        cachedPublicMeta: false,
      };
    }
    return {
      modelPermPromise: null,
      publicMetaPermPromise: null,
      cachedPublicMeta: hasPublicMetaRef.current,
    };
  };

  const setPublicMetaPermitted = (ok: boolean) => {
    hasPublicMetaRef.current = ok;
    setHasPublicMeta(ok);
  };

  const grantPublicMetaNow = async (): Promise<{ granted: boolean; error?: string }> => {
    if (grantingPublicMeta) return { granted: hasPublicMetaRef.current };
    setGrantingPublicMeta(true);
    const res = await requestPublicMetaPermissionWithError();
    hasPublicMetaRef.current = res.granted;
    setHasPublicMeta(res.granted);
    setGrantingPublicMeta(false);
    return res;
  };

  return {
    hasPublicMeta,
    grantingPublicMeta,
    requestStartPermissions,
    setPublicMetaPermitted,
    grantPublicMetaNow,
  };
}

export function formatApplySummary(res: UnifiedOrganizeApplyResult): string {
  const parts: string[] = [];
  if (res.deletedDup > 0) parts.push(t('organizeSummaryDup', res.deletedDup));
  if (res.auditApplied > 0) parts.push(t('organizeSummaryAudit', res.auditApplied));
  if (res.renamedOrMoved > 0) parts.push(t('organizeSummaryBookmarks', res.renamedOrMoved));
  if (res.reorderedFolders > 0) parts.push(t('organizeSummaryReordered', res.reorderedFolders));
  return parts.length > 0
    ? t('organizeSummaryPrefix', parts.join(t('organizeSummarySep')))
    : t('organizeSummaryDone');
}

export function buildFooterSummaryParts(counts: OrganizeSummaryCounts): string[] {
  const parts: string[] = [];
  if (counts.dupSelected > 0) parts.push(t('organizeFooterDup', counts.dupSelected));
  if (counts.emptySelected > 0) parts.push(t('organizeFooterEmpty', counts.emptySelected));
  if (counts.titleSelected > 0) parts.push(t('organizeFooterTitle', counts.titleSelected));
  if (counts.structureSelected > 0) parts.push(t('organizeFooterStructure', counts.structureSelected));
  if (counts.moveSelected > 0) parts.push(t('organizeFooterMove', counts.moveSelected));
  return parts;
}

export function toggleAllDupStates(states: DupGroupState[], next: boolean): DupGroupState[] {
  return states.map((st) => {
    const nextDel: Record<string, boolean> = {};
    for (const id of Object.keys(st.selectedDelete)) nextDel[id] = next;
    return { ...st, selectedDelete: nextDel };
  });
}

export function clearPlannedFolderRefs(
  rows: EditableBookmarkRow[],
  removedIds: Set<string>,
): EditableBookmarkRow[] {
  return rows.map((row) =>
    removedIds.has(row.draftFolderId)
      ? { ...row, draftFolderId: row.originalFolderId, folderSelected: false }
      : row,
  );
}

export function mergeSelectableFolders(
  projectedFolders: ReadonlyArray<FlatFolderOption>,
  flatFolders: ReadonlyArray<FlatFolderOption>,
): FlatFolderOption[] {
  const out: FlatFolderOption[] = [...projectedFolders];
  const seen = new Set(out.map((f) => f.id));
  for (const f of flatFolders) {
    if (!seen.has(f.id)) {
      seen.add(f.id);
      out.push(f);
    }
  }
  return out;
}

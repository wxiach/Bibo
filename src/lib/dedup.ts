import { hostOf, isLink } from './bookmarks.ts';
import { t } from './i18n.ts';
import { normalizeUrlForDedup } from './urlRules.ts';

export interface DuplicateEntry {
  id: string;
  title: string;
  url: string;
  folderId: string;
  folderPath: string;
  isRoot: boolean;
  dateAdded: number;
  order: number;
}

export interface DuplicateGroup {
  key: string;
  url: string;
  host: string;
  entries: DuplicateEntry[];
  defaultKeepId: string;
}

export interface DuplicateScanResult {
  groups: DuplicateGroup[];
  groupCount: number;
  extraCount: number;
}

export interface DuplicateCleanupResult {
  deleted: number;
  deletedIds: string[];
}

export interface DupGroupState {
  group: DuplicateGroup;
  keepId: string;
  selectedDelete: Record<string, boolean>;
}

function sortDuplicateEntries(entries: DuplicateEntry[]): DuplicateEntry[] {
  return [...entries].sort((a, b) => {
    // Treat root bookmarks as toolbar shortcuts and keep them over subfolder duplicates.
    if (a.isRoot !== b.isRoot) return a.isRoot ? -1 : 1;
    const aTime = a.dateAdded > 0 ? a.dateAdded : Number.POSITIVE_INFINITY;
    const bTime = b.dateAdded > 0 ? b.dateAdded : Number.POSITIVE_INFINITY;
    if (aTime !== bTime) return aTime - bTime;
    return a.order - b.order;
  });
}

export function scanDuplicateBookmarks(rootNode: chrome.bookmarks.BookmarkTreeNode): DuplicateScanResult {
  const byKey = new Map<string, DuplicateEntry[]>();
  let order = 0;

  const walk = (node: chrome.bookmarks.BookmarkTreeNode, path: string, isRootLevel: boolean) => {
    for (const child of node.children || []) {
      if (isLink(child)) {
        const normKey = normalizeUrlForDedup(child.url);
        const list = byKey.get(normKey) || [];
        list.push({
          id: child.id,
          title: child.title || hostOf(child.url) || child.url,
          url: child.url,
          folderId: node.id,
          folderPath: path,
          isRoot: isRootLevel,
          dateAdded: child.dateAdded || 0,
          order: order++,
        });
        byKey.set(normKey, list);
      } else if (!child.url) {
        const name = child.title || t('untitledFolder');
        const nextPath = isRootLevel ? name : `${path} / ${name}`;
        walk(child, nextPath, false);
      }
    }
  };

  walk(rootNode, t('rootFolderLabel'), true);

  const groups: DuplicateGroup[] = [];
  for (const [normKey, list] of byKey) {
    if (list.length < 2) continue;
    const entries = sortDuplicateEntries(list);
    const repUrl = entries[0].url;
    groups.push({
      key: normKey,
      url: repUrl,
      host: hostOf(repUrl),
      entries,
      defaultKeepId: entries[0].id,
    });
  }

  const extraCount = groups.reduce((acc, g) => acc + (g.entries.length - 1), 0);
  return {
    groups,
    groupCount: groups.length,
    extraCount,
  };
}

export function buildInitialDupStates(groups: DuplicateGroup[]): DupGroupState[] {
  return groups.map((group) => {
    const selectedDelete: Record<string, boolean> = {};
    for (const entry of group.entries) {
      if (entry.id === group.defaultKeepId) continue;
      selectedDelete[entry.id] = true;
    }
    return { group, keepId: group.defaultKeepId, selectedDelete };
  });
}

export function switchDupGroupKeep(
  states: DupGroupState[],
  groupKey: string,
  nextKeepId: string,
): DupGroupState[] {
  return states.map((st) => {
    if (st.group.key !== groupKey || st.keepId === nextKeepId) return st;
    const oldKeepId = st.keepId;
    const nextDel: Record<string, boolean> = { ...st.selectedDelete };
    delete nextDel[nextKeepId];
    nextDel[oldKeepId] = true;
    return { ...st, keepId: nextKeepId, selectedDelete: nextDel };
  });
}

export function toggleDupGroupEntry(
  states: DupGroupState[],
  groupKey: string,
  entryId: string,
  selected: boolean,
): DupGroupState[] {
  return states.map((st) => {
    if (st.group.key !== groupKey || !(entryId in st.selectedDelete)) return st;
    return { ...st, selectedDelete: { ...st.selectedDelete, [entryId]: selected } };
  });
}

export function collectDupDeleteIds(states: DupGroupState[]): string[] {
  const ids: string[] = [];
  for (const st of states) {
    for (const entry of st.group.entries) {
      if (entry.id !== st.keepId && st.selectedDelete[entry.id]) ids.push(entry.id);
    }
  }
  return ids;
}

export async function applyDuplicateCleanup(idsToDelete: string[]): Promise<DuplicateCleanupResult> {
  if (
    !idsToDelete.length ||
    typeof chrome === 'undefined' ||
    typeof chrome.bookmarks?.remove !== 'function'
  ) {
    return { deleted: 0, deletedIds: [] };
  }

  const seen = new Set<string>();
  const deletedIds: string[] = [];

  for (const id of idsToDelete) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    try {
      await chrome.bookmarks.remove(id);
      deletedIds.push(id);
    } catch {}
  }

  return { deleted: deletedIds.length, deletedIds };
}

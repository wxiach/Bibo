import { hostOf, isInboxFolderTitle, isLink } from './bookmarks.ts';

export interface BookmarkSortMeta {
  topic: string;
  rank: number;
}

export interface SortableChild {
  id: string;
  title: string;
  url?: string;
  isFolder: boolean;
  originalIndex: number;
}

function normalizeTopic(raw: string | undefined): string {
  return String(raw || '')
    .trim()
    .toLowerCase();
}

function normalizeRank(raw: number | undefined): number {
  if (raw === 1 || raw === 2 || raw === 3) return raw;
  return 2;
}

function compareText(a: string, b: string): number {
  return a.localeCompare(b, 'zh-Hans-CN', { sensitivity: 'base', numeric: true });
}

export function computeOrderedChildIds(
  children: ReadonlyArray<SortableChild>,
  opts: {
    folderOrder?: ReadonlyArray<string>;
    bookmarkMeta?: ReadonlyMap<string, BookmarkSortMeta>;
  } = {},
): string[] {
  const folderRank = new Map<string, number>();
  for (let i = 0; i < (opts.folderOrder?.length || 0); i += 1) {
    const id = opts.folderOrder![i];
    if (id && !folderRank.has(id)) folderRank.set(id, i);
  }

  const folders = children.filter((c) => c.isFolder);
  const links = children.filter((c) => !c.isFolder);

  const compareFolders = (a: SortableChild, b: SortableChild): number => {
    const ra = folderRank.get(a.id);
    const rb = folderRank.get(b.id);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return a.originalIndex - b.originalIndex;
  };

  const regularFolders = folders.filter((f) => !isInboxFolderTitle(f.title)).sort(compareFolders);
  const inboxFolders = folders.filter((f) => isInboxFolderTitle(f.title)).sort(compareFolders);
  const sortedFolders = [...regularFolders, ...inboxFolders];

  // Compute each semantic topic group's earliest appearance & strongest priority so similar sites cluster cleanly.
  const metaMap = opts.bookmarkMeta || new Map<string, BookmarkSortMeta>();
  const topicStats = new Map<string, { bestRank: number; count: number; firstIndex: number }>();

  for (const item of links) {
    const meta = metaMap.get(item.id);
    const key = normalizeTopic(meta?.topic) || `__host__:${hostOf(item.url)}`;
    const rank = normalizeRank(meta?.rank);
    const existing = topicStats.get(key);
    if (!existing) {
      topicStats.set(key, { bestRank: rank, count: 1, firstIndex: item.originalIndex });
    } else {
      existing.bestRank = Math.min(existing.bestRank, rank);
      existing.count += 1;
      existing.firstIndex = Math.min(existing.firstIndex, item.originalIndex);
    }
  }

  const sortedLinks = [...links].sort((a, b) => {
    const ma = metaMap.get(a.id);
    const mb = metaMap.get(b.id);
    const ta = normalizeTopic(ma?.topic) || `__host__:${hostOf(a.url)}`;
    const tb = normalizeTopic(mb?.topic) || `__host__:${hostOf(b.url)}`;

    if (ta !== tb) {
      const sa = topicStats.get(ta)!;
      const sb = topicStats.get(tb)!;
      if (sa.bestRank !== sb.bestRank) return sa.bestRank - sb.bestRank;
      if (sa.count !== sb.count) return sb.count - sa.count;
      return sa.firstIndex - sb.firstIndex;
    }

    const ra = normalizeRank(ma?.rank);
    const rb = normalizeRank(mb?.rank);
    if (ra !== rb) return ra - rb;
    const byTitle = compareText(a.title, b.title);
    if (byTitle !== 0) return byTitle;
    return a.originalIndex - b.originalIndex;
  });

  return [...sortedFolders, ...sortedLinks].map((c) => c.id);
}

export function hasOrderChanged(
  currentIds: ReadonlyArray<string>,
  desiredIds: ReadonlyArray<string>,
): boolean {
  if (currentIds.length !== desiredIds.length) return false;
  for (let i = 0; i < currentIds.length; i += 1) {
    if (currentIds[i] !== desiredIds[i]) return true;
  }
  return false;
}

function toSortableChildren(node: chrome.bookmarks.BookmarkTreeNode): SortableChild[] {
  const out: SortableChild[] = [];
  const kids = node.children || [];
  for (let i = 0; i < kids.length; i += 1) {
    const c = kids[i];
    if (isLink(c)) {
      out.push({
        id: c.id,
        title: (c.title || c.url || '').trim(),
        url: c.url,
        isFolder: false,
        originalIndex: i,
      });
    } else if (!c.url) {
      out.push({
        id: c.id,
        title: (c.title || '').trim(),
        isFolder: true,
        originalIndex: i,
      });
    }
  }
  return out;
}

export async function applySemanticOrdering(params: {
  rootId: string;
  scopeFolderIds?: Set<string>;
  folderOrder?: ReadonlyArray<string>;
  bookmarkMeta?: ReadonlyMap<string, BookmarkSortMeta>;
}): Promise<number> {
  if (
    typeof chrome === 'undefined' ||
    typeof chrome.bookmarks?.getSubTree !== 'function' ||
    typeof chrome.bookmarks?.move !== 'function'
  ) {
    return 0;
  }

  const { rootId, scopeFolderIds, folderOrder, bookmarkMeta } = params;
  const [rootNode] = await chrome.bookmarks.getSubTree(rootId);
  if (!rootNode) return 0;

  const targetFolders: chrome.bookmarks.BookmarkTreeNode[] = [];
  const walk = (node: chrome.bookmarks.BookmarkTreeNode) => {
    if (!scopeFolderIds || scopeFolderIds.has(node.id)) {
      targetFolders.push(node);
    }
    for (const c of node.children || []) {
      if (!c.url) walk(c);
    }
  };
  walk(rootNode);

  let reorderedFolders = 0;
  for (const folder of targetFolders) {
    const sortable = toSortableChildren(folder);
    if (sortable.length < 2) continue;

    const currentIds = sortable.map((c) => c.id);
    const desiredIds = computeOrderedChildIds(sortable, { folderOrder, bookmarkMeta });
    if (!hasOrderChanged(currentIds, desiredIds)) continue;

    // Move items into their target index sequentially; Chrome shifts sibling indices automatically.
    let movedAny = false;
    for (let idx = 0; idx < desiredIds.length; idx += 1) {
      try {
        await chrome.bookmarks.move(desiredIds[idx], { parentId: folder.id, index: idx });
        movedAny = true;
      } catch {}
    }
    if (movedAny) reorderedFolders += 1;
  }

  return reorderedFolders;
}

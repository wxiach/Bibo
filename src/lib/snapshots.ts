import { findNode, hostOf, isHttpUrl, isLink } from './bookmarks.ts';
import { t } from './i18n.ts';
import { hasBookmarksApi } from './storage.ts';
import type { SnapshotBookmark, SnapshotData, SnapshotFolder } from './types.ts';

export const SNAPSHOTS_STORAGE_KEY = 'bibo_snapshots';
const LEGACY_SNAPSHOTS_STORAGE_KEYS = ['puffin_snapshots', 'neattab_snapshots'] as const;
const MAX_SNAPSHOTS = 10;

export interface SnapshotStats {
  folderCount: number;
  itemCount: number;
}

export interface BookmarkSnapshot {
  id: string;
  createdAt: number;
  reason: string;
  stats: SnapshotStats;
  data: SnapshotData;
}

function serializeFolder(node: chrome.bookmarks.BookmarkTreeNode, depth: number): SnapshotFolder {
  const items: SnapshotBookmark[] = [];
  const children: SnapshotFolder[] = [];
  for (const c of node.children || []) {
    if (isLink(c)) {
      items.push({ title: (c.title || '').trim() || hostOf(c.url), url: c.url });
    } else if (!c.url) {
      children.push(serializeFolder(c, depth + 1));
    }
  }
  const out: SnapshotFolder = { title: (node.title || t('untitled')).trim(), items };
  if (depth === 1 || children.length > 0) out.children = children;
  return out;
}

export function buildSnapshotData(rootNode: chrome.bookmarks.BookmarkTreeNode): SnapshotData {
  const loose: SnapshotBookmark[] = [];
  const folders: SnapshotFolder[] = [];

  for (const child of rootNode.children || []) {
    if (isLink(child)) {
      loose.push({ title: (child.title || '').trim() || hostOf(child.url), url: child.url });
      continue;
    }
    if (child.url) continue;
    folders.push(serializeFolder(child, 1));
  }

  return {
    version: 1,
    root: (rootNode.title || t('bookmarksBarFallback')).trim(),
    exportedAt: new Date().toISOString(),
    loose,
    folders,
  };
}

export function countSnapshotStats(data: SnapshotData): SnapshotStats {
  let folderCount = 0;
  let itemCount = Array.isArray(data.loose) ? data.loose.length : 0;

  const walk = (list: SnapshotFolder[]) => {
    for (const f of list) {
      folderCount += 1;
      itemCount += f.items.length;
      if (f.children?.length) walk(f.children);
    }
  };
  walk(Array.isArray(data.folders) ? data.folders : []);

  return { folderCount, itemCount };
}

export function appendSnapshotList(
  existing: BookmarkSnapshot[],
  next: BookmarkSnapshot,
  limit = MAX_SNAPSHOTS,
): BookmarkSnapshot[] {
  return [next, ...existing.filter((item) => item.id !== next.id)].slice(0, limit);
}

function storageAvailable(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    typeof chrome.storage?.local?.get === 'function' &&
    typeof chrome.storage?.local?.set === 'function'
  );
}

function normalizeStoredSnapshots(raw: unknown): BookmarkSnapshot[] {
  if (!Array.isArray(raw)) return [];
  const valid: BookmarkSnapshot[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<BookmarkSnapshot>;
    if (!rec.id || !rec.data || typeof rec.createdAt !== 'number') continue;
    valid.push({
      id: String(rec.id),
      createdAt: rec.createdAt,
      reason: String(rec.reason || t('snapshotReasonManual')),
      stats: countSnapshotStats(rec.data),
      data: rec.data,
    });
  }
  return valid.sort((a, b) => b.createdAt - a.createdAt);
}

async function writeSnapshots(list: BookmarkSnapshot[]): Promise<void> {
  if (!storageAvailable()) return;
  await chrome.storage.local.set({ [SNAPSHOTS_STORAGE_KEY]: list.slice(0, MAX_SNAPSHOTS) });
  if (typeof chrome.storage.local.remove === 'function') {
    await chrome.storage.local.remove([...LEGACY_SNAPSHOTS_STORAGE_KEYS]);
  }
}

export async function listSnapshots(): Promise<BookmarkSnapshot[]> {
  if (!storageAvailable()) return [];
  try {
    const res = await chrome.storage.local.get([
      SNAPSHOTS_STORAGE_KEY,
      ...LEGACY_SNAPSHOTS_STORAGE_KEYS,
    ]);
    const current = normalizeStoredSnapshots(res[SNAPSHOTS_STORAGE_KEY]);
    if (current.length > 0 || res[SNAPSHOTS_STORAGE_KEY] !== undefined) return current;

    // Migrate legacy storage keys so snapshots survive the extension rename.
    for (const legacyKey of LEGACY_SNAPSHOTS_STORAGE_KEYS) {
      const legacy = normalizeStoredSnapshots(res[legacyKey]);
      if (legacy.length > 0) {
        await writeSnapshots(legacy);
        return legacy;
      }
    }
    return [];
  } catch {
    return [];
  }
}

export async function saveSnapshot(
  rootId: string,
  reason: string,
): Promise<BookmarkSnapshot | null> {
  if (!hasBookmarksApi()) return null;

  const [treeRoot] = await chrome.bookmarks.getTree();
  const rootNode = findNode(treeRoot, rootId) || (treeRoot.children || [])[0];
  if (!rootNode) return null;

  const data = buildSnapshotData(rootNode);
  const now = Date.now();
  const snapshot: BookmarkSnapshot = {
    id: `snap_${now}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: now,
    reason: reason.trim() || t('snapshotReasonManual'),
    stats: countSnapshotStats(data),
    data,
  };

  const existing = await listSnapshots();
  const nextList = appendSnapshotList(existing, snapshot);
  await writeSnapshots(nextList);
  return snapshot;
}

export async function deleteSnapshot(id: string): Promise<BookmarkSnapshot[]> {
  const existing = await listSnapshots();
  const nextList = existing.filter((s) => s.id !== id);
  await writeSnapshots(nextList);
  return nextList;
}

function indexExistingBookmarks(
  node: chrome.bookmarks.BookmarkTreeNode,
  pool: Map<string, chrome.bookmarks.BookmarkTreeNode[]>,
  nonHttpSpecials: chrome.bookmarks.BookmarkTreeNode[],
): void {
  for (const c of node.children || []) {
    if (isLink(c)) {
      const list = pool.get(c.url) || [];
      list.push(c);
      pool.set(c.url, list);
    } else if (c.url) {
      nonHttpSpecials.push(c);
    } else {
      indexExistingBookmarks(c, pool, nonHttpSpecials);
    }
  }
}

type MovedBackup = { id: string; parentId: string; title: string };

async function rollbackTempRestore(movedBackups: MovedBackup[], tmpId: string): Promise<void> {
  // Move reused nodes back and clean up the staging folder if staging fails midway.
  for (const backup of movedBackups) {
    try {
      await chrome.bookmarks.move(backup.id, { parentId: backup.parentId });
      await chrome.bookmarks.update(backup.id, { title: backup.title });
    } catch {}
  }
  try {
    await chrome.bookmarks.removeTree(tmpId);
  } catch {}
}

async function replaceRootWithStagedTree(rootId: string, tmpId: string): Promise<void> {
  const [treeAfterStage] = await chrome.bookmarks.getTree();
  const freshRoot = findNode(treeAfterStage, rootId);
  for (const c of freshRoot?.children || []) {
    if (c.id === tmpId) continue;
    if (c.url) await chrome.bookmarks.remove(c.id);
    else await chrome.bookmarks.removeTree(c.id);
  }

  const [treeBeforePromote] = await chrome.bookmarks.getTree();
  const freshTmp = findNode(treeBeforePromote, tmpId);
  for (const c of freshTmp?.children || []) {
    await chrome.bookmarks.move(c.id, { parentId: rootId });
  }
  await chrome.bookmarks.remove(tmpId);
}

export async function restoreSnapshotData(rootId: string, data: SnapshotData): Promise<void> {
  if (!hasBookmarksApi()) throw new Error(t('snapshotErrNotExtension'));

  const [treeRoot] = await chrome.bookmarks.getTree();
  const rootNode = findNode(treeRoot, rootId) || (treeRoot.children || [])[0];
  if (!rootNode) throw new Error(t('snapshotErrNoRoot'));

  const pool = new Map<string, chrome.bookmarks.BookmarkTreeNode[]>();
  const specialBookmarks: chrome.bookmarks.BookmarkTreeNode[] = [];
  indexExistingBookmarks(rootNode, pool, specialBookmarks);

  const movedBackups: MovedBackup[] = [];

  const moveWithBackup = async (node: chrome.bookmarks.BookmarkTreeNode, parentId: string) => {
    movedBackups.push({
      id: node.id,
      parentId: node.parentId || rootNode.id,
      title: node.title || '',
    });
    await chrome.bookmarks.move(node.id, { parentId });
  };

  const placeItem = async (parentId: string, item: SnapshotBookmark) => {
    const queue = pool.get(item.url);
    if (queue && queue.length > 0) {
      const reused = queue.shift()!;
      await moveWithBackup(reused, parentId);
      if ((reused.title || '') !== item.title) {
        await chrome.bookmarks.update(reused.id, { title: item.title });
      }
      return;
    }
    await chrome.bookmarks.create({ parentId, title: item.title, url: item.url });
  };

  const createTree = async (parentId: string, folderList: SnapshotFolder[]) => {
    for (const f of folderList) {
      const created = await chrome.bookmarks.create({ parentId, title: f.title });
      for (const it of f.items || []) await placeItem(created.id, it);
      if (f.children?.length) await createTree(created.id, f.children);
    }
  };

  const tmp = await chrome.bookmarks.create({ parentId: rootNode.id, title: '_bibo_restore_tmp_' });
  try {
    for (const it of data.loose || []) await placeItem(tmp.id, it);
    await createTree(tmp.id, data.folders || []);

    // Preserve non-HTTP bookmarks (such as javascript: or browser-internal pages) not covered by the snapshot.
    for (const list of pool.values()) {
      for (const leftover of list) {
        if (!isHttpUrl(leftover.url)) {
          await moveWithBackup(leftover, tmp.id);
        }
      }
    }
    for (const special of specialBookmarks) {
      await moveWithBackup(special, tmp.id);
    }
  } catch (err) {
    await rollbackTempRestore(movedBackups, tmp.id);
    throw err;
  }

  await replaceRootWithStagedTree(rootNode.id, tmp.id);
}

export async function restoreSnapshot(rootId: string, snapshot: BookmarkSnapshot): Promise<void> {
  await saveSnapshot(rootId, t('snapshotReasonBeforeRestore'));
  await restoreSnapshotData(rootId, snapshot.data);
}

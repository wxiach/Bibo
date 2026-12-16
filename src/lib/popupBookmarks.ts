import { isLink } from './bookmarks.ts';
import type { FlatFolder } from './types.ts';
import { normalizeUrlForDedup } from './urlRules.ts';

export function findExistingBookmarkByNormUrl(
  root: chrome.bookmarks.BookmarkTreeNode,
  targetUrl: string,
): chrome.bookmarks.BookmarkTreeNode | null {
  const targetNorm = normalizeUrlForDedup(targetUrl);
  if (!targetNorm) return null;

  let rootMatch: chrome.bookmarks.BookmarkTreeNode | null = null;
  let folderMatch: chrome.bookmarks.BookmarkTreeNode | null = null;

  const walk = (node: chrome.bookmarks.BookmarkTreeNode, isRootLevel: boolean) => {
    for (const c of node.children || []) {
      if (isLink(c)) {
        if (normalizeUrlForDedup(c.url) === targetNorm) {
          if (isRootLevel) {
            if (!rootMatch) rootMatch = c;
          } else if (!folderMatch) {
            folderMatch = c;
          }
        }
      } else if (!c.url) {
        walk(c, false);
      }
    }
  };
  walk(root, true);

  return rootMatch || folderMatch;
}

export function pickDefaultFolderId(
  folderList: FlatFolder[],
  rootId: string,
  lastFolderId: string,
): string {
  const lastFolder = folderList.find((f) => f.id === lastFolderId);
  if (lastFolder) return lastFolder.id;

  const firstFolder =
    folderList.find((f) => !f.isRoot && !f.hasChildren) ||
    folderList.find((f) => !f.isRoot) ||
    folderList[0];

  return firstFolder ? firstFolder.id : rootId;
}

export function buildCandidateFolders(
  folderList: FlatFolder[],
  preferredIds: Array<string | undefined>,
  maxCount = 3,
): FlatFolder[] {
  const byId = new Map(folderList.map((f) => [f.id, f]));
  const result: FlatFolder[] = [];
  const seen = new Set<string>();

  const pushIfValid = (folder: FlatFolder | undefined) => {
    if (!folder || seen.has(folder.id)) return;
    seen.add(folder.id);
    result.push(folder);
  };

  for (const id of preferredIds) {
    if (!id) continue;
    pushIfValid(byId.get(id));
    if (result.length >= maxCount) return result;
  }

  for (const f of folderList) {
    if (f.isRoot) continue;
    if (!f.hasChildren) {
      pushIfValid(f);
      if (result.length >= maxCount) return result;
    }
  }

  for (const f of folderList) {
    if (f.isRoot) continue;
    pushIfValid(f);
    if (result.length >= maxCount) return result;
  }

  return result;
}

export async function savePopupBookmark(params: {
  existing: chrome.bookmarks.BookmarkTreeNode | null;
  parentId: string;
  title: string;
  url: string;
}): Promise<void> {
  const { existing, parentId, title, url } = params;
  if (existing) {
    const patch: { title?: string; url?: string } = {};
    if (title !== existing.title) patch.title = title;
    if (url !== existing.url) patch.url = url;
    if (Object.keys(patch).length > 0) await chrome.bookmarks.update(existing.id, patch);
    if (parentId !== existing.parentId) await chrome.bookmarks.move(existing.id, { parentId });
    return;
  }
  await chrome.bookmarks.create({ parentId, title, url });
}

export async function removePopupBookmark(id: string): Promise<void> {
  await chrome.bookmarks.remove(id);
}

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  batchSuggestRenames,
  chunkItemsByFolder,
  MODEL_ORIGIN,
  parseJsonLoose,
  shouldSuppressTitleChurn,
  suggestBookmarkWithAi,
  testModelConnection,
  validateFolderAuditSuggestions,
} from '../src/lib/ai.ts';
import { callModelJson } from '../src/lib/aiClient.ts';
import { applyUnifiedOrganizePlan, isFolderTrulyEmpty } from '../src/lib/batchApply.ts';
import {
  attachContextToItems,
  BOOKMARK_CONTEXT_STORAGE_KEY,
  clearBookmarkContexts,
  contextKeyForUrl,
  countRichBookmarkContexts,
  deleteBookmarkContextKey,
  isContextFreshForFetch,
  isIconRefreshFresh,
  loadBookmarkContexts,
  mergeBookmarkContextEntry,
  saveBookmarkContextsPatch,
  updateBookmarkContextSummary,
} from '../src/lib/bookmarkContextStore.ts';
import {
  isSafeUrlForIconRefresh,
  pixelsEqual,
  refreshSingleUrlInBackgroundTab,
} from '../src/lib/faviconRefresh.ts';
import {
  analyzeFolderDiagnostics,
  appendDeterministicStructureSuggestions,
} from '../src/lib/folderDiagnostics.ts';
import {
  applySemanticOrdering,
  computeOrderedChildIds,
  hasOrderChanged,
} from '../src/lib/bookmarkSort.ts';
import { scoreVisualHeadingCandidate } from '../src/lib/pageContext.ts';
import {
  fetchPublicPageMeta,
  isPrivateOrInternalHost,
  parseHtmlMetadata,
} from '../src/lib/pageMetaFetch.ts';
import {
  buildRootTree,
  findNode,
  hostOf,
  isHttpUrl,
  isInsideFolder,
  isLink,
} from '../src/lib/bookmarks.ts';
import {
  applyDuplicateCleanup,
  buildInitialDupStates,
  collectDupDeleteIds,
  scanDuplicateBookmarks,
  switchDupGroupKeep,
  toggleDupGroupEntry,
} from '../src/lib/dedup.ts';
import { classifyIconPixels } from '../src/lib/iconTone.ts';
import { t } from '../src/lib/i18n.ts';
import {
  buildProjectedFolders,
  buildTransferredDupSuggestion,
  collectAuditFolders,
  collectFlatFolders,
  collectScopeItems,
  PLANNED_FOLDER_PREFIX,
  preserveRootShortcuts,
  projectItemsForConfirmedStructure,
  restoreProjectedBatchOriginals,
  scanEmptyFolders,
} from '../src/lib/organizePlan.ts';
import {
  runOrganizeStage1,
  runOrganizeStage2,
} from '../src/lib/organizeRunner.ts';
import {
  buildCandidateFolders,
  findExistingBookmarkByNormUrl,
  pickDefaultFolderId,
} from '../src/lib/popupBookmarks.ts';
import {
  appendSnapshotList,
  buildSnapshotData,
  countSnapshotStats,
  listSnapshots,
  restoreSnapshotData,
  SNAPSHOTS_STORAGE_KEY,
  type BookmarkSnapshot,
} from '../src/lib/snapshots.ts';
import { getExtensionVersion, normalizePrefs, resolveTheme } from '../src/lib/storage.ts';
import { buildFolders, normalizeUrlForDedup, parseUrl } from '../src/lib/urlRules.ts';

type Node = chrome.bookmarks.BookmarkTreeNode;

function createMockChrome(initialRoot: Node, opts: { failCreateUrl?: string } = {}) {
  let seq = 1000;
  const tree: Node = { id: '0', title: '', children: [structuredClone(initialRoot)] };

  const findById = (cur: Node, id: string): Node | null => {
    if (cur.id === id) return cur;
    for (const c of cur.children || []) {
      const hit = findById(c, id);
      if (hit) return hit;
    }
    return null;
  };

  const findParentAndIdx = (
    cur: Node,
    id: string,
  ): { parent: Node; idx: number; node: Node } | null => {
    const kids = cur.children || [];
    for (let i = 0; i < kids.length; i += 1) {
      if (kids[i].id === id) return { parent: cur, idx: i, node: kids[i] };
      const hit = findParentAndIdx(kids[i], id);
      if (hit) return hit;
    }
    return null;
  };

  return {
    getRoot: () => tree.children![0],
    api: {
      bookmarks: {
        getTree: async () => [structuredClone(tree)],
        get: async (id: string) => {
          const hit = findById(tree, id);
          return hit ? [structuredClone(hit)] : [];
        },
        getSubTree: async (id: string) => {
          const hit = findById(tree, id);
          return hit ? [structuredClone(hit)] : [];
        },
        create: async (details: chrome.bookmarks.BookmarkCreateArg) => {
          if (opts.failCreateUrl && details.url === opts.failCreateUrl) {
            throw new Error('simulated invalid url');
          }
          const parent = findById(tree, details.parentId || '1');
          if (!parent) throw new Error('parent not found');
          const node: Node = {
            id: String(++seq),
            parentId: parent.id,
            title: details.title || '',
            dateAdded: Date.now(),
            ...(details.url ? { url: details.url } : { children: [] }),
          };
          parent.children = parent.children || [];
          const idx =
            typeof details.index === 'number'
              ? Math.min(details.index, parent.children.length)
              : parent.children.length;
          parent.children.splice(idx, 0, node);
          return structuredClone(node);
        },
        update: async (id: string, changes: { title?: string; url?: string }) => {
          const node = findById(tree, id);
          if (!node) throw new Error('not found');
          if (changes.title !== undefined) node.title = changes.title;
          if (changes.url !== undefined) node.url = changes.url;
          return structuredClone(node);
        },
        move: async (id: string, dest: { parentId?: string; index?: number }) => {
          const hit = findParentAndIdx(tree, id);
          if (!hit) throw new Error('not found');
          hit.parent.children!.splice(hit.idx, 1);
          const target = findById(tree, dest.parentId || hit.parent.id);
          if (!target) throw new Error('target not found');
          target.children = target.children || [];
          hit.node.parentId = target.id;
          const idx =
            typeof dest.index === 'number'
              ? Math.min(dest.index, target.children.length)
              : target.children.length;
          target.children.splice(idx, 0, hit.node);
          return structuredClone(hit.node);
        },
        remove: async (id: string) => {
          const hit = findParentAndIdx(tree, id);
          if (hit) hit.parent.children!.splice(hit.idx, 1);
        },
        removeTree: async (id: string) => {
          const hit = findParentAndIdx(tree, id);
          if (hit) hit.parent.children!.splice(hit.idx, 1);
        },
      },
    },
  };
}

function createMockStorage(store: Record<string, unknown>) {
  return {
    local: {
      get: async (keys: string | string[]) => {
        const list = Array.isArray(keys) ? keys : [keys];
        const out: Record<string, unknown> = {};
        for (const k of list) {
          if (k in store) out[k] = store[k];
        }
        return out;
      },
      set: async (items: Record<string, unknown>) => {
        Object.assign(store, items);
      },
      remove: async (keys: string | string[]) => {
        const list = Array.isArray(keys) ? keys : [keys];
        for (const k of list) {
          delete store[k];
        }
      },
    },
  };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

// 1. URL rules, bookmarks helpers & storage normalization
const u1 = parseUrl('https://www.v2ex.com/t/1259639#reply105');
const u2 = parseUrl('https://www.v2ex.com/');
assert.equal(u1.ok, true);
assert.equal(u1.trimHash, '#reply105');
assert.equal(u1.cleanUrl, 'https://www.v2ex.com/t/1259639');
assert.equal(u2.trimHash, '');
assert.equal(
  normalizeUrlForDedup('http://www.example.com/docs/?utm_source=x&b=2&a=1#top'),
  normalizeUrlForDedup('https://example.com/docs?a=1&b=2'),
);
assert.notEqual(
  normalizeUrlForDedup('https://oa.corp.com/#/approve'),
  normalizeUrlForDedup('https://oa.corp.com/#/leave'),
);

assert.equal(hostOf('https://www.github.com/wxiach/bibo'), 'github.com');
assert.equal(hostOf('not-a-url'), '');
assert.equal(isHttpUrl('https://example.com'), true);
assert.equal(isHttpUrl('edge://extensions/'), false);
assert.equal(isLink({ id: '1', title: 'js', url: 'javascript:void(0)' }), false);
assert.equal(isLink({ id: '2', title: 'ext', url: 'edge://extensions/' }), true);

const prefsMigrated = normalizePrefs({
  theme: 'dark',
  lastFolderId: '42',
  ai: { apiKey: '  sk-abc  ', model: 'deepseek-chat' },
});
assert.equal(prefsMigrated.theme, 'dark');
assert.equal(prefsMigrated.lastFolderId, '42');
assert.equal(prefsMigrated.ai.apiKey, 'sk-abc');
assert.equal(prefsMigrated.ai.model, 'deepseek-flash');
assert.equal(resolveTheme('light'), 'light');
assert.equal(resolveTheme('dark'), 'dark');
console.log('PASS urlRules, bookmarks helpers & storage normalization');

// 2. Lossless multi-level snapshot restore, failure rollback & legacy key migration
const snapSeedRoot: Node = {
  id: '1',
  title: 'Bookmarks Bar',
  children: [
    { id: '10', parentId: '1', title: 'Loose A', url: 'https://loose.example/', dateAdded: 111 },
    { id: '11', parentId: '1', title: 'Extensions', url: 'edge://extensions/', dateAdded: 222 },
    {
      id: '20',
      parentId: '1',
      title: 'Dev',
      children: [
        {
          id: '21',
          parentId: '20',
          title: 'Frontend',
          children: [
            {
              id: '22',
              parentId: '21',
              title: 'UI',
              children: [
                { id: '30', parentId: '22', title: 'coss ui', url: 'https://coss.com/ui', dateAdded: 333 },
              ],
            },
          ],
        },
      ],
    },
  ],
};

const snapData = buildSnapshotData(snapSeedRoot);
const snapStats = countSnapshotStats(snapData);
assert.deepEqual(snapStats, { folderCount: 3, itemCount: 3 });

let snapList: BookmarkSnapshot[] = [];
for (let i = 1; i <= 12; i++) {
  snapList = appendSnapshotList(
    snapList,
    { id: `s${i}`, createdAt: i * 1000, reason: `r${i}`, stats: snapStats, data: snapData },
    10,
  );
}
assert.equal(snapList.length, 10);
assert.equal(snapList[0].id, 's12');
assert.equal(snapList[9].id, 's3');

const snapMock = createMockChrome(snapSeedRoot);
(globalThis as unknown as { chrome: unknown }).chrome = snapMock.api;
await restoreSnapshotData('1', snapData);
await restoreSnapshotData('1', snapData);
const rootAfterSnap = snapMock.getRoot();
const edgeNodes = (rootAfterSnap.children || []).filter((c) => c.url === 'edge://extensions/');
assert.equal(edgeNodes.length, 1, 'repeated snapshot restore must not duplicate non-HTTP bookmarks');
assert.equal(edgeNodes[0]?.id, '11');
const cossNode = rootAfterSnap.children!.find((c) => c.title === 'Dev')!.children![0].children![0].children![0];
assert.equal(cossNode?.id, '30');
assert.equal(cossNode?.dateAdded, 333);

const failSnapData = {
  ...snapData,
  loose: [...snapData.loose, { title: 'Broken', url: 'bad://boom' }],
};
const rollbackMock = createMockChrome(snapSeedRoot, { failCreateUrl: 'bad://boom' });
(globalThis as unknown as { chrome: unknown }).chrome = rollbackMock.api;
await assert.rejects(() => restoreSnapshotData('1', failSnapData));
const rootAfterRollback = rollbackMock.getRoot();
assert.equal(rootAfterRollback.children!.some((c) => c.title === '_bibo_restore_tmp_'), false);
assert.equal(findNode(rootAfterRollback, '10')?.parentId, '1');
assert.equal(findNode(rootAfterRollback, '30')?.parentId, '22');

const puffinSnapStore: Record<string, unknown> = {
  puffin_snapshots: [
    { id: 'legacy-puffin', createdAt: 2000, reason: 'Puffin snapshot', stats: snapStats, data: snapData },
  ],
};
(globalThis as unknown as { chrome: unknown }).chrome = {
  ...snapMock.api,
  storage: createMockStorage(puffinSnapStore),
};
const migratedPuffinSnaps = await listSnapshots();
assert.equal(migratedPuffinSnaps.length, 1);
assert.equal(migratedPuffinSnaps[0].id, 'legacy-puffin');
assert.equal(Array.isArray(puffinSnapStore[SNAPSHOTS_STORAGE_KEY]), true);
assert.equal('puffin_snapshots' in puffinSnapStore, false);

const mockLocalStore: Record<string, unknown> = {
  neattab_snapshots: [
    { id: 'legacy-1', createdAt: 1000, reason: 'Legacy snapshot', stats: snapStats, data: snapData },
  ],
};
(globalThis as unknown as { chrome: unknown }).chrome = {
  ...snapMock.api,
  storage: createMockStorage(mockLocalStore),
};
const migratedSnaps = await listSnapshots();
assert.equal(migratedSnaps.length, 1);
assert.equal(migratedSnaps[0].id, 'legacy-1');
assert.equal(Array.isArray(mockLocalStore[SNAPSHOTS_STORAGE_KEY]), true);
assert.equal('neattab_snapshots' in mockLocalStore, false);
console.log('PASS snapshots build, non-HTTP dedup restore, failure rollback & legacy migration');

// 3. Normalized URL deduplication, selection state transitions & popup folder helpers
const dupSeedRoot: Node = {
  id: '1',
  title: 'Bookmarks Bar',
  children: [
    { id: 'r1', parentId: '1', title: 'Root Shortcut GitHub', url: 'https://github.com/org/repo/', dateAdded: 500 },
    {
      id: 'f1',
      parentId: '1',
      title: 'Dev',
      children: [
        { id: 'b1', parentId: 'f1', title: 'Folder GitHub Early', url: 'http://www.github.com/org/repo?utm_source=x', dateAdded: 100 },
        { id: 'b2', parentId: 'f1', title: 'Docs Early', url: 'https://docs.example.com/guide/', dateAdded: 120 },
        { id: 'b3', parentId: 'f1', title: 'SPA A', url: 'https://oa.corp.com/#/a', dateAdded: 100 },
        { id: 'b4', parentId: 'f1', title: 'SPA B', url: 'https://oa.corp.com/#/b', dateAdded: 200 },
      ],
    },
    {
      id: 'f2',
      parentId: '1',
      title: 'Reading List',
      children: [
        { id: 'b5', parentId: 'f2', title: 'Docs Late', url: 'http://docs.example.com/guide?spm=123', dateAdded: 400 },
      ],
    },
  ],
};

const scan1 = scanDuplicateBookmarks(dupSeedRoot);
assert.equal(scan1.groupCount, 2);
assert.equal(scan1.extraCount, 2);
const githubGroup = scan1.groups.find((g) => g.host === 'github.com')!;
const docsGroup = scan1.groups.find((g) => g.host === 'docs.example.com')!;
assert.equal(githubGroup.defaultKeepId, 'r1');
assert.equal(docsGroup.defaultKeepId, 'b2');

let dupStates = buildInitialDupStates(scan1.groups);
assert.deepEqual(collectDupDeleteIds(dupStates).sort(), ['b1', 'b5']);
dupStates = switchDupGroupKeep(dupStates, githubGroup.key, 'b1');
assert.deepEqual(collectDupDeleteIds(dupStates).sort(), ['b5', 'r1']);
dupStates = toggleDupGroupEntry(dupStates, docsGroup.key, 'b5', false);
assert.deepEqual(collectDupDeleteIds(dupStates), ['r1']);

const dupFolders = buildFolders(dupSeedRoot);
assert.equal(findExistingBookmarkByNormUrl(dupSeedRoot, 'https://github.com/org/repo')?.id, 'r1');
assert.equal(pickDefaultFolderId(dupFolders, '1', 'f2'), 'f2');
assert.equal(pickDefaultFolderId(dupFolders, '1', 'missing'), 'f1');
assert.deepEqual(
  buildCandidateFolders(dupFolders, ['f2', 'f1'], 2).map((f) => f.id),
  ['f2', 'f1'],
);

const dupMock = createMockChrome(dupSeedRoot);
(globalThis as unknown as { chrome: unknown }).chrome = dupMock.api;
assert.equal(await isInsideFolder('b1', 'f1'), true);
assert.equal(await isInsideFolder('b5', 'f1'), false);
assert.equal(await isFolderTrulyEmpty('f1'), false);
const cleanRes = await applyDuplicateCleanup(['b1', 'b5']);
assert.equal(cleanRes.deleted, 2);
assert.equal(await isFolderTrulyEmpty('f2'), true);
assert.equal(scanDuplicateBookmarks(dupMock.getRoot()).groupCount, 0);
console.log('PASS normalized dedup, selection state helpers & popup folder helpers');

// 4. Dark-mode favicon tone classification & loose JSON parsing
const makePixels = (entries: Array<[number, number, number, number]>) =>
  new Uint8ClampedArray(entries.flat());
assert.equal(
  classifyIconPixels(makePixels([[0, 0, 0, 0], [18, 18, 18, 255], [24, 24, 24, 255]])),
  'dark-mono',
);
assert.equal(
  classifyIconPixels(makePixels([[0, 0, 0, 0], [15, 30, 95, 255], [20, 40, 110, 255]])),
  'dark-color',
);
assert.equal(
  classifyIconPixels(makePixels([[234, 67, 53, 255], [251, 188, 5, 255], [52, 168, 83, 255]])),
  'normal',
);
assert.deepEqual(parseJsonLoose<{ ok: boolean }>('```json\n{"ok":true}\n```'), { ok: true });
assert.deepEqual(parseJsonLoose<{ n: number }>('result: {"n": 3} done'), { n: 3 });
assert.equal(parseJsonLoose('not json'), null);
console.log('PASS iconTone & parseJsonLoose');

// 5. Folder-clustered chunking, root shortcut guard & audit validation
const clusterChunks = chunkItemsByFolder(
  [
    { id: '1', title: 'A1', url: 'https://a1.com', folderId: 'fA', folderPath: 'A' },
    { id: '2', title: 'B1', url: 'https://b1.com', folderId: 'fB', folderPath: 'B' },
    { id: '3', title: 'A2', url: 'https://a2.com', folderId: 'fA', folderPath: 'A' },
    { id: '4', title: 'B2', url: 'https://b2.com', folderId: 'fB', folderPath: 'B' },
    { id: '5', title: 'C1', url: 'https://c1.com', folderId: 'fC', folderPath: 'C' },
  ],
  3,
);
assert.equal(clusterChunks.length, 2);
assert.deepEqual(clusterChunks[0].map((i) => i.id), ['1', '3']);
assert.deepEqual(clusterChunks[1].map((i) => i.id), ['2', '4', '5']);

const rootKept = preserveRootShortcuts(
  [
    {
      id: 'r1',
      url: 'https://github.com',
      originalFolderId: '1',
      originalFolderPath: t('rootFolderLabel'),
      suggestedFolderId: 'f1',
      suggestedFolderPath: 'Dev',
      folderChanged: true,
      originalTitle: 'GitHub',
      suggestedTitle: 'GitHub',
      titleChanged: false,
      reason: t('reasonCategory'),
      changed: true,
    },
  ],
  '1',
);
assert.equal(rootKept[0].suggestedFolderId, '1');
assert.equal(rootKept[0].folderChanged, false);
assert.equal(rootKept[0].changed, false);

const audited = validateFolderAuditSuggestions({
  rootId: '1',
  folders: [
    { id: 'a', parentId: '1', depth: 1, title: 'A', path: 'A', directCount: 2, totalCount: 2, samples: [] },
    { id: 'b', parentId: '1', depth: 1, title: 'B', path: 'B', directCount: 2, totalCount: 2, samples: [] },
    { id: 'c', parentId: 'b', depth: 2, title: 'C', path: 'B / C', directCount: 1, totalCount: 1, samples: [] },
    { id: 'd', parentId: '1', depth: 1, title: 'D', path: 'D', directCount: 1, totalCount: 2, samples: [] },
    { id: 'd1', parentId: 'd', depth: 2, title: 'D1', path: 'D / D1', directCount: 1, totalCount: 1, samples: [] },
    { id: 'empty', parentId: '1', depth: 1, title: 'Empty', path: 'Empty', directCount: 0, totalCount: 0, samples: [] },
  ],
  rawSuggestions: [
    { type: 'rename', folderId: 'a', newName: 'A2', reason: 'renamed before merge' },
    { type: 'move_folder', folderId: 'a', targetParentId: 'b', reason: 'moved before merge' },
    { type: 'move_folder', folderId: 'd', targetParentId: 'c', reason: 'depth 2 + height 2 = 4 > 3' },
    { type: 'create', parentId: 'a', newName: 'Sub', reason: 'parent merged' },
    { type: 'create', parentId: 'b', newName: 'Tools', reason: 'valid' },
    { type: 'create', parentId: 'b', newName: 'tools', reason: 'duplicate sibling' },
    { type: 'merge', sourceId: 'a', targetId: 'b', reason: 'merge A into B' },
    { type: 'merge', sourceId: 'b', targetId: 'a', reason: 'cycle blocked' },
    { type: 'delete_empty', folderId: 'empty', reason: 'empty folder' },
  ],
});
assert.equal(audited.filter((s) => s.type === 'merge').length, 1);
assert.equal(audited.some((s) => s.type === 'rename' && s.folderId === 'a'), false);
assert.equal(audited.some((s) => s.type === 'move_folder' && s.folderId === 'a'), false);
assert.equal(audited.some((s) => s.type === 'move_folder' && s.folderId === 'd'), false);
assert.equal(audited.some((s) => s.type === 'create' && s.parentId === 'a'), false);
assert.equal(audited.filter((s) => s.type === 'create' && s.parentId === 'b').length, 1);
assert.equal(audited.some((s) => s.type === 'delete_empty' && s.folderId === 'empty'), true);

// Merge depth guard: flat source into depth-3 target is allowed, nested non-empty source into depth-3 is rejected.
const mergeDepthAudited = validateFolderAuditSuggestions({
  rootId: '1',
  folders: [
    { id: 't1', parentId: '1', depth: 1, title: 'T1', path: 'T1', directCount: 0, totalCount: 1, samples: [] },
    { id: 't2', parentId: 't1', depth: 2, title: 'T2', path: 'T1 / T2', directCount: 0, totalCount: 1, samples: [] },
    { id: 't3', parentId: 't2', depth: 3, title: 'T3', path: 'T1 / T2 / T3', directCount: 1, totalCount: 1, samples: [] },
    { id: 'flat', parentId: '1', depth: 1, title: 'Flat', path: 'Flat', directCount: 1, totalCount: 1, samples: [] },
    { id: 'nested', parentId: '1', depth: 1, title: 'Nested', path: 'Nested', directCount: 1, totalCount: 2, samples: [] },
    { id: 'nestedChild', parentId: 'nested', depth: 2, title: 'Child', path: 'Nested / Child', directCount: 1, totalCount: 1, samples: [] },
  ],
  rawSuggestions: [
    { type: 'merge', sourceId: 'flat', targetId: 't3', reason: 'flat links into depth 3' },
    { type: 'merge', sourceId: 'nested', targetId: 't3', reason: 'depth 3 + child height 1 = 4 > 3' },
  ],
});
assert.equal(mergeDepthAudited.some((s) => s.type === 'merge' && s.sourceId === 'flat'), true);
assert.equal(mergeDepthAudited.some((s) => s.type === 'merge' && s.sourceId === 'nested'), false);

// Duplicate keep switch transfers AI suggestion and preserves root shortcuts
const transferredSub = buildTransferredDupSuggestion({
  source: {
    suggestedTitle: 'GitHub',
    suggestedFolderId: 'f2',
    suggestedFolderPath: 'Tools',
    reason: 'Cleaned',
  },
  nextEntry: {
    id: 'b2',
    title: 'GitHub - Home',
    url: 'https://github.com',
    folderId: 'f1',
    folderPath: 'Dev',
  },
  rootId: '1',
  includeRename: true,
  includeCategory: true,
});
assert.equal(transferredSub.suggestedTitle, 'GitHub');
assert.equal(transferredSub.suggestedFolderId, 'f2');
assert.equal(transferredSub.changed, true);

const transferredRoot = buildTransferredDupSuggestion({
  source: {
    suggestedTitle: 'GitHub',
    suggestedFolderId: 'f2',
    suggestedFolderPath: 'Tools',
    reason: 'Cleaned',
  },
  nextEntry: {
    id: 'r1',
    title: 'GitHub - Home',
    url: 'https://github.com',
    folderId: '1',
    folderPath: t('rootFolderLabel'),
  },
  rootId: '1',
  includeRename: true,
  includeCategory: true,
});
assert.equal(transferredRoot.suggestedTitle, 'GitHub');
assert.equal(transferredRoot.suggestedFolderId, '1');
assert.equal(transferredRoot.folderChanged, false);
assert.equal(transferredRoot.titleChanged, true);
console.log('PASS batch chunking, root shortcut guard & cycle/depth-safe audit validation');

// 6. ID-based projected folders & 4-phase unified apply (including chained merges & unchecked planned folder fallback)
const dupNameProjected = buildProjectedFolders(
  [
    { id: 'd1', parentId: '1', title: 'A', pathLabel: 'A' },
    { id: 'd1c', parentId: 'd1', title: 'Sub1', pathLabel: 'A / Sub1' },
    { id: 'd2', parentId: '1', title: 'A', pathLabel: 'A' },
    { id: 'd2c', parentId: 'd2', title: 'Sub2', pathLabel: 'A / Sub2' },
    { id: 'd3', parentId: '1', title: 'B', pathLabel: 'B' },
    { id: 'd3c', parentId: 'd3', title: 'Sub3', pathLabel: 'B / Sub3' },
  ],
  [
    { uid: 'r1', type: 'rename', folderId: 'd1', newName: 'B', reason: 'A -> B' },
    { uid: 'r2', type: 'rename', folderId: 'd3', newName: 'C', reason: 'B -> C' },
  ],
  '1',
);
assert.equal(dupNameProjected.find((f) => f.id === 'd1c')?.pathLabel, 'B / Sub1');
assert.equal(dupNameProjected.find((f) => f.id === 'd2c')?.pathLabel, 'A / Sub2');
assert.equal(dupNameProjected.find((f) => f.id === 'd3c')?.pathLabel, 'C / Sub3');

const orgSeedRoot: Node = {
  id: '1',
  title: 'Bookmarks Bar',
  children: [
    { id: 'loose1', parentId: '1', title: 'React Docs', url: 'https://react.dev/', dateAdded: 100 },
    {
      id: 'pf1',
      parentId: '1',
      title: 'Dev Old',
      children: [
        {
          id: 'pf1s',
          parentId: 'pf1',
          title: 'Frontend',
          children: [
            { id: 'pb2', parentId: 'pf1s', title: 'DeepSeek AI', url: 'https://chat.deepseek.com/', dateAdded: 100 },
            { id: 'pb3', parentId: 'pf1s', title: 'DeepSeek Dup', url: 'https://chat.deepseek.com/?utm_source=x', dateAdded: 200 },
          ],
        },
      ],
    },
    {
      id: 'pf2',
      parentId: '1',
      title: 'Misc Dev',
      children: [
        { id: 'pb4', parentId: 'pf2', title: 'Vite', url: 'https://vite.dev/', dateAdded: 100 },
      ],
    },
    {
      id: 'pf2b',
      parentId: '1',
      title: 'Old Dev',
      children: [
        { id: 'pb6', parentId: 'pf2b', title: 'Vitest', url: 'https://vitest.dev/', dateAdded: 100 },
      ],
    },
    {
      id: 'pf3',
      parentId: '1',
      title: 'Cloud',
      children: [
        {
          id: 'pf3s',
          parentId: 'pf3',
          title: 'CDN',
          children: [
            { id: 'pb5', parentId: 'pf3s', title: 'Cloudflare', url: 'https://cloudflare.com/', dateAdded: 100 },
          ],
        },
      ],
    },
    {
      id: 'pfEmpty',
      parentId: '1',
      title: 'Empty Dir',
      children: [],
    },
  ],
};

const orgBuilt = buildRootTree(orgSeedRoot);
const orgScopes = collectScopeItems(orgBuilt.tops, orgBuilt.loose, '1');
const allScope = orgScopes.find((s) => s.id === '__all__')!;
assert.equal(allScope.items.some((it) => it.id === 'loose1'), true);
assert.equal(orgScopes.some((s) => s.id === '1'), true);

const orgFlat = collectFlatFolders(orgBuilt.tops);
const orgAudit = [
  { uid: 'aud-1', type: 'rename' as const, folderId: 'pf1', folderPath: 'Dev Old', newName: 'Dev', reason: 'short name' },
  { uid: 'aud-2', type: 'create' as const, parentId: 'pf1s', parentPath: 'Dev Old / Frontend', newName: 'AI Tools', moveBookmarkIds: [], reason: 'group' },
  { uid: 'aud-3', type: 'merge' as const, sourceId: 'pf2', sourcePath: 'Misc Dev', targetId: 'pf1', targetPath: 'Dev Old', reason: 'merge' },
  { uid: 'aud-3b', type: 'merge' as const, sourceId: 'pf2b', sourcePath: 'Old Dev', targetId: 'pf2', targetPath: 'Misc Dev', reason: 'chained merge' },
  { uid: 'aud-4', type: 'delete_empty' as const, folderId: 'pfEmpty', folderPath: 'Empty Dir', reason: 'empty' },
  { uid: 'aud-5', type: 'move_folder' as const, folderId: 'pf3', folderPath: 'Cloud', targetParentId: 'pf1', targetParentPath: 'Dev Old', reason: 'nest' },
  { uid: 'aud-deep', type: 'move_folder' as const, folderId: 'pf3', folderPath: 'Cloud', targetParentId: 'pf1s', targetParentPath: 'Dev Old / Frontend', reason: 'exceeds max depth 3' },
  { uid: 'aud-missing', type: 'create' as const, parentId: 'deleted-parent', parentPath: 'Gone', newName: 'Skip', moveBookmarkIds: [], reason: 'missing parent' },
];

const projected = buildProjectedFolders(orgFlat, orgAudit.slice(0, 6), '1');
assert.equal(projected.some((f) => f.id === 'pf2'), false);
assert.equal(projected.some((f) => f.id === 'pf2b'), false);
assert.equal(projected.some((f) => f.id === 'pfEmpty'), false);
assert.equal(projected.find((f) => f.id === 'pf1')?.pathLabel, 'Dev');
assert.equal(projected.find((f) => f.id === 'pf1s')?.pathLabel, 'Dev / Frontend');
assert.equal(projected.find((f) => f.id === 'pf3')?.pathLabel, 'Dev / Cloud');
assert.equal(projected.find((f) => f.id === 'pf3s')?.pathLabel, 'Dev / Cloud / CDN');
assert.equal(projected.find((f) => f.id === `${PLANNED_FOLDER_PREFIX}aud-2`)?.pathLabel, t('folderPlannedSuffix', 'Dev / Frontend / AI Tools'));

const orgMock = createMockChrome(orgSeedRoot);
(globalThis as unknown as { chrome: unknown }).chrome = orgMock.api;

const unifiedRes = await applyUnifiedOrganizePlan({
  rootId: '1',
  dupDeleteIds: ['pb3'],
  auditSuggestions: orgAudit,
  renameChanges: [
    { id: 'loose1', originalTitle: 'React Docs', nextTitle: 'React', originalFolderId: '1', nextFolderId: 'pf1s' },
    { id: 'pb2', originalTitle: 'DeepSeek AI', nextTitle: 'DeepSeek', originalFolderId: 'pf1s', nextFolderId: `${PLANNED_FOLDER_PREFIX}aud-2` },
    { id: 'pb4', originalTitle: 'Vite', nextTitle: 'Vite Build', originalFolderId: 'pf2', nextFolderId: `${PLANNED_FOLDER_PREFIX}unchecked-create` },
  ],
});
assert.equal(unifiedRes.deletedDup, 1);
assert.equal(unifiedRes.auditApplied, 6);
assert.equal(unifiedRes.renamedOrMoved, 3);

const orgRootAfter = orgMock.getRoot();
const devDir = orgRootAfter.children!.find((c) => c.id === 'pf1')!;
assert.equal(devDir.title, 'Dev');
assert.equal(orgRootAfter.children!.some((c) => c.id === 'pf2'), false);
assert.equal(orgRootAfter.children!.some((c) => c.id === 'pf2b'), false);
assert.equal(orgRootAfter.children!.some((c) => c.id === 'pf3'), false);
assert.equal(orgRootAfter.children!.some((c) => c.id === 'pfEmpty'), false);
const feDir = devDir.children!.find((c) => c.id === 'pf1s')!;
assert.equal(feDir.children!.some((c) => c.id === 'loose1' && c.title === 'React'), true);
const aiDir = feDir.children!.find((c) => c.title === 'AI Tools')!;
assert.equal(Boolean(aiDir), true);
assert.equal(aiDir.children!.some((c) => c.id === 'pb2' && c.title === 'DeepSeek'), true);
const deployDir = devDir.children!.find((c) => c.id === 'pf3')!;
assert.equal(deployDir.children![0]?.id, 'pf3s');
assert.equal(devDir.children!.some((c) => c.id === 'pb4' && c.title === 'Vite Build'), true);
assert.equal(devDir.children!.some((c) => c.id === 'pb6'), true);

// Runtime merge depth guard: merging a folder with a non-empty child into a depth-3 folder is skipped atomically.
const deepMergeRoot: Node = {
  id: '1',
  title: 'Bookmarks Bar',
  children: [
    {
      id: 'dm1',
      parentId: '1',
      title: 'L1',
      children: [
        {
          id: 'dm2',
          parentId: 'dm1',
          title: 'L2',
          children: [
            {
              id: 'dm3',
              parentId: 'dm2',
              title: 'L3',
              children: [{ id: 'dmb1', parentId: 'dm3', title: 'Leaf', url: 'https://a.example/', dateAdded: 100 }],
            },
          ],
        },
      ],
    },
    {
      id: 'dmsrc',
      parentId: '1',
      title: 'Src',
      children: [
        { id: 'dmb2', parentId: 'dmsrc', title: 'Direct', url: 'https://b.example/', dateAdded: 100 },
        {
          id: 'dmsrcChild',
          parentId: 'dmsrc',
          title: 'SrcChild',
          children: [{ id: 'dmb3', parentId: 'dmsrcChild', title: 'Nested', url: 'https://c.example/', dateAdded: 100 }],
        },
      ],
    },
  ],
};
const deepMergeMock = createMockChrome(deepMergeRoot);
(globalThis as unknown as { chrome: unknown }).chrome = deepMergeMock.api;
const deepMergeRes = await applyUnifiedOrganizePlan({
  rootId: '1',
  dupDeleteIds: [],
  auditSuggestions: [
    { uid: 'aud-dm', type: 'merge', sourceId: 'dmsrc', sourcePath: 'Src', targetId: 'dm3', targetPath: 'L1 / L2 / L3', reason: 'too deep' },
  ],
  renameChanges: [],
});
assert.equal(deepMergeRes.auditApplied, 0);
const srcAfter = findNode(deepMergeMock.getRoot(), 'dmsrc');
assert.equal(srcAfter?.children?.length, 2, 'atomic skip must leave source folder and all children intact');
console.log('PASS ID-based projected folders, chained merge, depth guard & 4-phase unified apply');

// 7. Model client error handling, thinking payload, batch retry/abort & organize runner
const origFetch = globalThis.fetch;
try {
  (globalThis as unknown as { chrome: unknown }).chrome = {
    permissions: { contains: async () => true, request: async () => true },
  };

  let capturedBody: Record<string, unknown> | null = null;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    capturedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
    return jsonResponse(200, { choices: [{ message: { content: '{"ok":true}' } }] });
  }) as typeof fetch;

  await callModelJson({ apiKey: 'sk-test', model: 'deepseek-flash' }, [{ role: 'user', content: 'hi' }], {
    thinking: true,
  });
  assert.equal('temperature' in (capturedBody || {}), false, 'thinking mode must omit temperature');
  assert.deepEqual((capturedBody as Record<string, unknown> | null)?.thinking, { type: 'enabled' });

  for (const [status, expectedMsg] of [
    [401, t('errInvalidApiKey')],
    [402, t('errInsufficientBalance')],
    [429, t('errRateLimited')],
  ] as const) {
    globalThis.fetch = (async () => jsonResponse(status, { error: { message: 'raw' } })) as typeof fetch;
    await assert.rejects(
      () => callModelJson({ apiKey: 'sk-test', model: 'deepseek-flash' }, [{ role: 'user', content: 'hi' }]),
      (err: unknown) => err instanceof Error && err.message === expectedMsg,
    );
  }

  const preAborted = new AbortController();
  preAborted.abort();
  await assert.rejects(
    () =>
      callModelJson({ apiKey: 'sk-test', model: 'deepseek-flash' }, [{ role: 'user', content: 'hi' }], {
        signal: preAborted.signal,
      }),
    (err: unknown) => err instanceof DOMException && err.name === 'AbortError',
  );

  // suggestBookmarkWithAi filters hallucinated folderId
  globalThis.fetch = (async () =>
    jsonResponse(200, {
      choices: [{ message: { content: '{"folderId":"non-existent","title":"Clean Title"}' } }],
    })) as typeof fetch;
  const singleRes = await suggestBookmarkWithAi({
    ai: { apiKey: 'sk-test', model: 'deepseek-flash' },
    url: 'https://example.com',
    rawTitle: 'Example - Home',
    folders: [{ id: 'f1', title: 'Dev', pathLabel: 'Dev', depth: 1 }],
  });
  assert.equal(singleRes.folderId, '');
  assert.equal(singleRes.title, 'Clean Title');

  // batchSuggestRenames retries transient failure once and succeeds
  let attemptCount = 0;
  globalThis.fetch = (async () => {
    attemptCount += 1;
    if (attemptCount === 1) return jsonResponse(500, { error: { message: 'temp error' } });
    return jsonResponse(200, {
      choices: [
        {
          message: {
            content: JSON.stringify({
              items: [{ id: 'b1', title: 'GitHub', folderId: 'f1', reason: 'Cleaned' }],
            }),
          },
        },
      ],
    });
  }) as typeof fetch;
  const batchRes = await batchSuggestRenames({
    ai: { apiKey: 'sk-test', model: 'deepseek-flash' },
    items: [{ id: 'b1', title: 'GitHub - Home', url: 'https://github.com', folderId: 'f1', folderPath: 'Dev' }],
    folders: [{ id: 'f1', pathLabel: 'Dev' }],
    includeRename: true,
    includeCategory: true,
    thinking: false,
  });
  assert.equal(attemptCount, 2);
  assert.equal(batchRes[0]?.suggestedTitle, 'GitHub');
  assert.equal(batchRes[0]?.changed, true);

  // organizeRunner returns local-only mode when API key is missing
  const noKeyRes = await runOrganizeStage1({
    ai: { apiKey: '', model: 'deepseek-flash' },
    rootId: '1',
    activeScope: allScope,
    auditFolders: collectAuditFolders(orgBuilt.tops),
    runFolderAudit: true,
    enrichMetadata: false,
    refreshIcons: false,
    signal: new AbortController().signal,
    callbacks: {
      onStageText: () => {},
      onError: () => {
        throw new Error('missing API key should fall back to local-only mode without error');
      },
      onDuplicates: () => {},
      onEmptyFolders: () => {},
      onStructureAudit: () => {},
    },
  });
  assert.equal(noKeyRes.aiAvailable, false);
  assert.equal(noKeyRes.permissionDenied, false);

  // organizeRunner runs duplicate exclusion & skips audit on single-folder scope
  const runnerMock = createMockChrome(dupSeedRoot);
  (globalThis as unknown as { chrome: unknown }).chrome = {
    ...runnerMock.api,
    permissions: { contains: async () => true, request: async () => true },
  };
  const runnerBuilt = buildRootTree(dupSeedRoot);
  const runnerScopes = collectScopeItems(runnerBuilt.tops, runnerBuilt.loose, '1');
  const devScope = runnerScopes.find((s) => s.id === 'f1')!;
  const sentItemIds: string[] = [];
  let auditCalled = false;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const parsed = JSON.parse(String(init?.body || '{}')) as { messages?: Array<{ content?: string }> };
    const userMsg = parsed.messages?.[1]?.content || '';
    if (userMsg.includes('Current folder tree')) {
      auditCalled = true;
      return jsonResponse(200, { choices: [{ message: { content: '{"summary":"ok","suggestions":[]}' } }] });
    }
    const jsonPart = userMsg.includes('Bookmarks:\n') ? userMsg.split('Bookmarks:\n')[1] : userMsg;
    const rows = JSON.parse(jsonPart) as Array<{ id: string; title: string; folderId: string }>;
    for (const r of rows) sentItemIds.push(r.id);
    return jsonResponse(200, {
      choices: [{ message: { content: JSON.stringify({ items: rows.map((r) => ({ id: r.id, title: r.title, folderId: r.folderId })) }) } }],
    });
  }) as typeof fetch;

  const devS1 = await runOrganizeStage1({
    ai: { apiKey: 'sk-test', model: 'deepseek-flash' },
    rootId: '1',
    activeScope: devScope,
    auditFolders: collectAuditFolders(runnerBuilt.tops),
    runFolderAudit: true,
    enrichMetadata: false,
    refreshIcons: false,
    signal: new AbortController().signal,
    callbacks: {
      onStageText: () => {},
      onError: () => {
        throw new Error('unexpected error');
      },
      onDuplicates: () => {},
      onEmptyFolders: () => {},
      onStructureAudit: () => {},
    },
  });
  await runOrganizeStage2({
    ai: { apiKey: 'sk-test', model: 'deepseek-flash' },
    rootId: '1',
    activeScope: devScope,
    dupDropIds: devS1.dupDropIds,
    targetFolders: collectFlatFolders(runnerBuilt.tops),
    confirmedStructure: devS1.structureSuggestions,
    contexts: devS1.contexts,
    includeRename: true,
    includeCategory: true,
    signal: new AbortController().signal,
    callbacks: {
      onStageText: () => {},
      onRenameBatch: () => {},
    },
  });
  assert.equal(auditCalled, false, 'single-folder scope must skip folder structure audit');
  assert.equal(sentItemIds.includes('b1'), false, 'duplicate entries slated for deletion must be excluded from AI batch');
  assert.equal(sentItemIds.includes('b2'), true);

  // scanEmptyFolders detects empty folders, skips empty children of empty parents, and protects reading-list inboxes
  const emptyScanAuditFolders = [
    { id: 'e1', parentId: '1', depth: 1, title: 'Old Archive', path: 'Old Archive', directCount: 0, totalCount: 0, samples: [] },
    { id: 'e2', parentId: 'e1', depth: 2, title: '2024', path: 'Old Archive / 2024', directCount: 0, totalCount: 0, samples: [] },
    { id: 'e3', parentId: '1', depth: 1, title: '阅读清单', path: '阅读清单', directCount: 0, totalCount: 0, samples: [] },
    { id: 'e4', parentId: '1', depth: 1, title: 'Reading List', path: 'Reading List', directCount: 0, totalCount: 0, samples: [] },
    { id: 'e5', parentId: '1', depth: 1, title: 'Dev', path: 'Dev', directCount: 1, totalCount: 1, samples: [] },
  ];
  const emptyFound = scanEmptyFolders(emptyScanAuditFolders);
  assert.deepEqual(
    emptyFound.map((f) => f.folderId),
    ['e1'],
    'scanEmptyFolders should keep top empty parent and protect reading-list inboxes',
  );

  // Two-stage flow: Stage 1 supports local-only mode without API key, and Stage 2 respects confirmed folders
  let localEmptyCount = 0;
  let localDupCount = 0;
  const localS1 = await runOrganizeStage1({
    ai: { apiKey: '', model: 'deepseek-flash' },
    rootId: '1',
    activeScope: allScope,
    auditFolders: emptyScanAuditFolders,
    signal: new AbortController().signal,
    callbacks: {
      onStageText: () => {},
      onError: () => {
        throw new Error('local-only stage 1 should not emit error');
      },
      onDuplicates: (list) => {
        localDupCount = list.length;
      },
      onEmptyFolders: (rows) => {
        localEmptyCount = rows.length;
      },
      onStructureAudit: () => {
        throw new Error('local-only stage 1 should not run AI audit');
      },
    },
  });
  assert.equal(localS1.aiAvailable, false);
  assert.equal(localEmptyCount, 1);
  assert.equal(localDupCount >= 1, true);

  const stage2Batches: string[] = [];
  await runOrganizeStage2({
    ai: { apiKey: 'sk-test', model: 'deepseek-flash' },
    rootId: '1',
    activeScope: devScope,
    dupDropIds: new Set(['b1']),
    targetFolders: collectFlatFolders(runnerBuilt.tops),
    signal: new AbortController().signal,
    callbacks: {
      onStageText: () => {},
      onRenameBatch: (batch) => {
        for (const item of batch) stage2Batches.push(item.id);
      },
    },
  });
  assert.equal(stage2Batches.includes('b1'), false, 'stage 2 must exclude dupDropIds');
  assert.equal(stage2Batches.includes('b2'), true, 'stage 2 must process kept bookmarks');
} finally {
  globalThis.fetch = origFetch;
}
console.log('PASS model client, batch retry & organizeRunner pipeline');

// 8. Project invariants: manifest permissions, version sync, locale parity, permission gate & automatic pre-apply snapshot
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkgJson = JSON.parse(readFileSync(resolve(repoRoot, 'package.json'), 'utf8')) as {
  version: string;
};
const manifestJson = JSON.parse(
  readFileSync(resolve(repoRoot, 'public/manifest.json'), 'utf8'),
) as {
  version: string;
  default_locale?: string;
  name?: string;
  description?: string;
  action?: { default_title?: string };
  permissions?: string[];
  host_permissions?: string[];
  optional_host_permissions?: string[];
};

assert.equal(manifestJson.version, pkgJson.version, 'package.json and public/manifest.json versions must match');
(globalThis as unknown as { chrome: unknown }).chrome = {
  runtime: { getManifest: () => ({ version: manifestJson.version }) },
};
assert.equal(getExtensionVersion(), `v${manifestJson.version}`, 'getExtensionVersion should format a single leading v');
assert.equal(manifestJson.default_locale, 'en', 'manifest default_locale must be en');

const ALLOWED_PERMISSIONS = new Set(['bookmarks', 'storage', 'favicon', 'activeTab', 'scripting']);
for (const perm of manifestJson.permissions || []) {
  assert.equal(ALLOWED_PERMISSIONS.has(perm), true, `Unapproved manifest permission: ${perm}`);
}
assert.equal('host_permissions' in manifestJson, false, 'External origins must use optional_host_permissions');
assert.equal(
  (manifestJson.optional_host_permissions || []).includes(MODEL_ORIGIN),
  true,
  'MODEL_ORIGIN must be declared in optional_host_permissions',
);

type LocaleFile = Record<string, { message: string; placeholders?: Record<string, { content: string }> }>;
const enLocale = JSON.parse(
  readFileSync(resolve(repoRoot, 'public/_locales/en/messages.json'), 'utf8'),
) as LocaleFile;
const zhLocale = JSON.parse(
  readFileSync(resolve(repoRoot, 'public/_locales/zh_CN/messages.json'), 'utf8'),
) as LocaleFile;
assert.deepEqual(
  Object.keys(zhLocale).sort(),
  Object.keys(enLocale).sort(),
  'en and zh_CN locale files must define identical keys',
);
for (const key of Object.keys(enLocale)) {
  assert.equal(/\$\d+/.test(enLocale[key].message), false, `Use named placeholders in en/${key}`);
  assert.equal(/\$\d+/.test(zhLocale[key].message), false, `Use named placeholders in zh_CN/${key}`);
  const enPlaceholders = Object.keys(enLocale[key].placeholders || {}).sort();
  const zhPlaceholders = Object.keys(zhLocale[key].placeholders || {}).sort();
  assert.deepEqual(zhPlaceholders, enPlaceholders, `Placeholder mismatch for locale key: ${key}`);
}
for (const token of [manifestJson.name, manifestJson.description, manifestJson.action?.default_title]) {
  const m = String(token || '').match(/^__MSG_([A-Za-z0-9_]+)__$/);
  assert.ok(m, `Manifest string should use __MSG_*__ token: ${token}`);
  assert.ok(m[1] in enLocale && m[1] in zhLocale, `Missing locale key for manifest token: ${token}`);
}

(globalThis as unknown as { chrome: unknown }).chrome = {
  i18n: { getUILanguage: () => 'zh-CN' },
};
assert.equal(t('navSettings'), '通用设置');
assert.equal(t('scopeFolderLabel', ['开发', 3]), '开发（3 条）');
(globalThis as unknown as { chrome: unknown }).chrome = {
  i18n: { getUILanguage: () => 'en-US' },
};
assert.equal(t('navSettings'), 'Settings');
assert.equal(t('scopeFolderLabel', ['Dev', 3]), 'Dev (3)');

let fetchCalled = false;
globalThis.fetch = (async () => {
  fetchCalled = true;
  throw new Error('fetch should not be called without permission');
}) as typeof fetch;
(globalThis as unknown as { chrome: unknown }).chrome = {
  permissions: { contains: async () => false },
};
try {
  const deniedRes = await testModelConnection({
    apiKey: 'sk-test-key',
    model: 'deepseek-flash',
  });
  assert.equal(deniedRes.ok, false);
  assert.equal(fetchCalled, false, 'fetch must not run without optional_host_permissions');
} finally {
  globalThis.fetch = origFetch;
}

const autoSnapStore: Record<string, unknown> = {};
const autoSnapMock = createMockChrome(dupSeedRoot);
(globalThis as unknown as { chrome: unknown }).chrome = {
  ...autoSnapMock.api,
  storage: createMockStorage(autoSnapStore),
};
await applyUnifiedOrganizePlan({
  rootId: '1',
  dupDeleteIds: ['b1'],
  auditSuggestions: [],
  renameChanges: [],
});
const savedSnaps = autoSnapStore[SNAPSHOTS_STORAGE_KEY] as BookmarkSnapshot[] | undefined;
assert.equal(Array.isArray(savedSnaps) && savedSnaps.length === 1, true, 'batch apply must auto-save a snapshot');
assert.equal(savedSnaps?.[0]?.reason, t('snapshotReasonBeforeOrganize'));

// Semantic ordering: folders always come before bookmarks, AI folderOrder applies, inbox folders sit last among folders, and bookmarks cluster by topic & rank
const mixedOrder = computeOrderedChildIds(
  [
    { id: 'b-art', title: 'Article B', url: 'https://blog.example.com/b', isFolder: false, originalIndex: 0 },
    { id: 'f-inbox', title: '稍后阅读', isFolder: true, originalIndex: 1 },
    { id: 'f-read', title: 'Reading', isFolder: true, originalIndex: 2 },
    { id: 'b-ui', title: 'Tailwind', url: 'https://tailwindcss.com', isFolder: false, originalIndex: 3 },
    { id: 'f-dev', title: 'Dev', isFolder: true, originalIndex: 4 },
    { id: 'b-fw', title: 'React', url: 'https://react.dev', isFolder: false, originalIndex: 5 },
  ],
  {
    folderOrder: ['f-inbox', 'f-dev', 'f-read'],
    bookmarkMeta: new Map([
      ['b-art', { topic: 'Blog', rank: 3 }],
      ['b-ui', { topic: 'Frontend', rank: 1 }],
      ['b-fw', { topic: 'Frontend', rank: 1 }],
    ]),
  },
);
assert.deepEqual(
  mixedOrder,
  ['f-dev', 'f-read', 'f-inbox', 'b-fw', 'b-ui', 'b-art'],
  'folders must appear first with read-later inbox pinned as the last folder, followed by topic-clustered & ranked bookmarks',
);
assert.equal(hasOrderChanged(['a', 'b'], ['a', 'b']), false);
assert.equal(hasOrderChanged(['a', 'b'], ['b', 'a']), true);

const sortSeed: chrome.bookmarks.BookmarkTreeNode = {
  id: '0',
  title: '',
  children: [
    {
      id: '1',
      parentId: '0',
      title: 'Bookmarks bar',
      children: [
        { id: 'b1', parentId: '1', title: 'Loose Link', url: 'https://example.com' },
        { id: 'f2', parentId: '1', title: 'Reading', children: [] },
        { id: 'f1', parentId: '1', title: 'Dev', children: [] },
      ],
    },
  ],
};
const sortMock = createMockChrome(sortSeed);
(globalThis as unknown as { chrome: unknown }).chrome = sortMock.api;
const reorderedCount = await applySemanticOrdering({
  rootId: '1',
  folderOrder: ['f1', 'f2'],
});
assert.equal(reorderedCount, 1);
const [afterSortRoot] = await sortMock.api.bookmarks.getSubTree('1');
assert.deepEqual(
  (afterSortRoot.children || []).map((c) => c.id),
  ['f1', 'f2', 'b1'],
  'applySemanticOrdering must move folders ahead of root bookmarks in desired order',
);

// Merging a wrapper folder into its parent lifts child folders up cleanly in buildProjectedFolders
const wrapperProjected = buildProjectedFolders(
  [
    { id: 'w', parentId: '1', title: '工作', pathLabel: '工作' },
    { id: 'erp', parentId: 'w', title: 'ERP 项目', pathLabel: '工作 / ERP 项目' },
    { id: 'erp-dev', parentId: 'erp', title: 'ERP 开发与配置', pathLabel: '工作 / ERP 项目 / ERP 开发与配置' },
  ],
  [
    {
      uid: 'aud-wrap',
      type: 'merge',
      sourceId: 'erp',
      sourcePath: '工作 / ERP 项目',
      targetId: 'w',
      targetPath: '工作',
      reason: 'Flatten wrapper layer',
    },
  ],
  '1',
);
assert.equal(wrapperProjected.some((f) => f.id === 'erp'), false);
assert.equal(
  wrapperProjected.find((f) => f.id === 'erp-dev')?.pathLabel,
  '工作 / ERP 开发与配置',
  'child of a merged wrapper folder should lift cleanly to parent path',
);

// Projecting Stage 2 items across confirmed merges + renames prevents redundant fake move cards
const mergedStructure: FolderAuditSuggestion[] = [
  {
    uid: 'aud-m1',
    type: 'merge',
    sourceId: 'test-env',
    sourcePath: '工作 / 测试环境',
    targetId: 'prod-env',
    targetPath: '工作 / 生产环境',
    reason: '合并为业务系统',
  },
  {
    uid: 'aud-r1',
    type: 'rename',
    folderId: 'prod-env',
    folderPath: '工作 / 生产环境',
    newName: '业务系统',
    reason: '覆盖正式与测试环境',
  },
];
const projectedSysFolders = buildProjectedFolders(
  [
    { id: 'w', parentId: '1', title: '工作', pathLabel: '工作' },
    { id: 'prod-env', parentId: 'w', title: '生产环境', pathLabel: '工作 / 生产环境' },
    { id: 'test-env', parentId: 'w', title: '测试环境', pathLabel: '工作 / 测试环境' },
  ],
  mergedStructure,
  '1',
);
assert.equal(projectedSysFolders.some((f) => f.id === 'test-env'), false);
assert.equal(projectedSysFolders.find((f) => f.id === 'prod-env')?.pathLabel, '工作 / 业务系统');

const { projectedItems: stage2ProjItems, origById: stage2OrigMap } = projectItemsForConfirmedStructure(
  [
    { id: 'sit1', title: 'Acme ERP · SIT', url: 'http://198.51.100.10:8080/erp', folderId: 'test-env', folderPath: '工作 / 测试环境' },
  ],
  mergedStructure,
  projectedSysFolders,
);
assert.equal(stage2ProjItems[0]?.folderId, 'prod-env');
assert.equal(stage2ProjItems[0]?.folderPath, '工作 / 业务系统');

const restoredUnchanged = restoreProjectedBatchOriginals(
  [
    {
      id: 'sit1',
      url: 'http://198.51.100.10:8080/erp',
      originalFolderId: 'prod-env',
      originalFolderPath: '工作 / 业务系统',
      suggestedFolderId: 'prod-env',
      suggestedFolderPath: '工作 / 业务系统',
      folderChanged: false,
      originalTitle: 'Acme ERP · SIT',
      suggestedTitle: 'Acme ERP · SIT',
      titleChanged: false,
      reason: t('reasonNoChange'),
      changed: false,
    },
  ],
  stage2OrigMap,
);
assert.equal(restoredUnchanged[0]?.folderChanged, false);
assert.equal(restoredUnchanged[0]?.originalFolderId, 'test-env');
assert.equal(restoredUnchanged[0]?.suggestedFolderId, 'test-env');

// Public metadata fetch parsing, private host filter, context merge precedence, and anti-churn guard
assert.equal(isPrivateOrInternalHost('http://198.51.100.10/login'), true);
assert.equal(isPrivateOrInternalHost('http://10.0.0.10/meeting'), true);
assert.equal(isPrivateOrInternalHost('http://localhost:3000'), true);
assert.equal(isPrivateOrInternalHost('https://github.com/mui/base-ui'), false);

const parsedMeta = parseHtmlMetadata(
  '<html><head><title>Base UI &amp; React</title><link rel="icon" href="/assets/icon.png"><meta property="og:description" content="Unstyled UI components"></head><body><h1>Base UI</h1></body></html>',
  'https://base-ui.com/docs/intro',
);
assert.deepEqual(parsedMeta, {
  rawTitle: 'Base UI & React',
  description: 'Unstyled UI components',
  h1: 'Base UI',
  excerpt: 'Base UI',
  iconUrl: 'https://base-ui.com/assets/icon.png',
});
assert.equal(parseHtmlMetadata('<html><head><title>Sign in</title></head></html>'), null);

const richForumMeta = parseHtmlMetadata(
  `<html><head><title>Example Forum - AI</title><meta name="description" content="AI SEO slogan"></head><body><script>var bad=1;</script><nav>Home Login Register</nav><main>${'Real discussion about VPS deals, casual watercooler chat, hardware, and general tech topics. '.repeat(3)}</main><footer>Copyright 2026</footer></body></html>`,
);
assert.equal(richForumMeta?.excerpt?.includes('Real discussion about VPS deals'), true);
assert.equal(richForumMeta?.excerpt?.includes('var bad=1'), false);
assert.equal(richForumMeta?.excerpt?.includes('Copyright 2026'), false);
assert.equal(richForumMeta?.excerpt?.includes('Home Login Register'), false);

const legacyHeadOnlyCtx = mergeBookmarkContextEntry(undefined, {
  rawTitle: 'Legacy',
  description: 'Head only',
  source: 'fetch',
  capturedAt: 1000,
});
assert.equal(isContextFreshForFetch(legacyHeadOnlyCtx, 2000), false, 'legacy head-only fetch entries should upgrade once for body excerpts');
const upgradedBodyCtx = mergeBookmarkContextEntry(legacyHeadOnlyCtx, {
  bodyChecked: true,
  source: 'fetch',
  capturedAt: 2000,
});
assert.equal(isContextFreshForFetch(upgradedBodyCtx, 3000), true, 'bodyChecked entries should stay fresh for 30 days');

const tabCtx = mergeBookmarkContextEntry(undefined, {
  rawTitle: 'Live Tab Title',
  description: 'Logged-in doc summary',
  source: 'tab',
  capturedAt: 1000,
});
assert.equal(isContextFreshForFetch(tabCtx, 999_999_999_999), true);
const mergedAfterFetch = mergeBookmarkContextEntry(tabCtx, {
  rawTitle: 'Generic Fetch Title',
  description: 'Generic marketing blurb',
  source: 'fetch',
  capturedAt: 2000,
});
assert.equal(mergedAfterFetch.description, 'Logged-in doc summary', 'fetch must not overwrite richer tab context');

assert.equal(
  shouldSuppressTitleChurn('mui/base-ui · React 无样式组件', 'mui/base-ui'),
  true,
  'must never strip purpose from existing Name · purpose title',
);
assert.equal(
  shouldSuppressTitleChurn('Tailwind CSS', 'TailwindCSS'),
  true,
  'must suppress purely cosmetic spacing/punctuation churn',
);
assert.equal(
  shouldSuppressTitleChurn('(12) 收件箱 - Gmail', 'Gmail'),
  false,
  'should still allow cleaning obvious unread-count noise',
);
assert.equal(
  shouldSuppressTitleChurn('示例项目上线初始化进度计划表', '示例项目上线初始化'),
  true,
  'must not artificially truncate a clean full title into a shorter substring',
);
assert.equal(
  shouldSuppressTitleChurn('示例论坛 · AI 技术交流', '示例论坛 · 综合技术交流社区'),
  false,
  'must allow correcting an inaccurate purpose when real body content improves understanding',
);
assert.equal(
  shouldSuppressTitleChurn('Notion 首页', 'Notion'),
  false,
  'should still allow stripping redundant Home suffix',
);
assert.equal(
  shouldSuppressTitleChurn('ProxyHub', 'ProxyHub · 代理节点管理'),
  false,
  'should allow enriching an opaque title with its clear purpose',
);

// Legacy bookmark context storage key migration (puffin -> bibo)
const legacyContextStore: Record<string, unknown> = {
  puffin_bookmark_context_v1: {
    [contextKeyForUrl('https://legacy.example/')]: {
      url: 'https://legacy.example/',
      summary: 'Legacy cached summary',
      source: 'fetch',
      capturedAt: 1234,
    },
  },
};
(globalThis as unknown as { chrome: unknown }).chrome = {
  storage: createMockStorage(legacyContextStore),
};
const migratedContexts = await loadBookmarkContexts();
assert.equal(migratedContexts[contextKeyForUrl('https://legacy.example/')]?.summary, 'Legacy cached summary');
assert.equal(BOOKMARK_CONTEXT_STORAGE_KEY in legacyContextStore, true);
assert.equal('puffin_bookmark_context_v1' in legacyContextStore, false);

// Context cache summary distillation, clearRawExcerpt compaction, edit, delete & clear
const cacheMockStore: Record<string, unknown> = {};
(globalThis as unknown as { chrome: unknown }).chrome = {
  storage: createMockStorage(cacheMockStore),
};
await saveBookmarkContextsPatch([
  { url: 'https://a.example/', patch: { rawTitle: 'Site A', excerpt: 'Long noisy scraped text', source: 'fetch', bodyChecked: true } },
  { url: 'https://b.example/', patch: { rawTitle: 'Site B', excerpt: 'Body B', source: 'tab' } },
]);
await saveBookmarkContextsPatch([
  { url: 'https://a.example/', patch: { summary: 'Distilled factual summary A', clearRawExcerpt: true, bodyChecked: true } },
]);
const afterSummaryMap = await loadBookmarkContexts();
const aKey = contextKeyForUrl('https://a.example/');
assert.equal(afterSummaryMap[aKey]?.summary, 'Distilled factual summary A');
assert.equal(afterSummaryMap[aKey]?.excerpt, undefined, 'bulky raw excerpt must be dropped once distilled summary is saved');

// Live tab capture with fresh rendered DOM excerpt invalidates stale fetch-only summary
const liveUpgradeEntry = mergeBookmarkContextEntry(afterSummaryMap[aKey], {
  excerpt: 'Real logged-in SPA content: My Blog Drafts',
  source: 'tab',
  capturedAt: 5000,
});
assert.equal(liveUpgradeEntry.summary, undefined, 'fresh live tab excerpt must invalidate stale fetch-only summary');
assert.equal(liveUpgradeEntry.excerpt, 'Real logged-in SPA content: My Blog Drafts');

// Visual-salience heading scoring prefers bold upper-center workspace headings over top logos and regular menus
const topLogoScore = scoreVisualHeadingCandidate({
  text: 'Cloud Docs Workspace',
  fontSize: 18,
  fontWeight: 700,
  top: 14,
  left: 36,
  viewportWidth: 1440,
});
const centerHeadingScore = scoreVisualHeadingCandidate({
  text: '项目文档',
  fontSize: 18,
  fontWeight: 700,
  top: 82,
  left: 280,
  viewportWidth: 1440,
});
const tableRowScore = scoreVisualHeadingCandidate({
  text: 'release-notes-2026-01-01.docx',
  fontSize: 13,
  fontWeight: 400,
  top: 180,
  left: 260,
  viewportWidth: 1440,
});
assert.equal(topLogoScore, -1, 'top-bar chrome above 36px must be filtered out to match runtime scrapeActivePage');
assert.equal(centerHeadingScore > topLogoScore, true, 'upper-center bold heading must beat top-left navbar logo');
assert.equal(tableRowScore, -1, 'regular body/table row font size must be filtered out');

const attachedSummaryItems = attachContextToItems(
  [{ id: 'sa', title: 'A', url: 'https://a.example/', folderId: 'f1', folderPath: 'Tools' }],
  afterSummaryMap,
);
assert.equal(attachedSummaryItems[0]?.summary, 'Distilled factual summary A');
assert.equal(attachedSummaryItems[0]?.excerpt, undefined);

const editedMap = await updateBookmarkContextSummary(aKey, 'User refined summary A');
assert.equal(editedMap[aKey]?.summary, 'User refined summary A');

assert.equal(Object.keys(await loadBookmarkContexts()).length, 2);
await deleteBookmarkContextKey(aKey);
assert.equal(Object.keys(await loadBookmarkContexts()).length, 1);
await clearBookmarkContexts();
assert.equal(Object.keys(await loadBookmarkContexts()).length, 0);

// Negative fetch caching prevents retrying unreachable/login-walled URLs on every run
const failedFetchCtx = mergeBookmarkContextEntry(undefined, { source: 'fetch', fetchFailed: true, capturedAt: 1000 });
assert.equal(isContextFreshForFetch(failedFetchCtx, 1000 + 2 * 24 * 60 * 60 * 1000), true);
assert.equal(isContextFreshForFetch(failedFetchCtx, 1000 + 8 * 24 * 60 * 60 * 1000), false);
assert.equal(countRichBookmarkContexts({ 'a.com': failedFetchCtx, 'b.com': tabCtx }), 1);
const upgradedFromTab = mergeBookmarkContextEntry(failedFetchCtx, {
  rawTitle: 'Logged-in ERP',
  source: 'tab',
  capturedAt: 2000,
});
assert.equal(Boolean(upgradedFromTab.fetchFailed), false);
assert.equal(countRichBookmarkContexts({ 'a.com': upgradedFromTab }), 1);

// Deterministic folder diagnostics: small categories <= 15 flatten completely, medium categories flag > 3 subfolders
const diagInput = [
  { id: 'w', parentId: '1', depth: 1, title: '工作', path: '工作', directCount: 1, totalCount: 27, samples: [] },
  { id: 'w1', parentId: 'w', depth: 2, title: '生产环境', path: '工作 / 生产环境', directCount: 4, totalCount: 4, samples: [] },
  { id: 'w2', parentId: 'w', depth: 2, title: '测试环境', path: '工作 / 测试环境', directCount: 4, totalCount: 4, samples: [] },
  { id: 'w3', parentId: 'w', depth: 2, title: '开发', path: '工作 / 开发', directCount: 7, totalCount: 7, samples: [] },
  { id: 'w4', parentId: 'w', depth: 2, title: '文档', path: '工作 / 文档', directCount: 8, totalCount: 8, samples: [] },
  { id: 'w5', parentId: 'w', depth: 2, title: '行政', path: '工作 / 行政', directCount: 3, totalCount: 3, samples: [] },
  { id: 't', parentId: '1', depth: 1, title: '工具', path: '工具', directCount: 6, totalCount: 9, samples: [] },
  { id: 't1', parentId: 't', depth: 2, title: 'AI 工具', path: '工具 / AI 工具', directCount: 3, totalCount: 3, samples: [] },
];
const diagRes = analyzeFolderDiagnostics(diagInput);
assert.equal(diagRes.mustFlatten.length, 1);
assert.equal(diagRes.mustFlatten[0]?.sourceId, 't1');
assert.equal(diagRes.mustFlatten[0]?.targetId, 't');
assert.equal(diagRes.excessSubfolderParents.length, 1);
assert.equal(diagRes.excessSubfolderParents[0]?.folderId, 'w');
assert.equal(diagRes.excessSubfolderParents[0]?.targetMaxSubfolders, 4);
assert.equal(diagRes.excessSubfolderParents[0]?.orphanDirectCount, 1);
const fourSubfolderDiag = analyzeFolderDiagnostics(diagInput.filter((f) => f.id !== 'w5'));
assert.equal(
  fourSubfolderDiag.excessSubfolderParents.length,
  0,
  '4 subfolders under a 16-40 item category is healthy and must not trigger forced consolidation',
);

const guaranteed = appendDeterministicStructureSuggestions([], diagRes);
assert.equal(guaranteed.length, 1);
assert.equal(guaranteed[0]?.type, 'merge');
assert.equal(guaranteed[0]?.sourceId, 't1');
assert.equal(guaranteed[0]?.targetId, 't');

// Promoting a distinct domain subfolder to rootId is valid and prevents deterministic flattening from overriding it
const promoted = validateFolderAuditSuggestions({
  rootId: '1',
  folders: diagInput,
  rawSuggestions: [
    { type: 'move_folder', folderId: 't1', targetParentId: '1', reason: 'Promote distinct domain to root' },
  ],
});
assert.equal(promoted.length, 1);
assert.equal(promoted[0]?.type, 'move_folder');
assert.equal(promoted[0]?.targetParentId, '1');
assert.equal(promoted[0]?.targetParentPath, t('rootFolderLabel'));
const withPromotion = appendDeterministicStructureSuggestions(promoted, diagRes);
assert.equal(withPromotion.length, 1, 'deterministic flattener must not override a root promotion');

// Missing favicon detection helpers, safety URL guard, TTL, and background tab lifecycle
assert.equal(isSafeUrlForIconRefresh('https://example.com/app'), true);
assert.equal(isSafeUrlForIconRefresh('https://example.com/logout'), false);
assert.equal(isSafeUrlForIconRefresh('https://example.com/api?action=delete'), false);
assert.equal(isSafeUrlForIconRefresh('chrome://extensions'), false);
assert.equal(pixelsEqual(new Uint8ClampedArray([1, 2, 3, 4]), new Uint8ClampedArray([1, 2, 3, 4])), true);
assert.equal(pixelsEqual(new Uint8ClampedArray([1, 2, 3, 4]), new Uint8ClampedArray([1, 2, 3, 5])), false);

const iconCheckedCtx = mergeBookmarkContextEntry(undefined, { iconCheckedAt: 5000, capturedAt: 5000 });
assert.equal(isIconRefreshFresh(iconCheckedCtx, 5000 + 2 * 24 * 60 * 60 * 1000), true);
assert.equal(isIconRefreshFresh(iconCheckedCtx, 5000 + 8 * 24 * 60 * 60 * 1000), false);
assert.equal(
  isContextFreshForFetch(iconCheckedCtx, 5000 + 1000),
  false,
  'iconCheckedAt alone must not block later page summary fetching',
);

const createdTabs: Array<{ url: string; active: boolean }> = [];
const removedTabIds: number[] = [];
const tabListeners = new Set<(id: number, info: { status?: string; favIconUrl?: string }) => void>();
(globalThis as unknown as { chrome: unknown }).chrome = {
  tabs: {
    create: async (opts: { url: string; active: boolean }) => {
      createdTabs.push(opts);
      setTimeout(() => {
        for (const fn of tabListeners) fn(77, { favIconUrl: 'https://example.com/favicon.ico' });
      }, 10);
      return { id: 77 };
    },
    remove: async (id: number) => {
      removedTabIds.push(id);
    },
    onUpdated: {
      addListener: (fn: (id: number, info: { status?: string; favIconUrl?: string }) => void) => {
        tabListeners.add(fn);
      },
      removeListener: (fn: (id: number, info: { status?: string; favIconUrl?: string }) => void) => {
        tabListeners.delete(fn);
      },
    },
  },
};
const refreshedTab = await refreshSingleUrlInBackgroundTab('https://example.com', 2000);
assert.equal(refreshedTab, true);
assert.deepEqual(createdTabs, [{ url: 'https://example.com', active: false }]);
assert.deepEqual(removedTabIds, [77]);
assert.equal(tabListeners.size, 0, 'tab update listener must be cleaned up after tab closes');

// Stage 1 must check hasModelPermission() first so an expired user gesture after icon refresh never causes false denial
(globalThis as unknown as { chrome: unknown }).chrome = {
  permissions: {
    contains: async () => true,
    request: async () => {
      throw new Error('This function must be called during a user gesture.');
    },
  },
};
const gestureErrors: string[] = [];
const s1GestureRes = await runOrganizeStage1({
  ai: { apiKey: 'sk-test', model: 'deepseek-flash' },
  rootId: '1',
  activeScope: { id: 'f1', label: 'Dev (0)', items: [] },
  auditFolders: [],
  runFolderAudit: false,
  enrichMetadata: false,
  refreshIcons: false,
  signal: new AbortController().signal,
  callbacks: {
    onStageText: () => {},
    onError: (m) => gestureErrors.push(m),
    onDuplicates: () => {},
    onEmptyFolders: () => {},
    onStructureAudit: () => {},
  },
});
assert.equal(s1GestureRes.permissionDenied, false);
assert.equal(s1GestureRes.aiAvailable, true);
assert.equal(gestureErrors.length, 0);

// Concurrent saveBookmarkContextsPatch calls must serialize and never drop earlier batch summaries
const delayedStore: Record<string, unknown> = {};
(globalThis as unknown as { chrome: unknown }).chrome = {
  storage: {
    local: {
      get: async (keys: string | string[]) => {
        await new Promise((r) => setTimeout(r, 15));
        const list = Array.isArray(keys) ? keys : [keys];
        const out: Record<string, unknown> = {};
        for (const k of list) {
          if (k in delayedStore) out[k] = structuredClone(delayedStore[k]);
        }
        return out;
      },
      set: async (obj: Record<string, unknown>) => {
        await new Promise((r) => setTimeout(r, 15));
        Object.assign(delayedStore, structuredClone(obj));
      },
    },
  },
};
await Promise.all([
  saveBookmarkContextsPatch([{ url: 'https://batch1.example/', patch: { summary: 'Summary 1', clearRawExcerpt: true, bodyChecked: true } }]),
  saveBookmarkContextsPatch([{ url: 'https://batch2.example/', patch: { summary: 'Summary 2', clearRawExcerpt: true, bodyChecked: true } }]),
]);
const serializedMap = await loadBookmarkContexts();
assert.equal(serializedMap[contextKeyForUrl('https://batch1.example/')]?.summary, 'Summary 1');
assert.equal(serializedMap[contextKeyForUrl('https://batch2.example/')]?.summary, 'Summary 2');

// Updating iconCheckedAt alone must preserve prior capturedAt so failed/content fetch TTLs do not extend forever
const failedBeforeIcon = mergeBookmarkContextEntry(undefined, {
  source: 'fetch',
  fetchFailed: true,
  capturedAt: 1000,
});
const afterIconOnlyPatch = mergeBookmarkContextEntry(failedBeforeIcon, { iconCheckedAt: 900_000 }, 900_000);
assert.equal(afterIconOnlyPatch.capturedAt, 1000, 'iconCheckedAt-only patch must preserve prev.capturedAt');
assert.equal(afterIconOnlyPatch.iconCheckedAt, 900_000);

// Aborting refreshSingleUrlInBackgroundTab mid-load must return false so the URL is not marked checked for 7 days
const abortTabListeners = new Set<(id: number, info: { status?: string; favIconUrl?: string }) => void>();
const abortRemovedTabs: number[] = [];
(globalThis as unknown as { chrome: unknown }).chrome = {
  tabs: {
    create: async () => ({ id: 88 }),
    remove: async (id: number) => {
      abortRemovedTabs.push(id);
    },
    onUpdated: {
      addListener: (fn: (id: number, info: { status?: string; favIconUrl?: string }) => void) => {
        abortTabListeners.add(fn);
      },
      removeListener: (fn: (id: number, info: { status?: string; favIconUrl?: string }) => void) => {
        abortTabListeners.delete(fn);
      },
    },
  },
};
const abortCtrl = new AbortController();
setTimeout(() => abortCtrl.abort(), 15);
const abortedRefreshRes = await refreshSingleUrlInBackgroundTab('https://slow.example/', 2000, abortCtrl.signal);
assert.equal(abortedRefreshRes, false, 'aborted background icon refresh must return false');
assert.deepEqual(abortRemovedTabs, [88]);
assert.equal(abortTabListeners.size, 0);

// fetchPublicPageMeta must reject responses that redirect to a private/internal host
let redirectBodyCancelled = false;
globalThis.fetch = (async () =>
  ({
    ok: true,
    url: 'http://10.0.0.5/internal-admin',
    headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
    body: {
      cancel: async () => {
        redirectBodyCancelled = true;
      },
    },
  }) as unknown as Response) as typeof fetch;
const redirectedMeta = await fetchPublicPageMeta('https://public.example/redirect');
assert.equal(redirectedMeta, null, 'post-redirect private host must be rejected');
assert.equal(redirectBodyCancelled, true);

console.log('PASS manifest invariants, locale parity, permission gate & automatic pre-apply snapshot');

console.log('ALL TESTS PASSED');

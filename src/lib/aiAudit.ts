import { callModelJson, toCleanId } from './aiClient.ts';
import {
  analyzeFolderDiagnostics,
  appendDeterministicStructureSuggestions,
  buildCompactAuditTree,
  buildDiagnosticsPromptPayload,
} from './folderDiagnostics.ts';
import { isChineseLocale, t } from './i18n.ts';
import type { AiConfig } from './types.ts';

export type FolderAuditActionType = 'merge' | 'delete_empty' | 'rename' | 'create' | 'move_folder';

export interface FolderAuditSuggestion {
  uid: string;
  type: FolderAuditActionType;
  reason: string;
  sourceId?: string;
  sourcePath?: string;
  targetId?: string;
  targetPath?: string;
  folderId?: string;
  folderPath?: string;
  newName?: string;
  targetParentId?: string;
  targetParentPath?: string;
  parentId?: string;
  parentPath?: string;
  moveBookmarkIds?: string[];
}

export interface AuditFolderSummary {
  id: string;
  parentId: string;
  depth: number;
  title: string;
  path: string;
  directCount: number;
  totalCount: number;
  samples: Array<{ id: string; title: string; host: string; url?: string; description?: string }>;
}

interface ValidationState {
  rootId: string;
  folders: AuditFolderSummary[];
  byId: Map<string, AuditFolderSummary>;
  allBookmarkIds: Set<string>;
  suggestions: FolderAuditSuggestion[];
  seenKey: Set<string>;
  mergeMap: Map<string, string>;
  mergedSourceIds: Set<string>;
  mergeTargetIds: Set<string>;
  deletedEmptyIds: Set<string>;
  renamedFolderIds: Set<string>;
  movedFolderIds: Set<string>;
  moveTargetParentIds: Set<string>;
  createParentIds: Set<string>;
  seq: number;
}

function wouldCreateMergeCycle(
  sourceId: string,
  targetId: string,
  mergeMap: Map<string, string>,
): boolean {
  let cur: string | undefined = targetId;
  const visited = new Set<string>();
  while (cur && !visited.has(cur)) {
    if (cur === sourceId) return true;
    visited.add(cur);
    cur = mergeMap.get(cur);
  }
  return false;
}

function isDescendant(
  byId: Map<string, AuditFolderSummary>,
  id: string,
  maybeAncestor: string,
): boolean {
  let cur = byId.get(id);
  while (cur) {
    if (cur.id === maybeAncestor) return true;
    cur = byId.get(cur.parentId);
  }
  return false;
}

function resolveFinalMergeTarget(
  targetId: string,
  mergeMap: Map<string, string>,
): string {
  let cur = targetId;
  const visited = new Set<string>();
  while (mergeMap.has(cur) && !visited.has(cur)) {
    visited.add(cur);
    cur = mergeMap.get(cur)!;
  }
  return cur;
}

function subtreeHeight(folders: AuditFolderSummary[], folderId: string): number {
  let maxChild = 0;
  for (const f of folders) {
    if (f.parentId === folderId) {
      maxChild = Math.max(maxChild, subtreeHeight(folders, f.id));
    }
  }
  return 1 + maxChild;
}

function nonEmptySubtreeHeight(folders: AuditFolderSummary[], folderId: string): number {
  let maxChild = 0;
  for (const f of folders) {
    if (f.parentId === folderId && f.totalCount > 0) {
      maxChild = Math.max(maxChild, nonEmptySubtreeHeight(folders, f.id));
    }
  }
  return 1 + maxChild;
}

function incomingMergeChildHeight(
  folders: AuditFolderSummary[],
  folderId: string,
  mergeMap: Map<string, string>,
  visited = new Set<string>(),
): number {
  if (visited.has(folderId)) return 0;
  visited.add(folderId);

  let maxChild = 0;
  for (const f of folders) {
    if (f.parentId === folderId && f.totalCount > 0) {
      maxChild = Math.max(maxChild, nonEmptySubtreeHeight(folders, f.id));
    }
  }
  for (const [srcId, dstId] of mergeMap) {
    if (dstId === folderId) {
      maxChild = Math.max(
        maxChild,
        incomingMergeChildHeight(folders, srcId, mergeMap, visited),
      );
    }
  }
  return maxChild;
}

function collectMergeSuggestions(
  rawSuggestions: Array<Record<string, unknown>>,
  state: ValidationState,
): void {
  for (const raw of rawSuggestions) {
    if (!raw || typeof raw !== 'object' || String(raw.type || '') !== 'merge') continue;
    const sourceId = toCleanId(raw.sourceId);
    const targetId = toCleanId(raw.targetId);
    const src = state.byId.get(sourceId);
    const dst = state.byId.get(targetId);
    if (!src || !dst || sourceId === targetId || isDescendant(state.byId, targetId, sourceId)) continue;
    if (state.mergedSourceIds.has(sourceId) || wouldCreateMergeCycle(sourceId, targetId, state.mergeMap)) {
      continue;
    }
    const finalTargetId = resolveFinalMergeTarget(targetId, state.mergeMap);
    const finalDst = state.byId.get(finalTargetId);
    if (!finalDst || isDescendant(state.byId, finalTargetId, sourceId)) continue;
    const movedChildHeight = incomingMergeChildHeight(state.folders, sourceId, state.mergeMap);
    if (finalDst.depth + movedChildHeight > 3) continue;

    const key = `merge:${sourceId}:${targetId}`;
    if (state.seenKey.has(key)) continue;

    state.seenKey.add(key);
    state.mergeMap.set(sourceId, targetId);
    state.mergedSourceIds.add(sourceId);
    state.mergeTargetIds.add(targetId);
    state.suggestions.push({
      uid: `aud-${++state.seq}`,
      type: 'merge',
      sourceId,
      sourcePath: src.path,
      targetId,
      targetPath: dst.path,
      reason: String(raw.reason || '').trim().slice(0, 100) || t('reasonStructure'),
    });
  }
}

function collectDeleteEmptySuggestions(
  rawSuggestions: Array<Record<string, unknown>>,
  state: ValidationState,
): void {
  for (const raw of rawSuggestions) {
    if (!raw || typeof raw !== 'object' || String(raw.type || '') !== 'delete_empty') continue;
    const folderId = toCleanId(raw.folderId);
    const folder = state.byId.get(folderId);
    if (!folder || folder.totalCount > 0) continue;
    if (state.mergedSourceIds.has(folderId) || state.mergeTargetIds.has(folderId)) continue;
    const key = `del:${folderId}`;
    if (state.seenKey.has(key)) continue;

    state.seenKey.add(key);
    state.deletedEmptyIds.add(folderId);
    state.suggestions.push({
      uid: `aud-${++state.seq}`,
      type: 'delete_empty',
      folderId,
      folderPath: folder.path,
      reason: String(raw.reason || '').trim().slice(0, 100) || t('reasonEmptyFolder'),
    });
  }
}

function canMoveFolder(
  folderId: string,
  targetParentId: string,
  removedIds: Set<string>,
  state: ValidationState,
): boolean {
  const src = state.byId.get(folderId);
  const toRoot = targetParentId === state.rootId;
  const dstParent = toRoot ? undefined : state.byId.get(targetParentId);
  if (!src || (!toRoot && !dstParent)) return false;
  if (folderId === targetParentId || src.parentId === targetParentId) return false;
  if (!toRoot && isDescendant(state.byId, targetParentId, folderId)) return false;
  const effectiveHeight = Math.max(
    subtreeHeight(state.folders, folderId),
    1 + incomingMergeChildHeight(state.folders, folderId, state.mergeMap),
  );
  const dstDepth = toRoot ? 0 : dstParent!.depth;
  if (dstDepth + effectiveHeight > 3) return false;
  if (removedIds.has(folderId) || (!toRoot && removedIds.has(targetParentId))) return false;
  if (state.movedFolderIds.has(targetParentId) || state.moveTargetParentIds.has(folderId)) return false;
  return true;
}

function collectMutationSuggestions(
  rawSuggestions: Array<Record<string, unknown>>,
  removedIds: Set<string>,
  state: ValidationState,
): void {
  for (const raw of rawSuggestions) {
    if (!raw || typeof raw !== 'object') continue;
    const type = String(raw.type || '');
    const reason = String(raw.reason || '').trim().slice(0, 100) || t('reasonStructure');

    if (type === 'rename') {
      const folderId = toCleanId(raw.folderId);
      const newName = String(raw.newName || '').trim().slice(0, 24);
      const folder = state.byId.get(folderId);
      if (!folder || !newName || newName === folder.title || removedIds.has(folderId)) continue;
      const key = `ren:${folderId}`;
      if (state.seenKey.has(key)) continue;
      state.seenKey.add(key);
      state.renamedFolderIds.add(folderId);
      state.suggestions.push({
        uid: `aud-${++state.seq}`,
        type: 'rename',
        folderId,
        folderPath: folder.path,
        newName,
        reason,
      });
      continue;
    }

    if (type === 'create') {
      const pid = toCleanId(raw.parentId) || state.rootId;
      const parentFolder = state.byId.get(pid);
      if (pid !== state.rootId && (!parentFolder || parentFolder.depth >= 3 || removedIds.has(pid))) {
        continue;
      }
      const parentId = pid === state.rootId ? state.rootId : parentFolder!.id;
      const newName = String(raw.newName || '').trim().slice(0, 24);
      if (!newName) continue;
      const key = `cre:${parentId}:${newName.toLowerCase()}`;
      if (state.seenKey.has(key)) continue;
      state.seenKey.add(key);
      state.createParentIds.add(parentId);
      const moveBookmarkIds = Array.isArray(raw.moveBookmarkIds)
        ? raw.moveBookmarkIds.map((x) => toCleanId(x)).filter((id) => state.allBookmarkIds.has(id))
        : [];
      const parentPath =
        parentId === state.rootId ? t('rootFolderLabel') : state.byId.get(parentId)?.path || t('rootFolderLabel');
      state.suggestions.push({
        uid: `aud-${++state.seq}`,
        type: 'create',
        parentId,
        parentPath,
        newName,
        moveBookmarkIds,
        reason,
      });
      continue;
    }

    if (type === 'move_folder') {
      const folderId = toCleanId(raw.folderId);
      const targetParentId = toCleanId(raw.targetParentId);
      if (!canMoveFolder(folderId, targetParentId, removedIds, state)) continue;
      const key = `move:${folderId}`;
      if (state.seenKey.has(key)) continue;
      state.seenKey.add(key);
      state.movedFolderIds.add(folderId);
      state.moveTargetParentIds.add(targetParentId);
      const targetParentPath =
        targetParentId === state.rootId
          ? t('rootFolderLabel')
          : state.byId.get(targetParentId)!.path;
      state.suggestions.push({
        uid: `aud-${++state.seq}`,
        type: 'move_folder',
        folderId,
        folderPath: state.byId.get(folderId)!.path,
        targetParentId,
        targetParentPath,
        reason,
      });
    }
  }
}

export function validateFolderAuditSuggestions(params: {
  rootId: string;
  folders: AuditFolderSummary[];
  rawSuggestions: Array<Record<string, unknown>>;
}): FolderAuditSuggestion[] {
  const { rootId, folders, rawSuggestions } = params;
  const allBookmarkIds = new Set<string>();
  for (const f of folders) {
    for (const s of f.samples) allBookmarkIds.add(s.id);
  }

  const state: ValidationState = {
    rootId,
    folders,
    byId: new Map(folders.map((f) => [f.id, f])),
    allBookmarkIds,
    suggestions: [],
    seenKey: new Set<string>(),
    mergeMap: new Map<string, string>(),
    mergedSourceIds: new Set<string>(),
    mergeTargetIds: new Set<string>(),
    deletedEmptyIds: new Set<string>(),
    renamedFolderIds: new Set<string>(),
    movedFolderIds: new Set<string>(),
    moveTargetParentIds: new Set<string>(),
    createParentIds: new Set<string>(),
    seq: 0,
  };

  // Validate destructive actions first so later checks do not depend on model output order.
  collectMergeSuggestions(rawSuggestions, state);
  collectDeleteEmptySuggestions(rawSuggestions, state);

  const removedIds = new Set<string>([...state.mergedSourceIds, ...state.deletedEmptyIds]);
  collectMutationSuggestions(rawSuggestions, removedIds, state);

  return state.suggestions;
}

export async function auditFolderStructure(params: {
  ai: AiConfig;
  rootId: string;
  folders: AuditFolderSummary[];
  signal?: AbortSignal;
}): Promise<{ summary: string; suggestions: FolderAuditSuggestion[]; folderOrder: string[] }> {
  const { ai, rootId, folders, signal } = params;
  const reasonLang = isChineseLocale() ? 'Simplified Chinese' : 'English';

  const systemPrompt = [
    'You are a human-centric bookmark folder structure advisor. Optimize for fastest visual scanning and zero guesswork while respecting the user\'s top-level categories. Return strictly valid JSON:',
    '{"summary":"Brief structural summary (1-2 sentences)","folderOrder":["existing folder IDs ordered by category priority"],"suggestions":[...]}',
    'Each suggestion must use one of these 4 shapes (do NOT report empty folders—handled locally):',
    '1. Move or promote folder: {"type":"move_folder","folderId":"folder ID","targetParentId":"root ID or parent folder ID","reason":"short reason"} — use targetParentId = root ID to promote a distinct top-level domain up out of a parent folder.',
    '2. Create folder: {"type":"create","parentId":"root ID or depth-1 folder ID","newName":"new name","moveBookmarkIds":["bookmark IDs to move"],"reason":"short reason"}',
    '3. Merge or flatten: {"type":"merge","sourceId":"EXISTING folder ID","targetId":"EXISTING folder ID","reason":"short reason"} — BOTH IDs must already exist in the folder tree. NEVER merge into a newly created folder. To combine sibling folders A and B into a broader name C, emit merge(sourceId=B, targetId=A) AND rename(folderId=A, newName=C).',
    '4. Rename folder: {"type":"rename","folderId":"folder ID","newName":"new name","reason":"short reason"}',
    'Rules:',
    '- folderOrder: order existing folder IDs semantically (core work/primary categories first, dev/tech next, general utilities/reference next, entertainment/lifestyle next, read-later / reading-list inbox folder last).',
    '- Use each sample\'s url and page description alongside title to infer real purpose; never guess blindly from short titles.',
    '- Core information-architecture standards (address EVERY item in Diagnostics—never leave half-flattened groups):',
    '  1) Flat-first for small same-domain categories (<= 15 items): if a depth-1 folder has totalCount <= 15 and contains subfolders belonging to the SAME domain (e.g. video + social inside Entertainment), flatten ALL of them into that parent via merge.',
    '  2) Keep distinct top-level domains separate (NEVER mix unrelated domains just to stay flat): if a folder clearly mixes two unrelated primary life/interest domains—for example personal software development/coding/AI repos & APIs mixed together with everyday utility tools (mail, lookup sites, proxy, notes)—separate the distinct domain into its own depth-1 folder (via move_folder with targetParentId=rootId if already a subfolder, or create under rootId with moveBookmarkIds). Keep top-level categories lean (~4-6 clear domains, no micro-categories of 1-2 links).',
    '  3) Subfolder budget without forced Frankenstein merges: for folders in diagnostics.excessSubfolderParents (5+ subfolders in a 16-40 item category), consolidate down to 3-4 cohesive level-2 subfolders via merge(existingB -> existingA) + rename(existingA -> broader scenario name). A 3-4 item subfolder inside a >15 item parent is completely fine if it represents a distinct function (e.g., general office/admin)—NEVER merge it into an unrelated folder (such as Prod/UAT system environments) just because it only has 3-4 items. Only merge subfolders that truly belong to the same project/system/workflow or clearly overlap.',
    '  4) Workflow/scenario over format or host: group level-2 subfolders by business/task scenario ("what links are opened together for one job?"), NEVER by artifact/site format or generic doc hosting domain (do NOT separate project/ERP release sheets, config checklists, approval flows, or issue FAQs from the consoles/repos/tickets of the same system, and do NOT merge them with generic office/admin links merely because both use the same doc host like kdocs/Google Docs).',
    '  5) Strict 2-level target (Root -> Category -> Scenario): never create depth-3 folders; unwrap depth-2 wrapper layers via merge into their depth-1 parent. Also fix meaningless placeholder names (e.g. "New Folder"/"新建文件夹") or severely bloated unsorted folders (25+ mixed items).',
    '- Keep folder naming language consistent; write summary and reason concisely in ' + reasonLang + '. Never invent IDs or duplicate sibling names; return at most 24 suggestions.',
  ].join('\n');

  const diag = analyzeFolderDiagnostics(folders);
  const compactTree = buildCompactAuditTree(folders, diag);

  const { data } = await callModelJson<{
    summary?: string;
    folderOrder?: Array<string | number>;
    suggestions?: Array<Record<string, unknown>>;
  }>(
    ai,
    [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: `Root folder ID: ${rootId}\nDiagnostics:\n${JSON.stringify(buildDiagnosticsPromptPayload(diag))}\nCurrent folder tree:\n${JSON.stringify(compactTree)}`,
      },
    ],
    { thinking: true, maxTokens: 16384, timeoutMs: 120_000, signal },
  );

  const validFolderIds = new Set(folders.map((f) => f.id));
  const folderOrder: string[] = [];
  const seenOrder = new Set<string>();
  for (const rawId of Array.isArray(data.folderOrder) ? data.folderOrder : []) {
    const id = toCleanId(rawId);
    if (id && validFolderIds.has(id) && !seenOrder.has(id)) {
      seenOrder.add(id);
      folderOrder.push(id);
    }
  }

  const aiValidated = validateFolderAuditSuggestions({
    rootId,
    folders,
    rawSuggestions: Array.isArray(data.suggestions) ? data.suggestions : [],
  });
  const suggestions = appendDeterministicStructureSuggestions(aiValidated, diag);
  const fallbackSummary = suggestions.length
    ? t('auditFallbackSummary', suggestions.length)
    : t('folderEmptyDefault');
  return { summary: String(data.summary || '').trim() || fallbackSummary, suggestions, folderOrder };
}

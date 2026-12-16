import { t } from './i18n.ts';
import type { AuditFolderSummary, FolderAuditSuggestion } from './aiAudit.ts';

const SMALL_CATEGORY_FLAT_LIMIT = 15;
const MEDIUM_CATEGORY_MAX_ITEMS = 40;
const MEDIUM_CATEGORY_MAX_SUBFOLDERS = 4;
const LARGE_CATEGORY_MAX_SUBFOLDERS = 6;

export interface DeterministicMergeTarget {
  sourceId: string;
  sourcePath: string;
  targetId: string;
  targetPath: string;
  reason: string;
}

export interface ExcessSubfolderParent {
  folderId: string;
  path: string;
  totalCount: number;
  subfolderCount: number;
  targetMaxSubfolders: number;
  orphanDirectCount: number;
}

export interface FolderStructureDiagnostics {
  subfolderCountById: Map<string, number>;
  mustFlatten: DeterministicMergeTarget[];
  wrapperUnwraps: DeterministicMergeTarget[];
  excessSubfolderParents: ExcessSubfolderParent[];
}

export function analyzeFolderDiagnostics(
  folders: ReadonlyArray<AuditFolderSummary>,
): FolderStructureDiagnostics {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const childrenByParent = new Map<string, AuditFolderSummary[]>();
  for (const f of folders) {
    const list = childrenByParent.get(f.parentId) || [];
    list.push(f);
    childrenByParent.set(f.parentId, list);
  }

  const subfolderCountById = new Map<string, number>();
  for (const f of folders) {
    subfolderCountById.set(f.id, (childrenByParent.get(f.id) || []).length);
  }

  const mustFlatten: DeterministicMergeTarget[] = [];
  const wrapperUnwraps: DeterministicMergeTarget[] = [];
  const excessSubfolderParents: ExcessSubfolderParent[] = [];

  for (const f of folders) {
    const children = (childrenByParent.get(f.id) || []).filter((c) => c.totalCount > 0);
    if (children.length === 0) continue;

    // Rule 1: Depth-1 categories with <= 15 bookmarks scan faster in one flat sorted list.
    if (f.depth === 1 && f.totalCount > 0 && f.totalCount <= SMALL_CATEGORY_FLAT_LIMIT) {
      for (const child of children) {
        mustFlatten.push({
          sourceId: child.id,
          sourcePath: child.path,
          targetId: f.id,
          targetPath: f.path,
          reason: t('reasonFlattenSmallFolder', [f.title, f.totalCount]),
        });
      }
      continue;
    }

    // Rule 2: Depth-2 wrapper folder with almost no direct links wrapping depth-3 subfolders.
    if (f.depth === 2 && f.directCount <= 2) {
      const parent = byId.get(f.parentId);
      if (parent) {
        wrapperUnwraps.push({
          sourceId: f.id,
          sourcePath: f.path,
          targetId: parent.id,
          targetPath: parent.path,
          reason: t('reasonUnwrapDeepFolder'),
        });
      }
      continue;
    }

    // Rule 3: Depth-1 medium/large categories exceeding subfolder budget.
    if (f.depth === 1 && f.totalCount > SMALL_CATEGORY_FLAT_LIMIT) {
      const targetMax =
        f.totalCount <= MEDIUM_CATEGORY_MAX_ITEMS
          ? MEDIUM_CATEGORY_MAX_SUBFOLDERS
          : LARGE_CATEGORY_MAX_SUBFOLDERS;
      if (children.length > targetMax) {
        excessSubfolderParents.push({
          folderId: f.id,
          path: f.path,
          totalCount: f.totalCount,
          subfolderCount: children.length,
          targetMaxSubfolders: targetMax,
          orphanDirectCount: f.directCount > 0 && f.directCount <= 3 ? f.directCount : 0,
        });
      }
    }
  }

  return { subfolderCountById, mustFlatten, wrapperUnwraps, excessSubfolderParents };
}

export function buildDiagnosticsPromptPayload(
  diag: FolderStructureDiagnostics,
): Record<string, unknown> {
  return {
    mustFlattenSubfolders: diag.mustFlatten.map((m) => ({
      sourceId: m.sourceId,
      sourcePath: m.sourcePath,
      targetId: m.targetId,
      targetPath: m.targetPath,
    })),
    wrapperUnwraps: diag.wrapperUnwraps.map((m) => ({
      sourceId: m.sourceId,
      sourcePath: m.sourcePath,
      targetId: m.targetId,
      targetPath: m.targetPath,
    })),
    excessSubfolderParents: diag.excessSubfolderParents,
  };
}

export function buildCompactAuditTree(
  folders: ReadonlyArray<AuditFolderSummary>,
  diag: FolderStructureDiagnostics,
): Array<Record<string, unknown>> {
  return folders.map((f) => ({
    id: f.id,
    parentId: f.parentId,
    depth: f.depth,
    path: f.path,
    directCount: f.directCount,
    totalCount: f.totalCount,
    subfolderCount: diag.subfolderCountById.get(f.id) || 0,
    samples: f.samples.slice(0, 40).map((s) => ({
      id: s.id,
      title: s.title,
      host: s.host,
      ...(s.url ? { url: s.url.slice(0, 120) } : {}),
      ...(s.description ? { description: s.description.slice(0, 100) } : {}),
    })),
  }));
}

export function appendDeterministicStructureSuggestions(
  existing: ReadonlyArray<FolderAuditSuggestion>,
  diag: FolderStructureDiagnostics,
): FolderAuditSuggestion[] {
  const out = [...existing];
  const handledSourceIds = new Set<string>();
  const targetedIds = new Set<string>();

  for (const s of existing) {
    if (s.type === 'merge') {
      if (s.sourceId) handledSourceIds.add(s.sourceId);
      if (s.targetId) targetedIds.add(s.targetId);
    } else if (s.type === 'move_folder' || s.type === 'rename' || s.type === 'delete_empty') {
      if (s.folderId) handledSourceIds.add(s.folderId);
    }
  }

  const deterministic = [...diag.wrapperUnwraps, ...diag.mustFlatten];
  let seq = 0;
  for (const item of deterministic) {
    if (handledSourceIds.has(item.sourceId) || targetedIds.has(item.sourceId)) continue;
    handledSourceIds.add(item.sourceId);
    targetedIds.add(item.targetId);
    out.push({
      uid: `det-${++seq}-${item.sourceId}`,
      type: 'merge',
      sourceId: item.sourceId,
      sourcePath: item.sourcePath,
      targetId: item.targetId,
      targetPath: item.targetPath,
      reason: item.reason,
    });
  }

  return out;
}

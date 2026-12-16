import { useEffect, useMemo, useRef, useState } from 'react';
import type { SelectableAuditRow } from '@/components/batch/OrganizeFolderList';
import {
  buildBookmarkChangesToApply,
  buildBookmarkSortMetaMap,
  clearPlannedFolderRefs,
  computeOrganizeCounts,
  formatApplySummary,
  mergeSelectableFolders,
  toggleAllDupStates,
  transferDupKeepBookmarkRow,
  useOrganizePermissions,
  type EditableBookmarkRow,
  type OrganizePhase,
  type OrganizeSummaryCounts,
} from '@/components/batch/organizeStateHelpers';
import { isAiReady, type AuditFolderSummary } from '@/lib/ai';
import { applyUnifiedOrganizePlan } from '@/lib/batchApply';
import { countRichBookmarkContexts, type BookmarkContextMap } from '@/lib/bookmarkContextStore';
import { collectScopeSubtreeIds } from '@/lib/bookmarks';
import {
  collectDupDeleteIds,
  switchDupGroupKeep,
  toggleDupGroupEntry,
  type DupGroupState,
} from '@/lib/dedup';
import { t } from '@/lib/i18n';
import {
  buildProjectedFolders,
  PLANNED_FOLDER_PREFIX,
  type FlatFolderOption,
  type ScopeOption,
} from '@/lib/organizePlan';
import { runOrganizeStage1, runOrganizeStage2 } from '@/lib/organizeRunner';
import type { AiConfig } from '@/lib/types';

export type { EditableBookmarkRow, OrganizePhase, OrganizeSummaryCounts };

export function useUnifiedOrganize(params: {
  ai: AiConfig;
  rootId: string;
  scopes: ScopeOption[];
  flatFolders: FlatFolderOption[];
  auditFolders: AuditFolderSummary[];
  onBusyChange: (busy: boolean) => void;
  onApplied: (summary: string) => void;
}) {
  const { ai, rootId, scopes, flatFolders, auditFolders, onBusyChange, onApplied } = params;

  const defaultScopeId = useMemo(
    () => scopes.find((s) => s.id === '__all__')?.id || scopes[0]?.id || '__all__',
    [scopes],
  );

  const [scopeId, setScopeId] = useState(defaultScopeId);
  const [phase, setPhase] = useState<OrganizePhase>('idle');
  const [stageText, setStageText] = useState('');
  const [progress, setProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  const [errorMsg, setErrorMsg] = useState('');

  const [auditSummary, setAuditSummary] = useState('');
  const [contextHitCount, setContextHitCount] = useState(0);
  const [dupStates, setDupStates] = useState<DupGroupState[]>([]);
  const [emptyRows, setEmptyRows] = useState<SelectableAuditRow[]>([]);
  const [structureRows, setStructureRows] = useState<SelectableAuditRow[]>([]);
  const [bookmarkRows, setBookmarkRows] = useState<EditableBookmarkRow[]>([]);

  const abortRef = useRef<AbortController | null>(null);
  const dupDropIdsRef = useRef<Set<string>>(new Set());
  const folderOrderRef = useRef<string[]>([]);
  const contextsRef = useRef<BookmarkContextMap>({});
  const {
    hasPublicMeta,
    grantingPublicMeta,
    requestStartPermissions,
    setPublicMetaPermitted,
    grantPublicMetaNow,
  } = useOrganizePermissions();
  const aiReady = isAiReady(ai);

  useEffect(() => {
    if (!scopes.some((s) => s.id === scopeId)) setScopeId(defaultScopeId);
  }, [scopes, scopeId, defaultScopeId]);

  useEffect(() => () => {
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  useEffect(() => {
    onBusyChange(phase === 'running_stage1' || phase === 'running_stage2' || phase === 'applying');
  }, [phase, onBusyChange]);

  const activeScope = scopes.find((s) => s.id === scopeId) || scopes[0];

  const projectedFolders = useMemo(
    () => buildProjectedFolders(flatFolders, structureRows.filter((r) => r.selected), rootId),
    [flatFolders, structureRows, rootId],
  );

  const selectableFolders = useMemo(
    () => mergeSelectableFolders(projectedFolders, flatFolders),
    [projectedFolders, flatFolders],
  );

  const folderPathById = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of selectableFolders) map.set(f.id, f.pathLabel);
    return map;
  }, [selectableFolders]);

  const dupDeleteIdSet = useMemo(() => new Set(collectDupDeleteIds(dupStates)), [dupStates]);

  const activeBookmarkRows = useMemo(
    () => bookmarkRows.filter((r) => !dupDeleteIdSet.has(r.id)),
    [bookmarkRows, dupDeleteIdSet],
  );

  const titleRows = useMemo(
    () => activeBookmarkRows.filter((r) => r.titleChanged || r.draftTitle.trim() !== r.originalTitle),
    [activeBookmarkRows],
  );

  const moveRows = useMemo(
    () => activeBookmarkRows.filter((r) => r.folderChanged || r.draftFolderId !== r.originalFolderId),
    [activeBookmarkRows],
  );

  const counts = useMemo(
    () =>
      computeOrganizeCounts({
        dupStates,
        dupDeleteCount: dupDeleteIdSet.size,
        emptyRows,
        structureRows,
        titleRows,
        moveRows,
      }),
    [dupStates, dupDeleteIdSet, emptyRows, structureRows, titleRows, moveRows],
  );

  const runStage2 = async (confirmedStructure: SelectableAuditRow[], ac: AbortController) => {
    if (!activeScope) return;
    setPhase('running_stage2');
    setBookmarkRows([]);
    setProgress({ done: 0, total: Math.max(0, activeScope.items.length - dupDropIdsRef.current.size) });

    const targetFolders =
      confirmedStructure.length > 0
        ? buildProjectedFolders(flatFolders, confirmedStructure, rootId)
        : flatFolders;

    await runOrganizeStage2({
      ai,
      rootId,
      activeScope,
      dupDropIds: dupDropIdsRef.current,
      targetFolders,
      confirmedStructure,
      contexts: contextsRef.current,
      includeRename: true,
      includeCategory: true,
      signal: ac.signal,
      callbacks: {
        onStageText: setStageText,
        onProgress: (done, total) => setProgress({ done, total }),
        onRenameBatch: (batch) => {
          setBookmarkRows((prev) => [
            ...prev,
            ...batch.map((item) => ({
              ...item,
              titleSelected: item.titleChanged,
              folderSelected: false,
              draftTitle: item.suggestedTitle,
              draftFolderId: item.suggestedFolderId,
            })),
          ]);
        },
      },
    });
  };

  const resetReviewResults = () => {
    setAuditSummary('');
    setContextHitCount(0);
    setDupStates([]);
    setEmptyRows([]);
    setStructureRows([]);
    setBookmarkRows([]);
  };

  const handleStart = async () => {
    if (!activeScope) return;
    const permReq = requestStartPermissions(aiReady, activeScope.items);
    if (permReq.modelPermPromise) await permReq.modelPermPromise;

    abortRef.current?.abort();
    setErrorMsg('');
    resetReviewResults();
    setProgress({ done: 0, total: 0 });
    dupDropIdsRef.current = new Set();
    folderOrderRef.current = [];
    contextsRef.current = {};

    const ac = new AbortController();
    abortRef.current = ac;
    setPhase('running_stage1');

    try {
      let publicMetaPermitted = permReq.cachedPublicMeta;
      if (permReq.publicMetaPermPromise) {
        const metaRes = await permReq.publicMetaPermPromise;
        publicMetaPermitted = metaRes.granted;
        if (metaRes.error) setErrorMsg(metaRes.error);
      }
      setPublicMetaPermitted(publicMetaPermitted);

      const s1 = await runOrganizeStage1({
        ai,
        rootId,
        activeScope,
        auditFolders,
        runFolderAudit: true,
        publicMetaPermitted,
        signal: ac.signal,
        callbacks: {
          onStageText: setStageText,
          onError: setErrorMsg,
          onDuplicates: setDupStates,
          onEmptyFolders: (rows) => setEmptyRows(rows.map((r) => ({ ...r, selected: true }))),
          onStructureAudit: (summary, suggestions) => {
            setAuditSummary(summary);
            setStructureRows(suggestions.map((s) => ({ ...s, selected: false })));
          },
        },
      });
      dupDropIdsRef.current = s1.dupDropIds;
      folderOrderRef.current = s1.folderOrder;
      contextsRef.current = s1.contexts;
      setContextHitCount(countRichBookmarkContexts(s1.contexts));

      if (!s1.aiAvailable || s1.permissionDenied) {
        setPhase('review');
        return;
      }

      if (s1.structureSuggestions.length > 0) {
        setPhase('confirm_folders');
        return;
      }

      await runStage2([], ac);
      setPhase('review');
    } catch (err) {
      ac.abort();
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setErrorMsg(err instanceof Error ? err.message : t('organizeAnalysisFailed'));
      }
      setPhase('review');
    } finally {
      if (abortRef.current === ac) abortRef.current = null;
      setStageText('');
    }
  };

  const handleContinueFromFolders = async (keepOriginalFolders: boolean) => {
    if (!activeScope) return;
    abortRef.current?.abort();
    setErrorMsg('');

    const nextStructure = keepOriginalFolders
      ? structureRows.map((r) => ({ ...r, selected: false }))
      : structureRows;
    if (keepOriginalFolders) setStructureRows(nextStructure);

    const ac = new AbortController();
    abortRef.current = ac;
    try {
      await runStage2(
        nextStructure.filter((r) => r.selected),
        ac,
      );
      setPhase('review');
    } catch (err) {
      ac.abort();
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setErrorMsg(err instanceof Error ? err.message : t('organizeAnalysisFailed'));
      }
      setPhase('review');
    } finally {
      if (abortRef.current === ac) abortRef.current = null;
      setStageText('');
    }
  };

  const handleApply = async (allowOrderOnly = false) => {
    if (phase === 'applying') return;
    setPhase('applying');
    setErrorMsg('');

    try {
      if (counts.totalSelected === 0 && !allowOrderOnly) {
        setPhase('review');
        return;
      }

      const res = await applyUnifiedOrganizePlan({
        rootId,
        dupDeleteIds: collectDupDeleteIds(dupStates),
        auditSuggestions: [
          ...structureRows.filter((r) => r.selected),
          ...emptyRows.filter((r) => r.selected),
        ],
        renameChanges: buildBookmarkChangesToApply(activeBookmarkRows),
        applyOrdering: true,
        scopeFolderIds: collectScopeSubtreeIds(activeScope?.id, flatFolders),
        folderOrder: folderOrderRef.current,
        bookmarkMeta: buildBookmarkSortMetaMap(activeBookmarkRows),
      });

      setPhase('idle');
      resetReviewResults();
      onApplied(formatApplySummary(res));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('organizeApplyPartialFailed'));
      setPhase('review');
    }
  };

  const clearRemovedPlannedFolders = (uncheckedUids: Set<string>) => {
    if (uncheckedUids.size === 0) return;
    const removedIds = new Set([...uncheckedUids].map((uid) => `${PLANNED_FOLDER_PREFIX}${uid}`));
    setBookmarkRows((prev) => clearPlannedFolderRefs(prev, removedIds));
  };

  const handleToggleStructureRow = (uid: string, checked: boolean) => {
    if (!checked && structureRows.find((x) => x.uid === uid)?.type === 'create') {
      clearRemovedPlannedFolders(new Set([uid]));
    }
    setStructureRows((prev) => prev.map((x) => (x.uid === uid ? { ...x, selected: checked } : x)));
  };

  const handleToggleEmptyRow = (uid: string, checked: boolean) =>
    setEmptyRows((prev) => prev.map((x) => (x.uid === uid ? { ...x, selected: checked } : x)));
  const handleEditStructureName = (uid: string, nextName: string) =>
    setStructureRows((prev) => prev.map((x) => (x.uid === uid ? { ...x, newName: nextName } : x)));

  const handleToggleSectionAll = (section: 'dups' | 'empties' | 'titles' | 'structures' | 'moves') => {
    if (section === 'dups') {
      const next = !(counts.dupTotal > 0 && counts.dupSelected === counts.dupTotal);
      setDupStates((prev) => toggleAllDupStates(prev, next));
      return;
    }
    if (section === 'empties') {
      const next = !(counts.emptyTotal > 0 && counts.emptySelected === counts.emptyTotal);
      setEmptyRows((prev) => prev.map((r) => ({ ...r, selected: next })));
      return;
    }
    if (section === 'structures') {
      const next = !(counts.structureTotal > 0 && counts.structureSelected === counts.structureTotal);
      if (!next) {
        clearRemovedPlannedFolders(new Set(structureRows.filter((r) => r.type === 'create').map((r) => r.uid)));
      }
      setStructureRows((prev) => prev.map((r) => ({ ...r, selected: next })));
      return;
    }
    if (section === 'titles') {
      const next = !(counts.titleTotal > 0 && counts.titleSelected === counts.titleTotal);
      const ids = new Set(titleRows.map((r) => r.id));
      setBookmarkRows((prev) => prev.map((r) => (ids.has(r.id) ? { ...r, titleSelected: next } : r)));
      return;
    }
    const next = !(counts.moveTotal > 0 && counts.moveSelected === counts.moveTotal);
    const ids = new Set(moveRows.map((r) => r.id));
    setBookmarkRows((prev) => prev.map((r) => (ids.has(r.id) ? { ...r, folderSelected: next } : r)));
  };

  const handleSetDupKeep = (groupKey: string, nextKeepId: string) => {
    const target = dupStates.find((st) => st.group.key === groupKey);
    const nextEntry =
      target && target.keepId !== nextKeepId
        ? target.group.entries.find((e) => e.id === nextKeepId)
        : undefined;
    if (target && nextEntry) {
      setBookmarkRows((prev) =>
        transferDupKeepBookmarkRow({
          rows: prev,
          prevKeepId: target.keepId,
          nextEntry,
          folderPathById,
          rootId,
        }),
      );
    }
    setDupStates((prev) => switchDupGroupKeep(prev, groupKey, nextKeepId));
  };

  const handleGrantPublicMeta = async () => {
    setErrorMsg('');
    const res = await grantPublicMetaNow();
    if (!res.granted && res.error) setErrorMsg(res.error);
  };

  return {
    scopeId,
    setScopeId,
    phase,
    stageText,
    progress,
    errorMsg,
    aiReady,
    hasPublicMeta,
    grantingPublicMeta,
    contextHitCount,
    activeScope,
    auditSummary,
    dupStates,
    emptyRows,
    structureRows,
    titleRows,
    moveRows,
    selectableFolders,
    folderPathById,
    counts,
    handleStart,
    handleGrantPublicMeta,
    handleContinueFromFolders,
    handleApply,
    handleStop: () => abortRef.current?.abort(),
    handleBackToIdle: () => {
      setPhase('idle');
      setErrorMsg('');
    },
    handleToggleSectionAll,
    handleToggleStructureRow,
    handleEditStructureName,
    handleToggleEmptyRow,
    handlePatchBookmarkRow: (id: string, updater: (row: EditableBookmarkRow) => EditableBookmarkRow) =>
      setBookmarkRows((prev) => prev.map((x) => (x.id === id ? updater(x) : x))),
    handleSetDupKeep,
    handleToggleDupEntry: (groupKey: string, entryId: string, selected: boolean) =>
      setDupStates((prev) => toggleDupGroupEntry(prev, groupKey, entryId, selected)),
  };
}

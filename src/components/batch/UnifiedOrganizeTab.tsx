import { useMemo, useState, type ReactNode } from 'react';
import { CheckCircle2, ChevronDown, ChevronRight, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { OrganizeIdleView } from '@/components/batch/OrganizeIdleView';
import { OrganizeReviewHeader } from '@/components/batch/OrganizeReviewHeader';
import { OrganizeFolderList } from '@/components/batch/OrganizeFolderList';
import { OrganizeMoveList, OrganizeTitleList } from '@/components/batch/OrganizeBookmarkList';
import { OrganizeDupList } from '@/components/batch/OrganizeDupList';
import { buildFooterSummaryParts } from '@/components/batch/organizeStateHelpers';
import { useUnifiedOrganize } from '@/components/batch/useUnifiedOrganize';
import type { AuditFolderSummary } from '@/lib/ai';
import { cn } from '@/lib/cn';
import { t } from '@/lib/i18n';
import {
  indexBookmarksByFolder,
  type FlatFolderOption,
  type ScopeOption,
} from '@/lib/organizePlan';
import type { AiConfig, FolderNode } from '@/lib/types';

function ReviewSectionCard({
  id,
  title,
  badgeVariant,
  badgeText,
  allSelected,
  collapsed,
  disabled,
  onToggleCollapse,
  onToggleAll,
  children,
}: {
  id: string;
  title: string;
  badgeVariant: 'info' | 'warning' | 'danger' | 'success' | 'muted';
  badgeText: string;
  allSelected: boolean;
  collapsed: boolean;
  disabled: boolean;
  onToggleCollapse: () => void;
  onToggleAll: () => void;
  children: ReactNode;
}) {
  return (
    <div
      id={id}
      className="rounded-xl border border-line bg-surface shadow-[var(--shadow-card)] overflow-hidden scroll-mt-4"
    >
      <div
        className={cn(
          'flex items-center justify-between gap-2 px-4 py-3',
          !collapsed && 'border-b border-line',
        )}
      >
        <button
          type="button"
          onClick={onToggleCollapse}
          className="inline-flex items-center gap-2 border-0 bg-transparent p-0 text-ink cursor-pointer"
        >
          {collapsed ? (
            <ChevronRight className="w-4 h-4 text-ink3 shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-ink3 shrink-0" />
          )}
          <span className="text-[13px] font-semibold">{title}</span>
          <Badge variant={badgeVariant} className="tabular-nums">
            {badgeText}
          </Badge>
        </button>

        <button
          type="button"
          disabled={disabled}
          onClick={onToggleAll}
          className="px-2 py-1 rounded-sm border-0 bg-transparent text-xs text-ink2 hover:text-ink hover:bg-hover cursor-pointer transition-colors disabled:opacity-45"
        >
          {allSelected ? t('organizeUnselectAll') : t('organizeSelectGroupAll')}
        </button>
      </div>

      {!collapsed && children}
    </div>
  );
}

export function UnifiedOrganizeTab({
  ai,
  rootId,
  tops,
  looseCount,
  scopes,
  flatFolders,
  auditFolders,
  busy,
  fullPage = false,
  onBusyChange,
  onApplied,
  onOpenSettings,
}: {
  ai: AiConfig;
  rootId: string;
  tops: FolderNode[];
  looseCount: number;
  scopes: ScopeOption[];
  flatFolders: FlatFolderOption[];
  auditFolders: AuditFolderSummary[];
  busy: boolean;
  fullPage?: boolean;
  onBusyChange: (busy: boolean) => void;
  onApplied: (summary: string) => void;
  onOpenSettings?: () => void;
}) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const { byFolder: folderItemsMap, byId: bookmarkById } = useMemo(
    () => indexBookmarksByFolder(tops),
    [tops],
  );

  const state = useUnifiedOrganize({
    ai,
    rootId,
    scopes,
    flatFolders,
    auditFolders,
    onBusyChange,
    onApplied,
  });

  const allBookmarksCount = scopes.find((s) => s.id === '__all__')?.items.length ?? 0;

  if (state.phase === 'idle') {
    return (
      <OrganizeIdleView
        scopes={scopes}
        scopeId={state.scopeId}
        onScopeChange={state.setScopeId}
        aiReady={state.aiReady}
        hasPublicMeta={state.hasPublicMeta}
        grantingPublicMeta={state.grantingPublicMeta}
        fullPage={fullPage}
        totalBookmarks={allBookmarksCount}
        folderCount={flatFolders.length}
        rootShortcutCount={looseCount}
        onStart={() => void state.handleStart()}
        onGrantPublicMeta={() => void state.handleGrantPublicMeta()}
        onOpenSettings={onOpenSettings}
        errorMsg={state.errorMsg}
      />
    );
  }

  const toggleCollapse = (key: string) =>
    setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));

  const isRunning = state.phase === 'running_stage1' || state.phase === 'running_stage2';
  const applying = state.phase === 'applying';
  const { counts } = state;

  const hasSafeItems = counts.dupTotal > 0 || counts.emptyTotal > 0 || counts.titleTotal > 0;
  const hasOptionalItems = counts.structureTotal > 0 || counts.moveTotal > 0;
  const hasAnyItem = hasSafeItems || hasOptionalItems;

  const footerParts = buildFooterSummaryParts(counts);

  const applyBtnLabel =
    counts.totalSelected > 0
      ? t('organizeApplyBtn', counts.totalSelected)
      : t('organizeApplyOrderOnlyBtn');

  return (
    <>
      <OrganizeReviewHeader
        phase={state.phase}
        busy={busy}
        fullPage={fullPage}
        counts={counts}
        stageText={state.stageText}
        progress={state.progress}
        errorMsg={state.errorMsg}
        auditSummary={state.auditSummary}
        contextHitCount={state.contextHitCount}
        aiReady={state.aiReady}
        canRestart={Boolean(state.activeScope)}
        onBack={state.handleBackToIdle}
        onStop={state.handleStop}
        onRestart={() => void state.handleStart()}
      />

      <div
        className={cn(
          'flex-1 min-h-0 overflow-y-auto [scrollbar-width:thin] bg-background',
          fullPage ? 'px-6 py-5 sm:px-8' : 'p-4',
        )}
      >
        <div className={cn('space-y-6', fullPage && 'max-w-[980px] mx-auto w-full')}>
          {state.phase === 'confirm_folders' ? (
            <div className="space-y-4">
              <div className="px-4 py-3 rounded-xl border border-amber-line bg-amber-soft/55 text-xs text-ink2 leading-relaxed">
                {t('organizeConfirmFoldersHint', counts.structureTotal)}
              </div>

              <div className="rounded-xl border border-line bg-surface shadow-[var(--shadow-card)] overflow-hidden">
                <OrganizeFolderList
                  rows={state.structureRows}
                  applying={false}
                  folderItemsMap={folderItemsMap}
                  bookmarkById={bookmarkById}
                  onToggleRow={state.handleToggleStructureRow}
                  onEditName={state.handleEditStructureName}
                />
              </div>

              <p className="m-0 text-xs text-ink3">{t('organizeConfirmFoldersNote')}</p>
            </div>
          ) : (
            <>
              {!isRunning && !hasAnyItem && (
                <div className="py-16 flex flex-col items-center justify-center text-center gap-2">
                  <CheckCircle2 className="w-7 h-7 text-emerald" />
                  <p className="m-0 text-sm font-medium text-ink">{t('organizeAllCleanTitle')}</p>
                  <p className="m-0 text-xs text-ink3">{t('organizeAllCleanHint')}</p>
                </div>
              )}

              {hasSafeItems && (
                <section className="space-y-3">
                  <div className="flex flex-wrap items-baseline gap-2 px-0.5">
                    <h3 className="m-0 text-[12.5px] font-semibold text-ink">
                      {t('organizeGroupSafeTitle')}
                    </h3>
                    <span className="text-xs text-ink3">{t('organizeGroupSafeDesc')}</span>
                  </div>

                  {counts.dupTotal > 0 && (
                    <ReviewSectionCard
                      id="sec-dups"
                      title={t('organizeAnchorDups')}
                      badgeVariant="danger"
                      badgeText={`${counts.dupSelected}/${counts.dupTotal}`}
                      allSelected={counts.dupSelected === counts.dupTotal}
                      collapsed={Boolean(collapsed.dups)}
                      disabled={applying}
                      onToggleCollapse={() => toggleCollapse('dups')}
                      onToggleAll={() => state.handleToggleSectionAll('dups')}
                    >
                      <OrganizeDupList
                        dupStates={state.dupStates}
                        applying={applying}
                        onSetKeep={state.handleSetDupKeep}
                        onToggleEntry={state.handleToggleDupEntry}
                      />
                    </ReviewSectionCard>
                  )}

                  {counts.emptyTotal > 0 && (
                    <ReviewSectionCard
                      id="sec-empties"
                      title={t('organizeAnchorEmpties')}
                      badgeVariant="danger"
                      badgeText={`${counts.emptySelected}/${counts.emptyTotal}`}
                      allSelected={counts.emptySelected === counts.emptyTotal}
                      collapsed={Boolean(collapsed.empties)}
                      disabled={applying}
                      onToggleCollapse={() => toggleCollapse('empties')}
                      onToggleAll={() => state.handleToggleSectionAll('empties')}
                    >
                      <OrganizeFolderList
                        rows={state.emptyRows}
                        applying={applying}
                        folderItemsMap={folderItemsMap}
                        bookmarkById={bookmarkById}
                        onToggleRow={state.handleToggleEmptyRow}
                      />
                    </ReviewSectionCard>
                  )}

                  {counts.titleTotal > 0 && (
                    <ReviewSectionCard
                      id="sec-titles"
                      title={t('organizeAnchorTitles')}
                      badgeVariant="info"
                      badgeText={`${counts.titleSelected}/${counts.titleTotal}`}
                      allSelected={counts.titleSelected === counts.titleTotal}
                      collapsed={Boolean(collapsed.titles)}
                      disabled={applying}
                      onToggleCollapse={() => toggleCollapse('titles')}
                      onToggleAll={() => state.handleToggleSectionAll('titles')}
                    >
                      <OrganizeTitleList
                        rows={state.titleRows}
                        applying={applying}
                        onPatchRow={state.handlePatchBookmarkRow}
                      />
                    </ReviewSectionCard>
                  )}
                </section>
              )}

              {hasOptionalItems && (
                <section className="space-y-3">
                  <div className="flex flex-wrap items-baseline gap-2 px-0.5">
                    <h3 className="m-0 text-[12.5px] font-semibold text-ink">
                      {t('organizeGroupOptionalTitle')}
                    </h3>
                    <span className="text-xs text-ink3">{t('organizeGroupOptionalDesc')}</span>
                  </div>

                  {counts.structureTotal > 0 && (
                    <ReviewSectionCard
                      id="sec-structures"
                      title={t('organizeAnchorStructures')}
                      badgeVariant="warning"
                      badgeText={`${counts.structureSelected}/${counts.structureTotal}`}
                      allSelected={counts.structureSelected === counts.structureTotal}
                      collapsed={Boolean(collapsed.structures)}
                      disabled={applying}
                      onToggleCollapse={() => toggleCollapse('structures')}
                      onToggleAll={() => state.handleToggleSectionAll('structures')}
                    >
                      <OrganizeFolderList
                        rows={state.structureRows}
                        applying={applying}
                        folderItemsMap={folderItemsMap}
                        bookmarkById={bookmarkById}
                        onToggleRow={state.handleToggleStructureRow}
                        onEditName={state.handleEditStructureName}
                      />
                    </ReviewSectionCard>
                  )}

                  {counts.moveTotal > 0 && (
                    <ReviewSectionCard
                      id="sec-moves"
                      title={t('organizeAnchorMoves')}
                      badgeVariant="warning"
                      badgeText={`${counts.moveSelected}/${counts.moveTotal}`}
                      allSelected={counts.moveSelected === counts.moveTotal}
                      collapsed={Boolean(collapsed.moves)}
                      disabled={applying}
                      onToggleCollapse={() => toggleCollapse('moves')}
                      onToggleAll={() => state.handleToggleSectionAll('moves')}
                    >
                      <OrganizeMoveList
                        rows={state.moveRows}
                        applying={applying}
                        rootId={rootId}
                        selectableFolders={state.selectableFolders}
                        folderPathById={state.folderPathById}
                        onPatchRow={state.handlePatchBookmarkRow}
                      />
                    </ReviewSectionCard>
                  )}
                </section>
              )}
            </>
          )}
        </div>
      </div>

      {state.phase === 'confirm_folders' ? (
        <div className="flex-none border-t border-line bg-surface px-5 py-3">
          <div
            className={cn(
              'flex flex-wrap items-center justify-between gap-3',
              fullPage && 'max-w-[980px] mx-auto w-full',
            )}
          >
            <Button
              variant="outline"
              onClick={() => void state.handleContinueFromFolders(true)}
            >
              {t('organizeKeepFoldersContinue')}
            </Button>

            <Button onClick={() => void state.handleContinueFromFolders(false)}>
              {t('organizeConfirmFoldersContinue')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex-none border-t border-line bg-surface px-5 py-3">
          <div
            className={cn(
              'flex flex-wrap items-center justify-between gap-3',
              fullPage && 'max-w-[980px] mx-auto w-full',
            )}
          >
            <div className="text-xs text-ink2">
              {counts.totalSelected > 0 ? (
                <>
                  <span>{t('organizeFooterPrefix')}</span>
                  <span className="font-medium text-ink">
                    {footerParts.join(t('organizeFooterSep'))}
                  </span>
                  <span className="text-ink3 ml-1.5">{t('organizeFooterOrderAndSnapshotNote')}</span>
                </>
              ) : (
                <span className="text-ink3">{t('organizeFooterOrderOnlyNote')}</span>
              )}
            </div>

            <Button
              disabled={busy}
              onClick={() => void state.handleApply(counts.totalSelected === 0)}
            >
              {applying ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  {t('organizeApplying')}
                </>
              ) : (
                applyBtnLabel
              )}
            </Button>
          </div>
        </div>
      )}
    </>
  );
}

import { ArrowLeft, Check, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import type { OrganizePhase, OrganizeSummaryCounts } from '@/components/batch/useUnifiedOrganize';
import { cn } from '@/lib/cn';
import { t } from '@/lib/i18n';

export function OrganizeReviewHeader({
  phase,
  busy,
  fullPage = false,
  counts,
  stageText,
  progress,
  errorMsg,
  auditSummary,
  contextHitCount = 0,
  aiReady,
  canRestart,
  onBack,
  onStop,
  onRestart,
}: {
  phase: Exclude<OrganizePhase, 'idle'>;
  busy: boolean;
  fullPage?: boolean;
  counts: OrganizeSummaryCounts;
  stageText: string;
  progress: { done: number; total: number };
  errorMsg: string;
  auditSummary: string;
  contextHitCount?: number;
  aiReady: boolean;
  canRestart: boolean;
  onBack: () => void;
  onStop: () => void;
  onRestart: () => void;
}) {
  const isRunning = phase === 'running_stage1' || phase === 'running_stage2';
  const stage1Done = phase === 'running_stage2' || phase === 'review' || phase === 'applying';
  let progressPct = 18;
  if (phase === 'running_stage2') {
    progressPct =
      progress.total > 0
        ? Math.min(96, Math.max(28, Math.round(28 + (progress.done / progress.total) * 68)))
        : 50;
  }

  const anchors: Array<{ id: string; label: string; sel: number; total: number }> = [];
  if (counts.dupTotal > 0) {
    anchors.push({
      id: 'sec-dups',
      label: t('organizeAnchorDups'),
      sel: counts.dupSelected,
      total: counts.dupTotal,
    });
  }
  if (counts.emptyTotal > 0) {
    anchors.push({
      id: 'sec-empties',
      label: t('organizeAnchorEmpties'),
      sel: counts.emptySelected,
      total: counts.emptyTotal,
    });
  }
  if (counts.titleTotal > 0) {
    anchors.push({
      id: 'sec-titles',
      label: t('organizeAnchorTitles'),
      sel: counts.titleSelected,
      total: counts.titleTotal,
    });
  }
  if (counts.structureTotal > 0) {
    anchors.push({
      id: 'sec-structures',
      label: t('organizeAnchorStructures'),
      sel: counts.structureSelected,
      total: counts.structureTotal,
    });
  }
  if (counts.moveTotal > 0) {
    anchors.push({
      id: 'sec-moves',
      label: t('organizeAnchorMoves'),
      sel: counts.moveSelected,
      total: counts.moveTotal,
    });
  }

  const jumpTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <>
      <div className="flex-none border-b border-line bg-surface px-5 py-2.5 text-xs">
        <div
          className={cn(
            'flex flex-wrap items-center justify-between gap-2.5',
            fullPage && 'max-w-[980px] mx-auto w-full',
          )}
        >
          {isRunning ? (
            <>
              <div className="flex flex-wrap items-center gap-3 min-w-0">
                <span
                  className={cn(
                    'inline-flex items-center gap-1.5 font-medium',
                    stage1Done ? 'text-emerald' : 'text-ink',
                  )}
                >
                  {stage1Done ? (
                    <Check className="w-3.5 h-3.5 stroke-[2.4]" />
                  ) : (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" />
                  )}
                  <span>
                    {phase === 'running_stage1' && stageText
                      ? stageText
                      : t('organizeStepLocalAndFolders')}
                  </span>
                </span>
                {aiReady && (
                  <>
                    <span className="text-ink3" aria-hidden="true">
                      →
                    </span>
                    <span
                      className={cn(
                        'inline-flex items-center gap-1.5',
                        phase === 'running_stage2' ? 'text-ink font-medium' : 'text-ink3',
                      )}
                    >
                      {phase === 'running_stage2' && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" />
                      )}
                      <span>
                        {phase === 'running_stage2' && stageText
                          ? stageText
                          : t('organizeStepBookmarks')}
                      </span>
                    </span>
                  </>
                )}
              </div>

              <Button variant="danger-outline" size="sm" onClick={onStop}>
                {t('organizeStopBtn')}
              </Button>
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <Button variant="outline" size="sm" disabled={busy} onClick={onBack}>
                  <ArrowLeft className="w-3.5 h-3.5" />
                  {t('back')}
                </Button>

                {phase === 'confirm_folders' && (
                  <span className="text-[12.5px] font-medium text-ink">
                    {t('organizeConfirmFoldersTitle')}
                  </span>
                )}

                {phase !== 'confirm_folders' && anchors.length > 0 && (
                  <>
                    <span className="w-px h-3.5 bg-line2" aria-hidden="true" />
                    <div className="flex flex-wrap items-center gap-1.5">
                      {anchors.map((a) => (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() => jumpTo(a.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-subtle text-ink2 hover:bg-hover hover:text-ink cursor-pointer transition-colors"
                        >
                          <span>{a.label}</span>
                          <span className="font-mono tabular-nums font-medium text-ink">
                            {a.sel}/{a.total}
                          </span>
                        </button>
                      ))}
                    </div>
                  </>
                )}

                {errorMsg && <Badge variant="danger">{errorMsg}</Badge>}
              </div>

              {phase !== 'confirm_folders' && (
                <Button variant="outline" size="sm" disabled={!canRestart || busy} onClick={onRestart}>
                  {t('organizeRestartBtn')}
                </Button>
              )}
            </>
          )}
        </div>

        {isRunning && (
          <div
            className={cn(
              'mt-2.5 h-1 rounded-full bg-subtle overflow-hidden',
              fullPage && 'max-w-[980px] mx-auto w-full',
            )}
          >
            <div
              className="h-full rounded-full bg-accent transition-[width] duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        )}
      </div>

      {(auditSummary || contextHitCount > 0) && phase !== 'running_stage1' && (
        <div className="flex-none border-b border-line bg-surface px-5 py-2 text-xs text-ink2 leading-relaxed">
          <div
            className={cn(
              'flex flex-wrap items-center justify-between gap-2',
              fullPage && 'max-w-[980px] mx-auto w-full',
            )}
          >
            <div className="min-w-0">
              {auditSummary && (
                <>
                  <span className="text-ink3 mr-1.5">{t('organizeAuditSummaryLabel')}</span>
                  <span>{auditSummary}</span>
                </>
              )}
            </div>
            {contextHitCount > 0 && (
              <span className="text-[11.5px] text-ink3 shrink-0 tabular-nums">
                {t('organizeContextUsedNote', contextHitCount)}
              </span>
            )}
          </div>
        </div>
      )}
    </>
  );
}

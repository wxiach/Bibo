import { Check, Loader2, Settings, Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { AppSelect } from '@/components/ui/select';
import { cn } from '@/lib/cn';
import { t } from '@/lib/i18n';
import type { FlatFolder } from '@/lib/types';

export interface NoticeState {
  title: string;
  subtitle: string;
  actions?: Array<{ label: string; outline?: boolean; onClick: () => void }>;
}

export function PopupTopBar({
  host = '',
  hostTitle = '',
  isSaved = false,
  onOpenSettings,
}: {
  host?: string;
  hostTitle?: string;
  isSaved?: boolean;
  onOpenSettings: () => void;
}) {
  return (
    <header className="flex items-center justify-between gap-2 px-4 h-[44px] border-b border-line bg-background/85">
      <div className="flex items-center gap-1.5 min-w-0 flex-1">
        <img
          src="./icons/32.png"
          alt="Bibo"
          className="w-[18px] h-[18px] rounded-[5px] shrink-0 select-none"
        />
        <span className="font-mono text-[13.5px] font-semibold tracking-[-0.02em] text-ink shrink-0">
          Bibo
        </span>
        {host && (
          <>
            <span className="text-ink3 text-xs shrink-0 select-none" aria-hidden="true">
              ·
            </span>
            <span
              className="font-mono text-xs text-ink3 truncate min-w-0"
              title={hostTitle || host}
            >
              {host}
            </span>
          </>
        )}
      </div>

      <div className="inline-flex items-center gap-1.5 shrink-0">
        {isSaved && (
          <Badge variant="success">
            <Check className="w-3 h-3 stroke-[2.4]" />
            {t('popupSavedBadge')}
          </Badge>
        )}
        <button
          type="button"
          title={t('popupOpenSettings')}
          aria-label={t('popupOpenSettings')}
          onClick={onOpenSettings}
          className="inline-flex items-center justify-center w-7 h-7 -mr-1 rounded-md text-ink2 hover:text-ink hover:bg-hover cursor-pointer transition-colors"
        >
          <Settings className="w-[15px] h-[15px]" />
        </button>
      </div>
    </header>
  );
}

export function PopupNoticeView({ notice }: { notice: NoticeState }) {
  return (
    <div className="px-5 py-8 text-center">
      <p className="m-0 mb-1.5 text-sm font-semibold text-ink">{notice.title}</p>
      {notice.subtitle && <p className="m-0 text-[13px] leading-relaxed text-ink2">{notice.subtitle}</p>}
      {notice.actions && notice.actions.length > 0 && (
        <div className="mt-4 flex justify-center gap-2">
          {notice.actions.map((a) => (
            <Button key={a.label} variant={a.outline ? 'outline' : 'default'} onClick={a.onClick} className="text-[13px]">
              {a.label}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

export function TitleStatusBar({
  aiReady,
  aiStatus,
  aiError,
  hasExisting,
  showTitleToggle,
  isUsingAiTitle,
  isUsingRawTitle,
  onUseAiTitle,
  onUseRawTitle,
  onTriggerOptimize,
  onOpenSettings,
}: {
  aiReady: boolean;
  aiStatus: 'idle' | 'loading' | 'done' | 'error';
  aiError: string;
  hasExisting: boolean;
  showTitleToggle: boolean;
  isUsingAiTitle: boolean;
  isUsingRawTitle: boolean;
  onUseAiTitle: () => void;
  onUseRawTitle: () => void;
  onTriggerOptimize: () => void;
  onOpenSettings: () => void;
}) {
  if (!aiReady) {
    return (
      <button
        type="button"
        onClick={onOpenSettings}
        className="inline-flex items-center gap-1 py-0.5 border-0 bg-transparent text-[11.5px] text-ink3 hover:text-accent cursor-pointer transition-colors"
      >
        <Sparkles className="w-3 h-3" />
        <span>{t('popupConfigureAi')}</span>
      </button>
    );
  }
  if (aiStatus === 'loading') {
    return (
      <span className="inline-flex items-center gap-1 text-[11.5px] text-ink2">
        <Loader2 className="w-3 h-3 animate-spin text-accent" />
        {t('popupAiLoading')}
      </span>
    );
  }
  if (showTitleToggle) {
    return (
      <div
        role="group"
        aria-label={t('popupAiSwitchLabel')}
        className="inline-flex items-center gap-1.5 text-[11.5px] leading-none"
      >
        <button
          type="button"
          onClick={onUseAiTitle}
          className={cn(
            'inline-flex items-center gap-1 py-0.5 border-0 bg-transparent cursor-pointer transition-colors',
            isUsingAiTitle ? 'text-ink font-medium' : 'text-ink3 hover:text-ink',
          )}
        >
          <Sparkles className={cn('w-3 h-3 shrink-0', isUsingAiTitle ? 'text-accent' : 'text-ink3')} />
          <span>{t('popupAiRecommended')}</span>
        </button>
        <span className="text-line3 select-none" aria-hidden="true">
          /
        </span>
        <button
          type="button"
          onClick={onUseRawTitle}
          className={cn(
            'inline-flex items-center py-0.5 border-0 bg-transparent cursor-pointer transition-colors',
            isUsingRawTitle ? 'text-ink font-medium' : 'text-ink3 hover:text-ink',
          )}
        >
          {t('popupAiOriginal')}
        </button>
      </div>
    );
  }
  if (aiStatus === 'done') {
    return (
      <span className="inline-flex items-center gap-1 text-[11.5px] text-ink3">
        <Sparkles className="w-3 h-3 text-accent" />
        {t('popupAiDone')}
      </span>
    );
  }
  if (aiStatus === 'error') {
    return (
      <span className="inline-flex items-center gap-1.5 text-[11.5px] text-ink3">
        <span title={aiError}>{t('popupAiUnavailable')}</span>
        <button
          type="button"
          onClick={onTriggerOptimize}
          className="p-0 border-0 bg-transparent text-accent hover:underline cursor-pointer"
        >
          {t('retry')}
        </button>
      </span>
    );
  }
  if (hasExisting) {
    return (
      <button
        type="button"
        onClick={onTriggerOptimize}
        className="inline-flex items-center gap-1 py-0.5 border-0 bg-transparent text-[11.5px] text-ink3 hover:text-ink cursor-pointer transition-colors"
      >
        <Sparkles className="w-3 h-3 text-accent" />
        <span>{t('popupAiOptimize')}</span>
      </button>
    );
  }
  return null;
}

export function FolderCandidateChips({
  candidates,
  allFolders,
  selectedFolder,
  onSelectFolder,
}: {
  candidates: FlatFolder[];
  allFolders: FlatFolder[];
  selectedFolder: string;
  onSelectFolder: (id: string) => void;
}) {
  const showMorePicker = allFolders.length > candidates.length;
  const moreSpansFullRow = showMorePicker && candidates.length % 2 === 0;
  const folderOptions = allFolders.map((f) => ({ value: f.id, label: f.pathLabel }));

  return (
    <div className="grid grid-cols-2 gap-2">
      {candidates.map((f, idx) => {
        const active = f.id === selectedFolder;
        const singleSpanFull = !showMorePicker && candidates.length % 2 === 1 && idx === candidates.length - 1;
        return (
          <button
            key={f.id}
            type="button"
            aria-pressed={active}
            title={f.pathLabel}
            onClick={() => onSelectFolder(f.id)}
            className={cn(
              'min-w-0 w-full inline-flex items-center justify-center gap-1.5 h-[34px] px-2.5 rounded-md border text-[12.5px] tracking-[-0.01em] leading-none cursor-pointer transition-[background-color,border-color,color,transform] duration-120 active:scale-[0.98]',
              singleSpanFull && 'col-span-2',
              active
                ? 'border-accent-line bg-accent-soft text-accent font-medium'
                : 'border-line2 bg-surface text-ink shadow-[var(--shadow-xs)] hover:bg-hover hover:border-line3',
            )}
          >
            {active && <Check className="w-3.5 h-3.5 shrink-0 stroke-[2.2]" />}
            <span className="truncate">{f.pathLabel}</span>
          </button>
        );
      })}

      {showMorePicker && (
        <div className={cn('min-w-0 w-full', moreSpansFullRow && 'col-span-2')}>
          <AppSelect
            value={selectedFolder}
            onValueChange={onSelectFolder}
            options={folderOptions}
            ariaLabel={t('popupSelectOtherFolder')}
            triggerLabel={t('popupMoreFolders')}
            showFolderIcon
            align="end"
            side="top"
            triggerClassName="h-[34px] px-2.5 justify-center gap-1 border-dashed bg-subtle/65 text-[12.5px] text-ink2 shadow-none hover:bg-subtle hover:text-ink"
            popupClassName="w-[224px]"
          />
        </div>
      )}
    </div>
  );
}

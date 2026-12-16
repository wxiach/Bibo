import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Favicon } from '@/components/Favicon';
import { FolderCandidateChips, TitleStatusBar } from '@/components/popup/PopupParts';
import { t } from '@/lib/i18n';
import type { FlatFolder, UrlInfo } from '@/lib/types';

export function PopupBookmarkForm({
  tabUrl,
  tabFavIconUrl,
  urlInfo,
  hasExisting,
  title,
  rawTitle,
  aiSuggestedTitle,
  aiReady,
  aiStatus,
  aiError,
  folders,
  displayCandidates,
  selectedFolder,
  trimHashLabel,
  cleanHashChecked,
  saving,
  onTitleChange,
  onUseAiTitle,
  onUseRawTitle,
  onTriggerOptimize,
  onOpenSettings,
  onSelectFolder,
  onCleanHashChange,
  onRemove,
  onCancel,
  onSave,
}: {
  tabUrl: string;
  tabFavIconUrl?: string;
  urlInfo: UrlInfo | null;
  hasExisting: boolean;
  title: string;
  rawTitle: string;
  aiSuggestedTitle: string;
  aiReady: boolean;
  aiStatus: 'idle' | 'loading' | 'done' | 'error';
  aiError: string;
  folders: FlatFolder[];
  displayCandidates: FlatFolder[];
  selectedFolder: string;
  trimHashLabel: string;
  cleanHashChecked: boolean;
  saving: boolean;
  onTitleChange: (val: string) => void;
  onUseAiTitle: () => void;
  onUseRawTitle: () => void;
  onTriggerOptimize: () => void;
  onOpenSettings: () => void;
  onSelectFolder: (id: string) => void;
  onCleanHashChange: (checked: boolean) => void;
  onRemove: () => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  const showTitleToggle = Boolean(rawTitle && aiSuggestedTitle && rawTitle !== aiSuggestedTitle);

  return (
    <>
      <div className="px-4 py-3.5 border-b border-line bg-surface flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2 min-h-[18px]">
          <label htmlFor="title-input" className="text-xs font-medium text-ink2 select-none">
            {t('popupBookmarkNameLabel')}
          </label>
          <div className="inline-flex items-center shrink-0">
            <TitleStatusBar
              aiReady={aiReady}
              aiStatus={aiStatus}
              aiError={aiError}
              hasExisting={hasExisting}
              showTitleToggle={showTitleToggle}
              isUsingAiTitle={title.trim() === aiSuggestedTitle}
              isUsingRawTitle={title.trim() === rawTitle}
              onUseAiTitle={onUseAiTitle}
              onUseRawTitle={onUseRawTitle}
              onTriggerOptimize={onTriggerOptimize}
              onOpenSettings={onOpenSettings}
            />
          </div>
        </div>

        <div className="flex items-center gap-2.5 h-[36px] px-2.5 rounded-md border border-line2 bg-surface shadow-[var(--shadow-xs)] transition-[border-color,box-shadow] duration-120 hover:border-line3 focus-within:border-accent focus-within:shadow-[0_0_0_3px_var(--accent-soft)]">
          <Favicon
            url={tabUrl}
            iconUrl={
              tabFavIconUrl && /^https?:\/\//i.test(tabFavIconUrl) ? tabFavIconUrl : undefined
            }
            fallbackText={urlInfo?.host || '?'}
            className="w-[18px] h-[18px] text-[10px] shrink-0"
          />
          <input
            id="title-input"
            aria-label={t('popupBookmarkNameLabel')}
            value={title}
            onChange={(e) => onTitleChange(e.target.value)}
            placeholder={t('popupBookmarkNamePlaceholder')}
            autoComplete="off"
            spellCheck={false}
            className="min-w-0 flex-1 h-full border-0 bg-transparent p-0 text-[13px] font-medium tracking-[-0.01em] text-ink font-sans placeholder:text-ink3 focus:outline-none"
          />
        </div>
      </div>

      <div className="px-4 py-3.5 bg-surface flex flex-col gap-2">
        <span className="text-xs font-medium text-ink2 select-none">
          {t('popupFolderSectionLabel')}
        </span>

        <FolderCandidateChips
          candidates={displayCandidates}
          allFolders={folders}
          selectedFolder={selectedFolder}
          onSelectFolder={onSelectFolder}
        />

        {trimHashLabel && (
          <label className="inline-flex items-center gap-2 pt-0.5 text-xs text-ink2 cursor-pointer select-none">
            <Checkbox checked={cleanHashChecked} onCheckedChange={onCleanHashChange} />
            <span>{trimHashLabel}</span>
          </label>
        )}
      </div>

      <div className="px-4 py-3 border-t border-line bg-background/85 flex items-center justify-between gap-2">
        {hasExisting ? (
          <Button
            variant="danger-ghost"
            className="px-2.5 -ml-2"
            disabled={saving}
            onClick={onRemove}
          >
            {t('popupRemoveButton')}
          </Button>
        ) : (
          <span />
        )}
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={onCancel}>
            {t('cancel')}
          </Button>
          <Button disabled={saving} onClick={onSave}>
            {hasExisting ? t('popupUpdateButton') : t('popupSaveButton')}
          </Button>
        </div>
      </div>
    </>
  );
}

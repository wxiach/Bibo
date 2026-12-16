import { ArrowRight, RotateCcw } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { AppSelect } from '@/components/ui/select';
import { Favicon } from '@/components/Favicon';
import type { EditableBookmarkRow } from '@/components/batch/useUnifiedOrganize';
import { cn } from '@/lib/cn';
import { t } from '@/lib/i18n';
import type { FlatFolderOption } from '@/lib/organizePlan';

type PatchBookmarkFn = (
  id: string,
  updater: (row: EditableBookmarkRow) => EditableBookmarkRow,
) => void;

export function OrganizeTitleList({
  rows,
  applying,
  onPatchRow,
}: {
  rows: EditableBookmarkRow[];
  applying: boolean;
  onPatchRow: PatchBookmarkFn;
}) {
  if (rows.length === 0) return null;

  return (
    <div className="divide-y divide-line">
      {rows.map((row) => {
        const modified = row.draftTitle.trim() !== row.originalTitle;
        return (
          <div
            key={row.id}
            className={cn(
              'grid grid-cols-[20px_minmax(0,1fr)_16px_minmax(0,1.05fr)_28px] max-md:grid-cols-[20px_minmax(0,1fr)] items-center gap-3 px-4 py-3 bg-surface transition-opacity',
              !row.titleSelected && 'opacity-55',
            )}
          >
            <Checkbox
              checked={row.titleSelected}
              disabled={applying}
              onCheckedChange={(checked) =>
                onPatchRow(row.id, (x) => ({ ...x, titleSelected: checked }))
              }
              aria-label={t('bookmarkSelectAria', row.originalTitle)}
            />

            <div className="flex items-center gap-2.5 min-w-0">
              <Favicon
                url={row.url}
                fallbackText={row.originalTitle}
                className="w-5 h-5 p-0.5 text-[10px] shrink-0"
              />
              <div className="min-w-0">
                <div
                  className="text-[12.5px] text-ink3 line-through truncate"
                  title={row.originalTitle}
                >
                  {row.originalTitle}
                </div>
                <div className="text-[11.5px] text-ink3 truncate" title={row.reason}>
                  {row.originalFolderPath}
                  {row.reason ? ` · ${row.reason}` : ''}
                </div>
              </div>
            </div>

            <ArrowRight className="w-3.5 h-3.5 text-ink3 shrink-0 max-md:hidden" />

            <Input
              aria-label={t('popupBookmarkNameLabel')}
              value={row.draftTitle}
              disabled={applying}
              onChange={(e) => {
                const val = e.target.value;
                onPatchRow(row.id, (x) => ({
                  ...x,
                  draftTitle: val,
                  titleSelected: val.trim() !== x.originalTitle,
                }));
              }}
              className="h-8 px-2.5 text-[12.5px] font-medium"
            />

            <div className="flex items-center justify-end max-md:hidden">
              {modified && (
                <button
                  type="button"
                  title={t('bookmarkRevertTitle')}
                  disabled={applying}
                  onClick={() =>
                    onPatchRow(row.id, (x) => ({
                      ...x,
                      draftTitle: x.originalTitle,
                      titleSelected: false,
                    }))
                  }
                  className="inline-flex items-center justify-center w-6 h-6 rounded-sm text-ink3 hover:text-ink hover:bg-hover cursor-pointer transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function OrganizeMoveList({
  rows,
  applying,
  rootId,
  selectableFolders,
  folderPathById,
  onPatchRow,
}: {
  rows: EditableBookmarkRow[];
  applying: boolean;
  rootId: string;
  selectableFolders: FlatFolderOption[];
  folderPathById: Map<string, string>;
  onPatchRow: PatchBookmarkFn;
}) {
  if (rows.length === 0) return null;

  const folderOptions = [
    { value: rootId, label: t('rootFolderLabel') },
    ...selectableFolders.map((f) => ({ value: f.id, label: f.pathLabel })),
  ];

  return (
    <div className="divide-y divide-line">
      {rows.map((row) => {
        const displayTitle =
          row.titleSelected && row.draftTitle.trim() ? row.draftTitle.trim() : row.originalTitle;
        const nextFolderLabel =
          row.draftFolderId === rootId
            ? t('rootFolderLabel')
            : folderPathById.get(row.draftFolderId) || row.suggestedFolderPath;

        return (
          <div
            key={row.id}
            className={cn(
              'grid grid-cols-[20px_minmax(0,1fr)_auto] max-md:grid-cols-[20px_minmax(0,1fr)] items-center gap-3 px-4 py-3 bg-surface transition-opacity',
              !row.folderSelected && 'opacity-75',
            )}
          >
            <Checkbox
              checked={row.folderSelected}
              disabled={applying}
              onCheckedChange={(checked) =>
                onPatchRow(row.id, (x) => ({ ...x, folderSelected: checked }))
              }
              aria-label={t('bookmarkSelectAria', displayTitle)}
            />

            <div className="flex items-center gap-2.5 min-w-0">
              <Favicon
                url={row.url}
                fallbackText={displayTitle}
                className="w-5 h-5 p-0.5 text-[10px] shrink-0"
              />
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-ink truncate" title={displayTitle}>
                  {displayTitle}
                </div>
                {row.reason && (
                  <div className="text-[11.5px] text-ink3 truncate" title={row.reason}>
                    {row.reason}
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0 max-md:col-start-2 max-md:flex-wrap">
              <span
                className="text-xs text-ink3 line-through truncate max-w-[140px]"
                title={row.originalFolderPath}
              >
                {row.originalFolderPath}
              </span>
              <ArrowRight className="w-3.5 h-3.5 text-ink3 shrink-0" />
              {selectableFolders.length > 0 ? (
                <div className="w-[188px]">
                  <AppSelect
                    ariaLabel={t('bookmarkTargetFolderAria')}
                    value={row.draftFolderId}
                    disabled={applying}
                    showFolderIcon
                    align="end"
                    options={folderOptions}
                    onValueChange={(fid) =>
                      onPatchRow(row.id, (x) => ({
                        ...x,
                        draftFolderId: fid,
                        folderSelected: fid !== x.originalFolderId,
                      }))
                    }
                    triggerClassName="h-8 px-2.5 text-xs"
                  />
                </div>
              ) : (
                <span className="text-xs font-medium text-ink">{nextFolderLabel}</span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

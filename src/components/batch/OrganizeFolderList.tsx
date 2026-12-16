import { ArrowRight, Folder, FolderPlus } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Favicon } from '@/components/Favicon';
import type { FolderAuditSuggestion } from '@/lib/ai';
import { cn } from '@/lib/cn';
import { t, type MessageKey } from '@/lib/i18n';
import type { BookmarkItem } from '@/lib/types';

export interface SelectableAuditRow extends FolderAuditSuggestion {
  selected: boolean;
}

const AUDIT_BADGE: Record<
  FolderAuditSuggestion['type'],
  { labelKey: MessageKey; variant: 'warning' | 'danger' | 'info' | 'success' }
> = {
  move_folder: { labelKey: 'folderBadgeMove', variant: 'info' },
  merge: { labelKey: 'folderBadgeMerge', variant: 'warning' },
  delete_empty: { labelKey: 'folderBadgeDeleteEmpty', variant: 'danger' },
  rename: { labelKey: 'folderBadgeRename', variant: 'info' },
  create: { labelKey: 'folderBadgeCreate', variant: 'success' },
};

function AffectedBookmarkList({ items, emptyText }: { items: BookmarkItem[]; emptyText?: string }) {
  if (items.length === 0) {
    return emptyText ? <div className="mt-1.5 text-xs text-ink3">{emptyText}</div> : null;
  }
  const preview = items.slice(0, 6);
  const rest = items.length - preview.length;

  return (
    <div className="mt-2 pl-3 border-l-2 border-line2 space-y-1">
      {preview.map((it) => (
        <div key={it.id} className="flex items-center gap-2 min-w-0 text-xs">
          <Favicon url={it.url} fallbackText={it.title} className="w-4 h-4 p-0 text-[10px] shrink-0" />
          <span className="text-ink2 truncate">{it.title}</span>
          <span className="text-xs font-mono text-ink3 truncate shrink-0 max-w-[140px]">
            {it.host}
          </span>
        </div>
      ))}
      {rest > 0 && <div className="text-xs text-ink3">{t('folderMoreAffected', rest)}</div>}
    </div>
  );
}

export function OrganizeFolderList({
  rows,
  applying,
  folderItemsMap,
  bookmarkById,
  onToggleRow,
  onEditName,
}: {
  rows: SelectableAuditRow[];
  applying: boolean;
  folderItemsMap: Map<string, BookmarkItem[]>;
  bookmarkById: Map<string, BookmarkItem>;
  onToggleRow: (uid: string, checked: boolean) => void;
  onEditName?: (uid: string, nextName: string) => void;
}) {
  if (rows.length === 0) return null;

  return (
    <div className="divide-y divide-line">
      {rows.map((row) => {
        const badge = AUDIT_BADGE[row.type];
        let movedItems: BookmarkItem[] = [];
        if (row.type === 'merge' && row.sourceId) {
          movedItems = folderItemsMap.get(row.sourceId) || [];
        } else if (row.type === 'move_folder' && row.folderId) {
          movedItems = folderItemsMap.get(row.folderId) || [];
        } else if (row.type === 'create' && row.moveBookmarkIds?.length) {
          movedItems = row.moveBookmarkIds
            .map((id) => bookmarkById.get(id))
            .filter((x): x is BookmarkItem => Boolean(x));
        }

        return (
          <div
            key={row.uid}
            className={cn(
              'flex items-start gap-3 px-4 py-3 transition-opacity bg-surface',
              !row.selected && 'opacity-70',
            )}
          >
            <Checkbox
              checked={row.selected}
              disabled={applying}
              onCheckedChange={(checked) => onToggleRow(row.uid, checked)}
              className="mt-0.5"
            />

            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={badge.variant}>{t(badge.labelKey)}</Badge>

                {row.type === 'merge' && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[12.5px] min-w-0">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-danger-soft text-danger line-through">
                      <Folder className="w-3.5 h-3.5 shrink-0" />
                      {row.sourcePath}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-ink3 shrink-0" />
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-accent-soft text-ink font-medium">
                      <Folder className="w-3.5 h-3.5 text-accent shrink-0" />
                      {row.targetPath}
                    </span>
                  </div>
                )}

                {row.type === 'delete_empty' && (
                  <span className="inline-flex items-center gap-1.5 text-[12.5px] px-2 py-0.5 rounded-md bg-danger-soft text-danger line-through">
                    <Folder className="w-3.5 h-3.5 shrink-0" />
                    {row.folderPath}
                  </span>
                )}

                {row.type === 'rename' && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[12.5px]">
                    <span className="text-ink3 line-through">{row.folderPath}</span>
                    <ArrowRight className="w-3.5 h-3.5 text-ink3 shrink-0" />
                    {onEditName ? (
                      <Input
                        aria-label={t('folderEditNameAria')}
                        value={row.newName || ''}
                        disabled={applying}
                        onChange={(e) => onEditName(row.uid, e.target.value)}
                        className="h-7 w-[164px] px-2 text-xs font-medium"
                      />
                    ) : (
                      <span className="px-2 py-0.5 rounded-md bg-accent-soft text-ink font-medium">
                        {row.newName}
                      </span>
                    )}
                  </div>
                )}

                {row.type === 'move_folder' && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[12.5px] min-w-0">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-subtle text-ink2">
                      <Folder className="w-3.5 h-3.5 shrink-0" />
                      {row.folderPath}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-ink3 shrink-0" />
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-accent-soft text-ink font-medium">
                      <Folder className="w-3.5 h-3.5 text-accent shrink-0" />
                      {row.targetParentPath} / {row.folderPath?.split(' / ').pop()}
                    </span>
                  </div>
                )}

                {row.type === 'create' && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[12.5px]">
                    <span className="inline-flex items-center gap-1 text-ink2">
                      <FolderPlus className="w-3.5 h-3.5 text-emerald shrink-0" />
                      <span>{row.parentPath} /</span>
                    </span>
                    {onEditName ? (
                      <Input
                        aria-label={t('folderEditNameAria')}
                        value={row.newName || ''}
                        disabled={applying}
                        onChange={(e) => onEditName(row.uid, e.target.value)}
                        className="h-7 w-[164px] px-2 text-xs font-medium"
                      />
                    ) : (
                      <span className="px-2 py-0.5 rounded-md bg-emerald-soft text-ink font-medium">
                        {row.newName}
                      </span>
                    )}
                  </div>
                )}

                <span className="text-xs text-ink2 ml-auto">{row.reason}</span>
              </div>

              {row.type === 'merge' && (
                <AffectedBookmarkList items={movedItems} emptyText={t('folderMergeEmptyHint')} />
              )}
              {(row.type === 'move_folder' || row.type === 'create') && movedItems.length > 0 && (
                <AffectedBookmarkList items={movedItems} />
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

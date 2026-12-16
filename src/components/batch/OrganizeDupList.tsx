import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Favicon } from '@/components/Favicon';
import { cn } from '@/lib/cn';
import type { DupGroupState } from '@/lib/dedup';
import { t } from '@/lib/i18n';

function formatShortDate(ts: number): string {
  if (!ts || !Number.isFinite(ts)) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function OrganizeDupList({
  dupStates,
  applying,
  onSetKeep,
  onToggleEntry,
}: {
  dupStates: DupGroupState[];
  applying: boolean;
  onSetKeep: (groupKey: string, entryId: string) => void;
  onToggleEntry: (groupKey: string, entryId: string, selected: boolean) => void;
}) {
  if (dupStates.length === 0) return null;

  return (
    <div className="divide-y divide-line">
      {dupStates.map((st) => (
        <div key={st.group.key} className="px-4 py-3 space-y-2">
          <div className="flex items-center gap-2 min-w-0">
            <Favicon
              url={st.group.url}
              fallbackText={st.group.entries[0]?.title || st.group.host}
              className="w-5 h-5 p-0.5 text-[10px]"
            />
            <span className="text-[13px] font-medium text-ink truncate">
              {st.group.entries[0]?.title || st.group.host}
            </span>
            <span className="text-xs font-mono text-ink3 truncate">{st.group.host}</span>
          </div>

          <div className="space-y-1.5 pl-7">
            {st.group.entries.map((entry) => {
              const isKeep = entry.id === st.keepId;
              const checked = Boolean(st.selectedDelete[entry.id]);
              return (
                <div
                  key={entry.id}
                  className={cn(
                    'flex items-center justify-between gap-2 px-3 py-1.5 rounded-md border border-line bg-background/70 text-xs transition-opacity',
                    !isKeep && !checked && 'opacity-55',
                  )}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {isKeep ? (
                      <Badge variant="success">{t('dupKeepBadge')}</Badge>
                    ) : (
                      <Checkbox
                        checked={checked}
                        disabled={applying}
                        onCheckedChange={(val) => onToggleEntry(st.group.key, entry.id, val)}
                        aria-label={t('dupDeleteAria', entry.title)}
                      />
                    )}
                    <span className="text-ink2 truncate" title={entry.folderPath}>
                      {entry.folderPath}
                    </span>
                    <span className="text-ink3 truncate" title={entry.title}>
                      · {entry.title}
                    </span>
                    {entry.dateAdded > 0 && (
                      <span className="text-xs font-mono text-ink3 shrink-0 tabular-nums">
                        {formatShortDate(entry.dateAdded)}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {!isKeep && (
                      <>
                        <button
                          type="button"
                          disabled={applying}
                          onClick={() => onSetKeep(st.group.key, entry.id)}
                          className="px-2 py-0.5 rounded-sm text-xs text-ink2 hover:text-ink hover:bg-hover cursor-pointer transition-colors"
                        >
                          {t('dupMakeKeepBtn')}
                        </button>
                        {checked && <Badge variant="danger">{t('dupWillDeleteBadge')}</Badge>}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

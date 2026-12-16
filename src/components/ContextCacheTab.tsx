import { useCallback, useEffect, useMemo, useState } from 'react';
import { FileText, Pencil, RefreshCw, Search, Trash2 } from 'lucide-react';
import { Favicon } from '@/components/Favicon';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  BOOKMARK_CONTEXT_STORAGE_KEY,
  clearBookmarkContexts,
  contextKeyForUrl,
  countRichBookmarkContexts,
  deleteBookmarkContextKey,
  loadBookmarkContexts,
  updateBookmarkContextSummary,
  type BookmarkContextMap,
  type StoredBookmarkContext,
} from '@/lib/bookmarkContextStore';
import { hostOf } from '@/lib/bookmarks';
import { cn } from '@/lib/cn';
import { t, type MessageKey } from '@/lib/i18n';
import type { BookmarkItem, FolderNode } from '@/lib/types';

type CacheFilter = 'all' | 'rich' | 'tab' | 'failed';

const FILTER_OPTIONS: ReadonlyArray<{ id: CacheFilter; labelKey: MessageKey }> = [
  { id: 'all', labelKey: 'settingsCacheFilterAll' },
  { id: 'rich', labelKey: 'settingsCacheFilterRich' },
  { id: 'tab', labelKey: 'settingsCacheFilterTab' },
  { id: 'failed', labelKey: 'settingsCacheFilterFailed' },
];

function formatCachedTime(ts: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function isRichEntry(entry: StoredBookmarkContext): boolean {
  return (
    !entry.fetchFailed &&
    Boolean(entry.summary || entry.rawTitle || entry.description || entry.h1 || entry.excerpt)
  );
}

function indexLiveBookmarks(tops: ReadonlyArray<FolderNode>, loose: ReadonlyArray<BookmarkItem>): Map<string, BookmarkItem> {
  const byKey = new Map<string, BookmarkItem>();
  const add = (it: BookmarkItem) => {
    const key = contextKeyForUrl(it.url);
    if (key && !byKey.has(key)) byKey.set(key, it);
  };
  loose.forEach(add);
  const walk = (folder: FolderNode) => {
    folder.items.forEach(add);
    folder.children.forEach(walk);
  };
  tops.forEach(walk);
  return byKey;
}

function toFullHttpUrl(key: string, liveUrl?: string, storedUrl?: string): string {
  if (liveUrl && /^https?:\/\//i.test(liveUrl)) return liveUrl;
  if (storedUrl && /^https?:\/\//i.test(storedUrl)) return storedUrl;
  return /^https?:\/\//i.test(key) ? key : `https://${key}`;
}

export function ContextCacheTab({
  tops = [],
  loose = [],
  fullPage = false,
  onFlash,
}: {
  tops?: ReadonlyArray<FolderNode>;
  loose?: ReadonlyArray<BookmarkItem>;
  fullPage?: boolean;
  onFlash: (msg: string) => void;
}) {
  const [map, setMap] = useState<BookmarkContextMap>({});
  const [filter, setFilter] = useState<CacheFilter>('all');
  const [query, setQuery] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [editingKey, setEditingKey] = useState('');
  const [editDraft, setEditDraft] = useState('');

  const liveByKey = useMemo(() => indexLiveBookmarks(tops, loose), [tops, loose]);

  const reload = useCallback(async () => {
    setMap(await loadBookmarkContexts());
  }, []);

  useEffect(() => {
    void reload();
    if (typeof chrome === 'undefined' || !chrome.storage?.onChanged) return;
    const onChanged = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string,
    ) => {
      if (areaName === 'local' && BOOKMARK_CONTEXT_STORAGE_KEY in changes) {
        void reload();
      }
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => chrome.storage.onChanged.removeListener(onChanged);
  }, [reload]);

  const allEntries = useMemo(
    () =>
      Object.entries(map).sort((a, b) => (b[1].capturedAt || 0) - (a[1].capturedAt || 0)),
    [map],
  );

  const filterCounts = useMemo(() => {
    let rich = 0;
    let tab = 0;
    let failed = 0;
    for (const [, ctx] of allEntries) {
      if (isRichEntry(ctx)) rich += 1;
      if (ctx.source === 'tab') tab += 1;
      if (ctx.fetchFailed) failed += 1;
    }
    return { all: allEntries.length, rich, tab, failed };
  }, [allEntries]);

  const visibleEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allEntries.filter(([url, ctx]) => {
      if (filter === 'rich' && !isRichEntry(ctx)) return false;
      if (filter === 'tab' && ctx.source !== 'tab') return false;
      if (filter === 'failed' && !ctx.fetchFailed) return false;
      if (!q) return true;
      const live = liveByKey.get(url);
      const hay = [url, live?.title, live?.url, ctx.rawTitle, ctx.h1, ctx.summary, ctx.description, ctx.excerpt]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [allEntries, filter, query, liveByKey]);

  const totalCount = allEntries.length;
  const richCount = useMemo(() => countRichBookmarkContexts(map), [map]);

  const handleClearAll = async () => {
    await clearBookmarkContexts();
    setMap({});
    setConfirmClear(false);
    setEditingKey('');
    onFlash(t('settingsCacheCleared'));
  };

  const handleDeleteOne = async (key: string) => {
    if (editingKey === key) setEditingKey('');
    setMap(await deleteBookmarkContextKey(key));
  };

  const handleStartEdit = (key: string, ctx: StoredBookmarkContext) => {
    setEditingKey(key);
    setEditDraft(ctx.summary || ctx.description || '');
  };

  const handleSaveEdit = async (key: string) => {
    setMap(await updateBookmarkContextSummary(key, editDraft));
    setEditingKey('');
    onFlash(t('settingsCacheSummarySaved'));
  };

  return (
    <>
      <div className="flex-none border-b border-line bg-surface px-5 py-3">
        <div
          className={cn(
            'space-y-2.5',
            fullPage && 'max-w-[840px] mx-auto w-full',
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <FileText className="w-4 h-4 text-accent shrink-0" />
              <h1 className="m-0 text-sm font-semibold text-ink shrink-0">{t('navCache')}</h1>
              {totalCount > 0 ? (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-accent-soft text-[11px] font-medium text-accent tabular-nums truncate">
                  {t('settingsCacheSummary', [totalCount, richCount])}
                </span>
              ) : (
                <span className="text-xs text-ink3 truncate">{t('settingsCacheEmpty')}</span>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {totalCount > 0 && (
                <div className="relative w-[200px] sm:w-[230px]">
                  <Search className="w-3.5 h-3.5 text-ink3 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <Input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={t('settingsCacheSearchPlaceholder')}
                    className="h-7.5 pl-8 text-xs"
                  />
                </div>
              )}

              <Button
                variant="ghost"
                size="sm"
                onClick={() => void reload()}
                title={t('settingsCacheRefreshAria')}
                aria-label={t('settingsCacheRefreshAria')}
                className="px-2"
              >
                <RefreshCw className="w-3.5 h-3.5 text-ink2" />
              </Button>

              {totalCount > 0 && !confirmClear && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setConfirmClear(true)}
                  className="text-ink2 hover:text-danger"
                >
                  {t('settingsCacheClearBtn')}
                </Button>
              )}

              {confirmClear && (
                <div className="flex items-center gap-1.5">
                  <Button variant="danger" size="sm" onClick={() => void handleClearAll()}>
                    {t('settingsCacheClearConfirm')}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setConfirmClear(false)}>
                    {t('cancel')}
                  </Button>
                </div>
              )}
            </div>
          </div>

          {totalCount > 0 && (
            <div className="inline-flex flex-wrap items-center p-[3px] rounded-md bg-subtle leading-none gap-0.5">
              {FILTER_OPTIONS.map(({ id, labelKey }) => {
                const active = filter === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setFilter(id)}
                    className={cn(
                      'inline-flex items-center gap-1.5 h-[26px] px-2.5 rounded-sm text-xs cursor-pointer transition-[background-color,color,box-shadow] duration-120 border-0',
                      active
                        ? 'bg-surface text-ink font-medium shadow-[var(--shadow-xs)]'
                        : 'bg-transparent text-ink2 hover:text-ink',
                    )}
                  >
                    <span>{t(labelKey)}</span>
                    <span
                      className={cn(
                        'font-mono text-[11px] tabular-nums',
                        active ? 'text-accent font-semibold' : 'text-ink3',
                      )}
                    >
                      {filterCounts[id]}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div
        className={cn(
          'flex-1 min-h-0 overflow-y-auto [scrollbar-width:thin] bg-background',
          fullPage ? 'px-6 py-5 sm:px-8' : 'p-5',
        )}
      >
        <div className={cn(fullPage && 'max-w-[840px] mx-auto w-full')}>
          {totalCount === 0 && (
            <div className="rounded-xl border border-line bg-surface shadow-[var(--shadow-card)] p-10 flex flex-col items-center justify-center text-center gap-2">
              <FileText className="w-6 h-6 text-ink3 mb-0.5" />
              <p className="m-0 text-sm font-medium text-ink">{t('settingsCacheEmpty')}</p>
              <p className="m-0 text-xs text-ink3 max-w-[440px] leading-relaxed">{t('settingsCacheHint')}</p>
            </div>
          )}
          {totalCount > 0 && visibleEntries.length === 0 && (
            <div className="rounded-xl border border-line bg-surface shadow-[var(--shadow-card)] px-4 py-12 text-center text-xs text-ink3">
              {t('settingsCacheNoMatch')}
            </div>
          )}
          {totalCount > 0 && visibleEntries.length > 0 && (
            <div className="rounded-xl border border-line bg-surface shadow-[var(--shadow-card)] divide-y divide-line overflow-hidden">
              {visibleEntries.map(([key, ctx]) => {
                const isEditing = editingKey === key;
                const live = liveByKey.get(key);
                const fullUrl = toFullHttpUrl(key, live?.url, ctx.url);
                const displayTitle = live?.title || ctx.rawTitle || ctx.h1 || hostOf(fullUrl) || key;
                const displayHost = hostOf(fullUrl) || key;
                const bodyText = ctx.summary || ctx.description || ctx.excerpt || '';
                const isMutedBody = !ctx.summary;

                return (
                  <div
                    key={key}
                    className={cn(
                      'group grid grid-cols-[20px_minmax(0,1fr)] gap-3 px-4 py-3.5 transition-colors',
                      isEditing ? 'bg-accent-soft/20' : 'hover:bg-hover/40',
                    )}
                  >
                    <Favicon
                      url={fullUrl}
                      iconUrl={ctx.iconUrl}
                      fallbackText={displayTitle}
                      className="w-5 h-5 p-0.5 text-[10px] mt-0.5"
                    />

                    <div className="min-w-0 space-y-1.5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
                          <span className="text-[13.5px] font-medium text-ink break-words" title={displayTitle}>
                            {displayTitle}
                          </span>
                          <a
                            href={fullUrl}
                            target="_blank"
                            rel="noreferrer"
                            title={fullUrl}
                            className="text-xs font-mono text-ink3 hover:text-accent hover:underline truncate max-w-[240px] transition-colors"
                          >
                            {displayHost}
                          </a>
                          {ctx.source === 'tab' && (
                            <span className="text-[11px] text-emerald shrink-0">
                              {t('settingsCacheSourceTab')}
                            </span>
                          )}
                          {ctx.fetchFailed && !ctx.summary && (
                            <span className="text-[11px] text-ink3 shrink-0">
                              {t('settingsCacheSourceFailed')}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {ctx.capturedAt > 0 && (
                            <span className="text-[11px] font-mono text-ink3 tabular-nums mr-1">
                              {formatCachedTime(ctx.capturedAt)}
                            </span>
                          )}
                          <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                            <button
                              type="button"
                              onClick={() => handleStartEdit(key, ctx)}
                              aria-label={t('settingsCacheEditAria')}
                              title={t('settingsCacheEditAria')}
                              className="inline-flex items-center justify-center w-6.5 h-6.5 rounded-md text-ink3 hover:text-accent hover:bg-accent-soft cursor-pointer transition-colors"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteOne(key)}
                              aria-label={t('settingsCacheDeleteItemAria', key)}
                              title={t('settingsCacheDeleteItemAria', key)}
                              className="inline-flex items-center justify-center w-6.5 h-6.5 rounded-md text-ink3 hover:text-danger hover:bg-danger-soft cursor-pointer transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>

                      {isEditing && (
                        <div className="space-y-2 pt-0.5">
                          <textarea
                            rows={3}
                            value={editDraft}
                            onChange={(e) => setEditDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                                void handleSaveEdit(key);
                              }
                              if (e.key === 'Escape') setEditingKey('');
                            }}
                            placeholder={t('settingsCacheEditPlaceholder')}
                            className="w-full px-3 py-2 rounded-md border border-line2 bg-surface text-[13px] text-ink leading-relaxed font-sans resize-y focus-visible:outline-none focus-visible:border-accent focus-visible:shadow-[0_0_0_3px_var(--accent-soft)]"
                          />
                          <div className="flex items-center justify-end gap-2">
                            <Button variant="outline" size="sm" onClick={() => setEditingKey('')}>
                              {t('cancel')}
                            </Button>
                            <Button size="sm" onClick={() => void handleSaveEdit(key)}>
                              {t('settingsCacheSaveBtn')}
                            </Button>
                          </div>
                        </div>
                      )}
                      {!isEditing && bodyText && (
                        <p
                          className={cn(
                            'm-0 text-[13px] leading-[1.6] break-words',
                            isMutedBody ? 'text-ink3 line-clamp-2' : 'text-ink2',
                          )}
                        >
                          {bodyText}
                        </p>
                      )}
                      {!isEditing && !bodyText && (
                        <button
                          type="button"
                          onClick={() => handleStartEdit(key, ctx)}
                          className="text-xs text-ink3 hover:text-accent bg-transparent border-0 p-0 cursor-pointer transition-colors"
                        >
                          {t('settingsCacheAddSummaryHint')}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

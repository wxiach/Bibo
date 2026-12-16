import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, FileText, History, SlidersHorizontal, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ContextCacheTab } from '@/components/ContextCacheTab';
import { SettingsContent } from '@/components/SettingsContent';
import { UnifiedOrganizeTab } from '@/components/batch/UnifiedOrganizeTab';
import { SnapshotsTab } from '@/components/batch/SnapshotsTab';
import {
  collectAuditFolders,
  collectFlatFolders,
  collectScopeItems,
} from '@/lib/organizePlan';
import { buildRootTree, findNode, type BuiltRoot } from '@/lib/bookmarks';
import { t, type MessageKey } from '@/lib/i18n';
import {
  BOOKMARK_ROOT_ID,
  DEFAULT_AI,
  DEFAULTS,
  hasBookmarksApi,
} from '@/lib/storage';
import type { Prefs } from '@/lib/types';
import { cn } from '@/lib/cn';

export type ManageTab = 'settings' | 'organize' | 'cache' | 'snapshots';

const NAV_ITEMS: ReadonlyArray<{
  id: ManageTab;
  labelKey: MessageKey;
  Icon: typeof SlidersHorizontal;
}> = [
  { id: 'settings', labelKey: 'navSettings', Icon: SlidersHorizontal },
  { id: 'organize', labelKey: 'navOrganize', Icon: Sparkles },
  { id: 'cache', labelKey: 'navCache', Icon: FileText },
  { id: 'snapshots', labelKey: 'navSnapshots', Icon: History },
];

const EMPTY_TREE: BuiltRoot = {
  resolvedRootId: BOOKMARK_ROOT_ID,
  tops: [],
  loose: [],
};

export function ManagePanel({
  prefs,
  onPatchPrefs,
  initialTab = 'settings',
  fullPage = false,
  className,
}: {
  prefs: Prefs;
  onPatchPrefs: (patch: Partial<Prefs>) => void;
  initialTab?: ManageTab;
  fullPage?: boolean;
  className?: string;
}) {
  const [tree, setTree] = useState<BuiltRoot>(EMPTY_TREE);
  const [tab, setTab] = useState<ManageTab>(initialTab);
  const [busy, setBusy] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  const flashTimerRef = useRef<number>(0);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const flash = useCallback((msg: string) => {
    setToastMsg(msg);
    window.clearTimeout(flashTimerRef.current);
    flashTimerRef.current = window.setTimeout(() => setToastMsg(''), 2200);
  }, []);

  const loadBookmarks = useCallback(async () => {
    if (!hasBookmarksApi()) return;
    try {
      const [treeRoot] = await chrome.bookmarks.getTree();
      const rootNode = findNode(treeRoot, BOOKMARK_ROOT_ID) || treeRoot?.children?.[0];
      if (rootNode) {
        setTree(buildRootTree(rootNode));
      }
    } catch {}
  }, []);

  useEffect(() => {
    void loadBookmarks();
  }, [loadBookmarks]);

  useEffect(() => {
    if (!hasBookmarksApi()) return;
    let timer = 0;
    const scheduleReload = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void loadBookmarks(), 200);
    };
    chrome.bookmarks.onCreated?.addListener(scheduleReload);
    chrome.bookmarks.onRemoved?.addListener(scheduleReload);
    chrome.bookmarks.onChanged?.addListener(scheduleReload);
    chrome.bookmarks.onMoved?.addListener(scheduleReload);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(flashTimerRef.current);
      chrome.bookmarks.onCreated?.removeListener(scheduleReload);
      chrome.bookmarks.onRemoved?.removeListener(scheduleReload);
      chrome.bookmarks.onChanged?.removeListener(scheduleReload);
      chrome.bookmarks.onMoved?.removeListener(scheduleReload);
    };
  }, [loadBookmarks]);

  const handlePatch = useCallback(
    (patch: Partial<Prefs>, msg = t('saved')) => {
      onPatchPrefs(patch);
      if (msg) flash(msg);
    },
    [onPatchPrefs, flash],
  );

  const handleReset = () => {
    setConfirmReset(false);
    handlePatch(
      {
        theme: DEFAULTS.theme,
        lastFolderId: '',
        ai: { ...DEFAULT_AI },
      },
      t('settingsResetDone'),
    );
  };

  const resolvedRootId = tree.resolvedRootId || BOOKMARK_ROOT_ID;
  const flatFolders = useMemo(() => collectFlatFolders(tree.tops), [tree.tops]);
  const auditFolders = useMemo(() => collectAuditFolders(tree.tops), [tree.tops]);
  const scopes = useMemo(
    () => collectScopeItems(tree.tops, tree.loose, resolvedRootId),
    [tree.tops, tree.loose, resolvedRootId],
  );

  return (
    <div className={cn('flex flex-col bg-background text-ink overflow-hidden', className)}>
      <header
        className={cn(
          'flex-none border-b border-line bg-surface flex items-center justify-between gap-2',
          fullPage ? 'h-[48px] px-5' : 'h-[44px] px-4',
        )}
      >
        <div className="flex items-center gap-2 min-w-0">
          <img
            src="./icons/32.png"
            alt="Bibo"
            className="w-[18px] h-[18px] rounded-[5px] shrink-0 select-none"
          />
          <span className="font-mono text-[13.5px] font-semibold tracking-[-0.02em] text-ink">Bibo</span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {toastMsg && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-accent-soft text-xs font-medium text-accent truncate max-w-[280px]">
              <Check className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{toastMsg}</span>
            </span>
          )}
        </div>
      </header>

      <div
        className={cn(
          'flex-1 min-h-0 grid max-sm:grid-cols-1 max-sm:grid-rows-[auto_minmax(0,1fr)]',
          fullPage ? 'grid-cols-[196px_minmax(0,1fr)]' : 'grid-cols-[152px_minmax(0,1fr)]',
        )}
      >
        <nav
          role="tablist"
          aria-label={t('navAriaLabel')}
          className={cn(
            'flex flex-col max-sm:flex-row max-sm:overflow-x-auto gap-1 border-r max-sm:border-r-0 max-sm:border-b border-line bg-surface',
            fullPage ? 'p-3' : 'p-2.5',
          )}
        >
          {NAV_ITEMS.map(({ id, labelKey, Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                disabled={busy}
                onClick={() => {
                  setConfirmReset(false);
                  setTab(id);
                  if (fullPage) {
                    window.history.replaceState(null, '', `#${id}`);
                  }
                }}
                className={cn(
                  'w-full max-sm:w-auto shrink-0 inline-flex items-center gap-2.5 h-[34px] px-2.5 rounded-md text-left text-[13px] tracking-[-0.01em] font-sans cursor-pointer transition-colors disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-accent-line focus-visible:outline-offset-[-2px]',
                  active
                    ? 'bg-active-nav text-ink font-medium'
                    : 'bg-transparent text-ink2 font-normal hover:bg-hover hover:text-ink',
                )}
              >
                <Icon className={cn('w-4 h-4 shrink-0', active ? 'text-accent' : 'text-ink3')} />
                <span>{t(labelKey)}</span>
              </button>
            );
          })}
        </nav>

        <main className="min-w-0 min-h-0 flex flex-col bg-background">
          {tab === 'organize' && (
            <UnifiedOrganizeTab
              ai={prefs.ai}
              rootId={resolvedRootId}
              tops={tree.tops}
              looseCount={tree.loose.length}
              scopes={scopes}
              flatFolders={flatFolders}
              auditFolders={auditFolders}
              busy={busy}
              fullPage={fullPage}
              onBusyChange={setBusy}
              onOpenSettings={() => setTab('settings')}
              onApplied={(summary) => {
                void loadBookmarks();
                flash(summary);
              }}
            />
          )}
          {tab === 'cache' && (
            <ContextCacheTab tops={tree.tops} loose={tree.loose} fullPage={fullPage} onFlash={flash} />
          )}
          {tab === 'snapshots' && (
            <SnapshotsTab
              rootId={resolvedRootId}
              busy={busy}
              fullPage={fullPage}
              onBusyChange={setBusy}
              onRestored={() => {
                void loadBookmarks();
                flash(t('snapshotRestoredToast'));
              }}
              onFlash={flash}
            />
          )}
          {tab === 'settings' && (
            <>
              <SettingsContent prefs={prefs} onPatch={handlePatch} fullPage={fullPage} />
              <div className="flex-none border-t border-line bg-surface px-5 py-2.5">
                <div
                  className={cn(
                    'flex items-center justify-between gap-3',
                    fullPage && 'max-w-[740px] mx-auto w-full',
                  )}
                >
                  {confirmReset ? (
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-ink2">{t('settingsResetConfirmText')}</span>
                      <Button variant="danger" size="sm" onClick={handleReset}>
                        {t('settingsResetConfirmBtn')}
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => setConfirmReset(false)}>
                        {t('cancel')}
                      </Button>
                    </div>
                  ) : (
                    <Button variant="link" onClick={() => setConfirmReset(true)} className="text-xs">
                      {t('settingsResetBtn')}
                    </Button>
                  )}
                  <span className="text-xs text-ink3">{t('settingsAutoSaved')}</span>
                </div>
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );
}

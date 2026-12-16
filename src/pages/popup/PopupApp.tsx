import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { ManageTab } from '@/components/ManagePanel';
import { PopupBookmarkForm } from '@/components/popup/PopupBookmarkForm';
import {
  PopupNoticeView,
  PopupTopBar,
  type NoticeState,
} from '@/components/popup/PopupParts';
import { usePopupAiSuggestion, type PopupAiArgs } from '@/components/popup/usePopupAiSuggestion';
import { usePrefs } from '@/components/usePrefs';
import { isAiReady } from '@/lib/ai';
import { saveBookmarkContextsPatch } from '@/lib/bookmarkContextStore';
import { findNode } from '@/lib/bookmarks';
import { getUiLanguage, t } from '@/lib/i18n';
import { extractActiveTabContext } from '@/lib/pageContext';
import {
  buildCandidateFolders,
  findExistingBookmarkByNormUrl,
  pickDefaultFolderId,
  removePopupBookmark,
  savePopupBookmark,
} from '@/lib/popupBookmarks';
import { BOOKMARK_ROOT_ID, loadPrefs, savePrefs } from '@/lib/storage';
import type { FlatFolder, Prefs, UrlInfo } from '@/lib/types';
import { buildFolders, parseUrl } from '@/lib/urlRules';

async function openManageInTab(nextTab: ManageTab): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.runtime?.getURL) return;
  const baseUrl = chrome.runtime.getURL('options.html');
  const targetUrl = `${baseUrl}#${nextTab}`;

  try {
    const existingTabs = await chrome.tabs.query({ url: `${baseUrl}*` });
    const match = existingTabs.find((x) => typeof x.id === 'number');
    if (match?.id !== undefined) {
      await chrome.tabs.update(match.id, { url: targetUrl, active: true });
      if (typeof match.windowId === 'number') {
        await chrome.windows?.update(match.windowId, { focused: true });
      }
      window.close();
      return;
    }
  } catch {}

  try {
    await chrome.tabs.create({ url: targetUrl });
    window.close();
  } catch {
    chrome.runtime.openOptionsPage?.();
  }
}

export function PopupApp() {
  const { prefs, setPrefs } = usePrefs();

  const [notice, setNotice] = useState<NoticeState | null>(null);
  const [ready, setReady] = useState(false);

  const [tab, setTab] = useState<chrome.tabs.Tab | null>(null);
  const [urlInfo, setUrlInfo] = useState<UrlInfo | null>(null);
  const [existing, setExisting] = useState<chrome.bookmarks.BookmarkTreeNode | null>(null);
  const [rootNode, setRootNode] = useState<chrome.bookmarks.BookmarkTreeNode | null>(null);
  const [folders, setFolders] = useState<FlatFolder[]>([]);

  const [rawTitle, setRawTitle] = useState('');
  const [title, setTitle] = useState('');
  const [selectedFolder, setSelectedFolder] = useState('');
  const [candidateFolders, setCandidateFolders] = useState<FlatFolder[]>([]);

  const [trimHashLabel, setTrimHashLabel] = useState('');
  const [cleanHashChecked, setCleanHashChecked] = useState(true);
  const [saving, setSaving] = useState(false);

  const userTouchedTitleRef = useRef(false);
  const userTouchedFolderRef = useRef(false);
  const closeTimerRef = useRef<number>(0);

  const {
    aiStatus,
    aiError,
    aiSuggestedTitle,
    abortAiSuggestion,
    runAiSuggestion,
    triggerAiWithPermission,
    getCachedPageContext,
    hasSavedSummary,
  } = usePopupAiSuggestion({
    userTouchedTitleRef,
    userTouchedFolderRef,
    onApplyTitle: setTitle,
    onApplyFolder: setSelectedFolder,
    onUpdateCandidates: setCandidateFolders,
  });

  useEffect(() => {
    document.documentElement.lang = getUiLanguage();
    document.title = t('actionTitle');
  }, []);

  const openManage = useCallback(
    (nextTab: ManageTab = 'settings') => {
      abortAiSuggestion();
      void openManageInTab(nextTab);
    },
    [abortAiSuggestion],
  );

  const syncBookmarkSnapshot = useCallback(
    (
      root: chrome.bookmarks.BookmarkTreeNode,
      activeTab: chrome.tabs.Tab,
      uInfo: UrlInfo,
      activePrefs: Prefs,
      prevFolderId: string,
    ) => {
      const folderList = buildFolders(root);
      const folderMap = new Map(folderList.map((f) => [f.id, f]));
      const hitExisting = findExistingBookmarkByNormUrl(root, uInfo.cleanUrl || activeTab.url!);
      const pageOrigTitle = (activeTab.title || '').trim() || uInfo.host;

      setRootNode(root);
      setFolders(folderList);
      setExisting(hitExisting);
      setRawTitle(pageOrigTitle);

      if (hitExisting) {
        const curF = hitExisting.parentId ? folderMap.get(hitExisting.parentId) : undefined;
        const curId = curF ? curF.id : root.id;
        if (!userTouchedTitleRef.current) {
          setTitle((hitExisting.title || pageOrigTitle).trim());
        }
        setSelectedFolder(curId);
        setCandidateFolders(buildCandidateFolders(folderList, [curId, activePrefs.lastFolderId]));
        return { folderList, hitExisting, pageOrigTitle, targetFolderId: curId };
      }

      const defaultFolderId = pickDefaultFolderId(folderList, root.id, activePrefs.lastFolderId);
      const keptFolderId =
        prevFolderId && folderMap.has(prevFolderId) ? prevFolderId : defaultFolderId;
      if (!userTouchedTitleRef.current && !prevFolderId) {
        setTitle(pageOrigTitle);
      }
      setSelectedFolder(keptFolderId);
      setCandidateFolders(buildCandidateFolders(folderList, [keptFolderId, activePrefs.lastFolderId]));
      return { folderList, hitExisting: null, pageOrigTitle, targetFolderId: keptFolderId };
    },
    [],
  );

  const buildAiArgs = useCallback(
    (
      activePrefs: Prefs,
      activeTab: chrome.tabs.Tab,
      uInfo: UrlInfo,
      folderList: FlatFolder[],
      origTitle: string,
      fallbackFolderId: string,
      existingBookmark: chrome.bookmarks.BookmarkTreeNode | null,
    ): PopupAiArgs => ({
      ai: activePrefs.ai,
      tabId: activeTab.id,
      url: uInfo.cleanUrl,
      origTitle,
      favIconUrl: activeTab.favIconUrl,
      folderList,
      fallbackFolderId,
      lastFolderId: activePrefs.lastFolderId,
      existingBookmark,
    }),
    [],
  );

  useEffect(() => {
    let alive = true;

    void (async () => {
      const loadedPrefs = await loadPrefs();
      if (!alive) return;
      setPrefs(loadedPrefs);
      const initialAiReady = isAiReady(loadedPrefs.ai);

      let activeTab: chrome.tabs.Tab | null = null;
      try {
        [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      } catch {
        activeTab = null;
      }
      if (!alive) return;

      const uInfo = activeTab?.url ? parseUrl(activeTab.url) : parseUrl('');
      if (!activeTab || !uInfo.ok) {
        setNotice({
          title: t('popupUnsupportedTitle'),
          subtitle: t('popupUnsupportedSubtitle'),
          actions: [
            { label: t('popupBatchOrganize'), onClick: () => openManage('organize') },
            { label: t('close'), outline: true, onClick: () => window.close() },
          ],
        });
        setReady(true);
        return;
      }

      let treeRoot: chrome.bookmarks.BookmarkTreeNode | undefined;
      try {
        [treeRoot] = await chrome.bookmarks.getTree();
      } catch {
        setNotice({ title: t('popupReadFailedTitle'), subtitle: t('popupReadFailedSubtitle') });
        setReady(true);
        return;
      }
      if (!alive) return;

      const root = findNode(treeRoot, BOOKMARK_ROOT_ID) || treeRoot?.children?.[0] || null;
      if (!root) {
        setNotice({ title: t('popupNoRootTitle'), subtitle: t('popupNoRootSubtitle') });
        setReady(true);
        return;
      }

      setTab(activeTab);
      setUrlInfo(uInfo);

      const synced = syncBookmarkSnapshot(root, activeTab, uInfo, loadedPrefs, '');
      const hashInfo = synced.hitExisting?.url ? parseUrl(synced.hitExisting.url) : uInfo;
      if (hashInfo.trimHash) {
        setTrimHashLabel(t('popupTrimHashLabel', hashInfo.trimHash));
        setCleanHashChecked(true);
      } else {
        setTrimHashLabel('');
      }
      setReady(true);

      if (initialAiReady && !synced.hitExisting) {
        void runAiSuggestion(
          buildAiArgs(
            loadedPrefs,
            activeTab,
            uInfo,
            synced.folderList,
            synced.pageOrigTitle,
            synced.targetFolderId,
            null,
          ),
          false,
        );
      }
    })();

    return () => {
      alive = false;
      abortAiSuggestion();
      window.clearTimeout(closeTimerRef.current);
    };
  }, [setPrefs, runAiSuggestion, abortAiSuggestion, openManage, syncBookmarkSnapshot, buildAiArgs]);

  const handleTriggerAiOptimize = () => {
    if (!tab || !urlInfo || !rootNode || !isAiReady(prefs.ai)) return;
    userTouchedTitleRef.current = false;
    userTouchedFolderRef.current = false;
    const pageOrigTitle = (tab.title || '').trim() || urlInfo.host;
    void triggerAiWithPermission(
      buildAiArgs(
        prefs,
        tab,
        urlInfo,
        folders,
        pageOrigTitle,
        selectedFolder || rootNode.id,
        existing,
      ),
    );
  };

  const handleSave = useCallback(async () => {
    if (!tab || !rootNode || !selectedFolder || saving) return;

    const finalTitle = title.trim() || tab.title || tab.url || '';
    let finalUrl = existing?.url || tab.url || '';
    if (trimHashLabel && cleanHashChecked) {
      const targetInfo = existing?.url ? parseUrl(existing.url) : urlInfo;
      if (targetInfo?.trimHash) finalUrl = targetInfo.cleanUrl;
    }

    setSaving(true);
    try {
      const parentId = selectedFolder;
      const target = folders.find((f) => f.id === parentId);
      const targetName = target ? target.pathLabel : t('bookmarksBarFallback');

      await savePopupBookmark({ existing, parentId, title: finalTitle, url: finalUrl });
      await savePrefs({ lastFolderId: parentId });
      setPrefs((prev) => ({ ...prev, lastFolderId: parentId }));
      // Reuse context scraped during popup AI suggestion so saving does not re-scrape or restore compacted excerpts.
      const cachedCtx = getCachedPageContext();
      const summaryAlreadySaved = hasSavedSummary();
      const tabCtx =
        cachedCtx ?? (tab.id != null ? await extractActiveTabContext(tab.id).catch(() => null) : null);
      await saveBookmarkContextsPatch([
        {
          url: finalUrl,
          patch: {
            rawTitle: rawTitle || tab.title || '',
            h1: tabCtx?.h1,
            description: tabCtx?.description,
            ...(summaryAlreadySaved ? { clearRawExcerpt: true } : { excerpt: tabCtx?.excerpt }),
            iconUrl: tab.favIconUrl && /^https?:\/\//i.test(tab.favIconUrl) ? tab.favIconUrl : undefined,
            source: 'tab',
          },
        },
      ]);
      setNotice({
        title: existing ? t('popupUpdatedTitle') : t('popupAddedTitle'),
        subtitle: t('popupFolderSubtitle', targetName),
      });
      closeTimerRef.current = window.setTimeout(() => window.close(), 560);
    } catch {
      setSaving(false);
      setNotice({ title: t('popupSaveFailedTitle'), subtitle: t('popupSaveFailedSubtitle') });
    }
  }, [
    tab,
    rootNode,
    selectedFolder,
    saving,
    title,
    rawTitle,
    existing,
    trimHashLabel,
    cleanHashChecked,
    urlInfo,
    folders,
    setPrefs,
    getCachedPageContext,
    hasSavedSummary,
  ]);

  const handleRemove = async () => {
    if (!existing || saving) return;
    setSaving(true);
    try {
      await removePopupBookmark(existing.id);
      setNotice({ title: t('popupRemovedTitle'), subtitle: existing.title || '' });
      closeTimerRef.current = window.setTimeout(() => window.close(), 480);
    } catch {
      setSaving(false);
      setNotice({ title: t('popupRemoveFailedTitle'), subtitle: t('popupRemoveFailedSubtitle') });
    }
  };

  const aiReady = isAiReady(prefs.ai);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (e.defaultPrevented) return;
        window.close();
      } else if (e.key === 'Enter' && !notice && ready) {
        if (e.isComposing || e.keyCode === 229 || e.defaultPrevented) return;
        const targetEl = e.target as HTMLElement | null;
        const tag = targetEl?.tagName;
        if (tag === 'BUTTON' || tag === 'SELECT' || tag === 'TEXTAREA') return;
        if (targetEl?.closest('[role="listbox"], [role="option"]')) return;
        e.preventDefault();
        void handleSave();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [notice, ready, handleSave]);

  const selectedFolderObj = folders.find((f) => f.id === selectedFolder);
  const displayCandidates =
    selectedFolderObj && !candidateFolders.some((f) => f.id === selectedFolderObj.id)
      ? [selectedFolderObj, ...candidateFolders].slice(0, 3)
      : candidateFolders;

  return (
    <div className="w-[356px] flex flex-col bg-surface text-ink">
      <PopupTopBar
        host={notice ? '' : urlInfo?.host || ''}
        hostTitle={urlInfo?.cleanUrl || ''}
        isSaved={Boolean(existing) && !notice}
        onOpenSettings={() => openManage('settings')}
      />

      {notice && <PopupNoticeView notice={notice} />}
      {!notice && !ready && (
        <div className="h-[246px] px-5 flex items-center justify-center gap-2 text-xs text-ink3">
          <Loader2 className="w-4 h-4 animate-spin text-accent" />
          {t('loading')}
        </div>
      )}
      {!notice && ready && (
        <PopupBookmarkForm
          tabUrl={tab?.url || ''}
          tabFavIconUrl={tab?.favIconUrl}
          urlInfo={urlInfo}
          hasExisting={Boolean(existing)}
          title={title}
          rawTitle={rawTitle}
          aiSuggestedTitle={aiSuggestedTitle}
          aiReady={aiReady}
          aiStatus={aiStatus}
          aiError={aiError}
          folders={folders}
          displayCandidates={displayCandidates}
          selectedFolder={selectedFolder}
          trimHashLabel={trimHashLabel}
          cleanHashChecked={cleanHashChecked}
          saving={saving}
          onTitleChange={(val) => {
            userTouchedTitleRef.current = true;
            setTitle(val);
          }}
          onUseAiTitle={() => {
            userTouchedTitleRef.current = true;
            setTitle(aiSuggestedTitle);
          }}
          onUseRawTitle={() => {
            userTouchedTitleRef.current = true;
            setTitle(rawTitle);
          }}
          onTriggerOptimize={handleTriggerAiOptimize}
          onOpenSettings={() => openManage('settings')}
          onSelectFolder={(id) => {
            userTouchedFolderRef.current = true;
            setSelectedFolder(id);
          }}
          onCleanHashChange={setCleanHashChecked}
          onRemove={() => void handleRemove()}
          onCancel={() => window.close()}
          onSave={() => void handleSave()}
        />
      )}
    </div>
  );
}

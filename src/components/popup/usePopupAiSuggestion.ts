import { useCallback, useRef, useState } from 'react';
import {
  hasModelPermission,
  isAiReady,
  requestModelPermission,
  suggestBookmarkWithAi,
} from '@/lib/ai';
import { saveBookmarkContextsPatch } from '@/lib/bookmarkContextStore';
import { t } from '@/lib/i18n';
import { extractActiveTabContext, type PageContext } from '@/lib/pageContext';
import { buildCandidateFolders } from '@/lib/popupBookmarks';
import type { FlatFolder, Prefs } from '@/lib/types';

export interface PopupAiArgs {
  ai: Prefs['ai'];
  tabId?: number;
  url: string;
  origTitle: string;
  favIconUrl?: string;
  folderList: FlatFolder[];
  fallbackFolderId: string;
  lastFolderId: string;
  existingBookmark: chrome.bookmarks.BookmarkTreeNode | null;
}

export function usePopupAiSuggestion(params: {
  userTouchedTitleRef: React.RefObject<boolean>;
  userTouchedFolderRef: React.RefObject<boolean>;
  onApplyTitle: (nextTitle: string) => void;
  onApplyFolder: (nextFolderId: string) => void;
  onUpdateCandidates: (candidates: FlatFolder[]) => void;
}) {
  const {
    userTouchedTitleRef,
    userTouchedFolderRef,
    onApplyTitle,
    onApplyFolder,
    onUpdateCandidates,
  } = params;

  const [aiStatus, setAiStatus] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const [aiError, setAiError] = useState('');
  const [aiSuggestedTitle, setAiSuggestedTitle] = useState('');

  const pageCtxRef = useRef<PageContext | null>(null);
  const savedSummaryRef = useRef(false);
  const aiAbortRef = useRef<AbortController | null>(null);

  const abortAiSuggestion = useCallback(() => {
    if (aiAbortRef.current) {
      aiAbortRef.current.abort();
      aiAbortRef.current = null;
      setAiStatus((prev) => (prev === 'loading' ? 'idle' : prev));
    }
  }, []);

  const runAiSuggestion = useCallback(
    async (args: PopupAiArgs, forceOverwrite: boolean) => {
      if (!isAiReady(args.ai)) return;

      aiAbortRef.current?.abort();
      const ac = new AbortController();
      aiAbortRef.current = ac;

      setAiStatus('loading');
      setAiError('');

      try {
        if (!pageCtxRef.current && args.tabId != null) {
          pageCtxRef.current = await extractActiveTabContext(args.tabId);
          if (pageCtxRef.current || args.origTitle) {
            void saveBookmarkContextsPatch([
              {
                url: args.url,
                patch: {
                  rawTitle: args.origTitle,
                  h1: pageCtxRef.current?.h1,
                  description: pageCtxRef.current?.description,
                  excerpt: pageCtxRef.current?.excerpt,
                  iconUrl:
                    args.favIconUrl && /^https?:\/\//i.test(args.favIconUrl)
                      ? args.favIconUrl
                      : undefined,
                  source: 'tab',
                },
              },
            ]);
          }
        }
        if (ac.signal.aborted) {
          if (aiAbortRef.current === ac) setAiStatus('idle');
          return;
        }

        const res = await suggestBookmarkWithAi({
          ai: args.ai,
          url: args.url,
          rawTitle: args.origTitle,
          folders: args.folderList,
          pageContext: pageCtxRef.current || undefined,
          signal: ac.signal,
        });
        if (ac.signal.aborted) {
          if (aiAbortRef.current === ac) setAiStatus('idle');
          return;
        }

        if (res.summary) {
          savedSummaryRef.current = true;
          void saveBookmarkContextsPatch([
            {
              url: args.url,
              patch: { summary: res.summary, clearRawExcerpt: true, source: 'tab' },
            },
          ]);
        }

        if (res.title) {
          setAiSuggestedTitle(res.title);
          if (forceOverwrite || !userTouchedTitleRef.current) {
            onApplyTitle(res.title);
          }
        }

        const validAiFolder = res.folderId
          ? args.folderList.find((f) => f.id === res.folderId)
          : undefined;
        const aiFolderId = validAiFolder ? validAiFolder.id : args.fallbackFolderId;

        if (validAiFolder && (forceOverwrite || !userTouchedFolderRef.current)) {
          onApplyFolder(validAiFolder.id);
        }

        onUpdateCandidates(
          buildCandidateFolders(args.folderList, [
            aiFolderId,
            args.existingBookmark?.parentId,
            args.lastFolderId,
            args.fallbackFolderId,
          ]),
        );
        setAiStatus('done');
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          if (aiAbortRef.current === ac) setAiStatus('idle');
          return;
        }
        setAiStatus('error');
        setAiError(err instanceof Error ? err.message : t('popupAiRequestFailed'));
      } finally {
        if (aiAbortRef.current === ac) aiAbortRef.current = null;
      }
    },
    [userTouchedTitleRef, userTouchedFolderRef, onApplyTitle, onApplyFolder, onUpdateCandidates],
  );

  const triggerAiWithPermission = useCallback(
    async (args: PopupAiArgs) => {
      if (!isAiReady(args.ai)) return;
      // Clicking Retry / Suggest title is a user gesture, so host permission can be requested here.
      const granted = (await hasModelPermission()) || (await requestModelPermission());
      if (!granted) {
        setAiStatus('error');
        setAiError(t('errPermissionShort'));
        return;
      }
      await runAiSuggestion(args, true);
    },
    [runAiSuggestion],
  );

  const getCachedPageContext = useCallback(() => pageCtxRef.current, []);
  const hasSavedSummary = useCallback(() => savedSummaryRef.current, []);

  return {
    aiStatus,
    aiError,
    aiSuggestedTitle,
    abortAiSuggestion,
    runAiSuggestion,
    triggerAiWithPermission,
    getCachedPageContext,
    hasSavedSummary,
  };
}

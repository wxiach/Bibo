import { t } from './i18n.ts';
import type { FlatFolder, UrlInfo } from './types.ts';

const REPLY_HASH_RE = /^#(reply|comment|floor|post|msg|c|r)[-_]?\d+$/i;
const TRACKING_PARAM_RE =
  /^(utm_[a-z0-9_]+|spm|spm_id_from|fbclid|gclid|msclkid|yclid|mc_cid|mc_eid|igshid|vd_source|share_source|share_medium|share_from|ref_src|ref_url)$/i;

export function normalizeUrlForDedup(raw: string | undefined): string {
  const input = String(raw || '').trim();
  if (!input) return '';
  try {
    const u = new URL(input);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return input.toLowerCase();

    const rawHost = u.hostname.toLowerCase();
    const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(rawHost);
    const host = !isIp ? rawHost.replace(/^www\./, '') : rawHost;
    const port =
      (u.protocol === 'http:' && u.port === '80') || (u.protocol === 'https:' && u.port === '443')
        ? ''
        : u.port;

    const pathname = (u.pathname || '/').replace(/\/+$/, '') || '';

    const keptParams: Array<[string, string]> = [];
    u.searchParams.forEach((val, key) => {
      if (!TRACKING_PARAM_RE.test(key)) {
        keptParams.push([key, val]);
      }
    });
    keptParams.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
    const search = keptParams.length
      ? `?${keptParams.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')}`
      : '';

    let hash = '';
    if (u.hash && u.hash !== '#' && !/^#top$/i.test(u.hash) && !REPLY_HASH_RE.test(u.hash)) {
      // Keep SPA hash routes so distinct hash views are not treated as duplicates.
      if (u.hash.startsWith('#/') || u.hash.startsWith('#!/')) {
        hash = u.hash.replace(/\/+$/, '');
      }
    }

    return `${host}${port ? `:${port}` : ''}${pathname}${search}${hash}`;
  } catch {
    return input.toLowerCase();
  }
}

export function parseUrl(raw: string | undefined): UrlInfo {
  try {
    const u = new URL(String(raw || ''));
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    const trimHash = REPLY_HASH_RE.test(u.hash) ? u.hash : '';
    return {
      ok: u.protocol === 'http:' || u.protocol === 'https:',
      cleanUrl: trimHash ? `${u.origin}${u.pathname}${u.search}` : String(raw || ''),
      trimHash,
      host,
    };
  } catch {
    return {
      ok: false,
      cleanUrl: '',
      trimHash: '',
      host: '',
    };
  }
}

export function buildFolders(rootNode: chrome.bookmarks.BookmarkTreeNode): FlatFolder[] {
  const list: FlatFolder[] = [
    {
      id: rootNode.id,
      title: (rootNode.title || t('bookmarksBarFallback')).trim(),
      pathLabel: t('rootFolderLabel'),
      depth: 0,
      isRoot: true,
    },
  ];

  const walk = (node: chrome.bookmarks.BookmarkTreeNode, depth: number, prefix: string) => {
    for (const child of node.children || []) {
      if (child.url) continue;
      const title = (child.title || t('untitled')).trim();
      const pathLabel = prefix ? `${prefix} / ${title}` : title;
      const hasChildren = (child.children || []).some((c) => !c.url);
      list.push({
        id: child.id,
        title,
        pathLabel,
        depth,
        hasChildren,
      });
      if (hasChildren) walk(child, depth + 1, pathLabel);
    }
  };

  walk(rootNode, 1, '');
  return list;
}

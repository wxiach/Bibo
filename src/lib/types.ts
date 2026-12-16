export type ThemeMode = 'auto' | 'light' | 'dark';

export interface AiConfig {
  apiKey: string;
  model: string;
}

export interface Prefs {
  theme: ThemeMode;
  lastFolderId: string;
  ai: AiConfig;
}

export interface BookmarkItem {
  id: string;
  title: string;
  url: string;
  host: string;
  dateAdded: number;
}

export interface FolderNode {
  id: string;
  title: string;
  parentId: string;
  depth: number;
  items: BookmarkItem[];
  children: FolderNode[];
  totalCount: number;
}

export interface FlatFolder {
  id: string;
  title: string;
  pathLabel: string;
  depth: number;
  isRoot?: boolean;
  hasChildren?: boolean;
}

export interface UrlInfo {
  ok: boolean;
  cleanUrl: string;
  trimHash: string;
  host: string;
}

export interface SnapshotBookmark {
  title: string;
  url: string;
}

export interface SnapshotFolder {
  title: string;
  items: SnapshotBookmark[];
  children?: SnapshotFolder[];
}

export interface SnapshotData {
  version: number;
  root: string;
  exportedAt: string;
  loose: SnapshotBookmark[];
  folders: SnapshotFolder[];
}

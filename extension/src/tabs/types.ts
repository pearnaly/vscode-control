export type TabKind = 'file' | 'diff' | 'claude-chat' | 'webview' | 'notebook' | 'terminal' | 'custom' | 'other';

/** What the glue knows about a tab's input, free of the vscode types. */
export interface TabInputInfo {
  type: 'text' | 'textDiff' | 'webview' | 'notebook' | 'notebookDiff' | 'terminal' | 'custom' | 'unknown';
  /** uri.toString() of the document (the modified side for diffs). */
  uri?: string;
  /** uri.toString() of the original side of a diff. */
  originalUri?: string;
  /** fsPath, only for `file:` uris. */
  path?: string;
  viewType?: string;
}

export interface TabSnap {
  /** "t12": stable while the tab exists; a moved tab may get a new one. */
  id: string;
  /** Identity across moves and reloads (see tabKey). */
  key: string;
  kind: TabKind;
  label: string;
  path?: string;
  unsaved: boolean;
  pinned: boolean;
  preview: boolean;
  /** The tab in front in its group. */
  visible: boolean;
  /** 0-based position in its group. */
  index: number;
  /** The group's view column (1-based, grid order). */
  group: number;
}

export interface GroupSnap {
  group: number;
  active: boolean;
  tabs: TabSnap[];
}

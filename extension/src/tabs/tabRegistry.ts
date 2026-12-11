import { randomInt } from 'node:crypto';
import * as vscode from 'vscode';
import { MOVE_WINDOW_MS, type AgeData, type AgeStore, type AgeView } from './ageStore';
import { lastUsedChatTab, thisChatTab } from './describe';
import { tabKey, tabKind } from './kind';
import { groupsInGridOrder } from './ops';
import type { GroupSnap, TabInputInfo, TabSnap } from './types';

/** workspaceState key of the tab ages. */
export const AGES_STATE_KEY = 'vscode-control.tabAges';
const SAVE_DELAY_MS = 2000;

export function inputInfo(input: unknown): TabInputInfo {
  const fileOf = (uri: vscode.Uri): Pick<TabInputInfo, 'uri' | 'path'> => ({
    uri: uri.toString(),
    path: uri.scheme === 'file' ? uri.fsPath : undefined,
  });
  if (input instanceof vscode.TabInputText) return { type: 'text', ...fileOf(input.uri) };
  if (input instanceof vscode.TabInputTextDiff) {
    return { type: 'textDiff', ...fileOf(input.modified), originalUri: input.original.toString() };
  }
  if (input instanceof vscode.TabInputWebview) return { type: 'webview', viewType: input.viewType };
  if (input instanceof vscode.TabInputNotebook) return { type: 'notebook', ...fileOf(input.uri), viewType: input.notebookType };
  if (input instanceof vscode.TabInputNotebookDiff) {
    return { type: 'notebookDiff', ...fileOf(input.modified), originalUri: input.original.toString() };
  }
  if (input instanceof vscode.TabInputTerminal) return { type: 'terminal' };
  if (input instanceof vscode.TabInputCustom) return { type: 'custom', ...fileOf(input.uri), viewType: input.viewType };
  return { type: 'unknown' };
}

const allTabs = (): vscode.Tab[] => vscode.window.tabGroups.all.flatMap((g) => g.tabs);
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Ids for live tabs, layout snapshots, and the age record fed by VS Code's tab events. */
export class TabRegistry implements vscode.Disposable {
  private readonly ids = new WeakMap<vscode.Tab, string>();
  /**
   * Ids count up from a random base per activation: an id from before a window reload (a Claude session in a
   * terminal outlives it) or from another window then names no tab ("unknown tab …") instead of another tab.
   */
  private next = randomInt(100_000, 900_000);
  /** The key each live tab is counted under (labels can change). */
  private readonly keys = new WeakMap<vscode.Tab, string>();
  /** The last-use time per tab: two chats with the same label share a stored entry, not this. */
  private readonly lastUse = new WeakMap<vscode.Tab, number>();
  /** Tabs that open_file created, and their copies after a move. */
  private readonly claudeTabs = new WeakSet<vscode.Tab>();
  /** A tab moved to another group → its copy there (VS Code gives the moved tab a new object). */
  private readonly movedTo = new WeakMap<vscode.Tab, vscode.Tab>();
  /**
   * The tab most recently opened per key, to carry claudeTabs and lastUse across a move (open, then a separate
   * close). Entries older than MOVE_WINDOW_MS are dropped, so closed tabs are not kept alive.
   */
  private readonly recentlyOpened = new Map<string, { tab: vscode.Tab; at: number }>();
  private lastActive: vscode.Tab | undefined;
  /** > 0 while the extension itself activates tabs (see quietly). */
  private quiet = 0;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;
  private readonly subscriptions: vscode.Disposable[] = [];

  constructor(
    private readonly ages: AgeStore,
    private readonly save: (data: AgeData) => Thenable<void> | void,
    private readonly log: (line: string) => void = () => undefined,
  ) {
    // Reading the tabs must never make activate() fail: without it the record only starts with the next event.
    try {
      for (const tab of allTabs()) this.ages.present(this.track(tab));
      // VS Code sends no close events at shutdown: entries of tabs that are not open now are closed now.
      this.ages.settle();
      this.ages.prune();
      this.bindStored();
      this.noteActive();
    } catch (e) {
      this.log(`tab registry: could not read the open tabs at start-up (${message(e)})`);
    }
    this.subscriptions.push(
      vscode.window.tabGroups.onDidChangeTabs((e) => {
        // A move arrives as an open, then a separate close (VS Code 1.147): the store's open counts keep the
        // tab's times, and the per-tab values (claudeTabs, lastUse) are carried over to the new copy.
        const now = Date.now();
        for (const [key, fresh] of this.recentlyOpened) {
          if (now - fresh.at > MOVE_WINDOW_MS) this.recentlyOpened.delete(key);
        }
        for (const tab of e.opened) {
          const key = this.track(tab);
          this.ages.opened(key);
          this.recentlyOpened.set(key, { tab, at: now });
        }
        for (const tab of e.closed) this.closed(tab);
        for (const tab of e.changed) {
          // A label change (a chat getting its title) changes the key of a tab keyed by label, so it starts a new
          // entry (openedAt = now). Accepted: such tabs have no other identity, and the per-tab values stay.
          const before = this.keys.get(tab);
          const after = this.keyOf(tab);
          if (before !== undefined && before !== after) {
            this.ages.closed(before);
            this.ages.opened(after);
            this.keys.set(tab, after);
          }
        }
        this.noteActive();
        this.scheduleSave();
      }),
      vscode.window.tabGroups.onDidChangeTabGroups(() => {
        // VS Code may rebuild its whole tab model without tab events: recount from what is open now.
        this.ages.resync(allTabs().map((tab) => this.track(tab)));
        this.noteActive();
        this.scheduleSave();
      }),
    );
    this.scheduleSave();
  }

  /**
   * At start-up only the record by key is left from before (e.g. a window reload): a key with exactly one open tab
   * passes its stored last use and openedByClaude to that tab. With several copies open nobody can tell whose they
   * were: none of them gets them, and the stored openedByClaude is dropped. From then on the per-tab values are the
   * only truth.
   */
  private bindStored(): void {
    const copies = new Map<string, vscode.Tab[]>();
    for (const tab of allTabs()) {
      const key = this.keys.get(tab) ?? this.track(tab);
      copies.set(key, [...(copies.get(key) ?? []), tab]);
    }
    for (const [key, tabs] of copies) {
      const used = this.ages.get(key)?.lastUsedAt;
      if (tabs.length === 1 && used !== undefined) this.lastUse.set(tabs[0]!, used);
    }
    for (const key of this.ages.claudeKeys()) {
      const tabs = copies.get(key) ?? [];
      if (tabs.length === 1) this.claudeTabs.add(tabs[0]!);
      else if (tabs.length > 1) this.ages.dropClaudeFlag(key);
    }
  }

  private closed(tab: vscode.Tab): void {
    const key = this.keys.get(tab) ?? this.keyOf(tab);
    this.ages.closed(key);
    const fresh = this.recentlyOpened.get(key);
    // A tab of the same key opened a moment ago: most likely this tab, moved to another group.
    const copy = fresh !== undefined && fresh.tab !== tab && Date.now() - fresh.at <= MOVE_WINDOW_MS ? fresh.tab : undefined;
    if (copy !== undefined) this.movedTo.set(tab, copy);
    const used = this.lastUse.get(tab);
    if (copy !== undefined && used !== undefined && !this.lastUse.has(copy)) this.lastUse.set(copy, used);
    if (!this.claudeTabs.has(tab)) return;
    if (copy !== undefined) this.claudeTabs.add(copy);
    // Claude's last copy of this key closed for good (not moved): the stored flag must not pass to the user's copy.
    if (!allTabs().some((t) => t !== tab && this.claudeTabs.has(t) && this.keyOf(t) === key)) this.ages.claudeClosed(key);
  }

  private track(tab: vscode.Tab): string {
    const key = this.keyOf(tab);
    this.keys.set(tab, key);
    return key;
  }

  keyOf(tab: vscode.Tab): string {
    const info = inputInfo(tab.input);
    return tabKey(tabKind(info), info, tab.label);
  }

  idOf(tab: vscode.Tab): string {
    let id = this.ids.get(tab);
    if (id === undefined) {
      id = `t${this.next++}`;
      this.ids.set(tab, id);
    }
    return id;
  }

  /** The groups in VS Code's grid order (tabGroups.all itself is in creation order). */
  snapshot(): GroupSnap[] {
    return groupsInGridOrder().map((group) => ({
      group: group.viewColumn,
      active: group.isActive,
      tabs: group.tabs.map((tab, index): TabSnap => {
        const info = inputInfo(tab.input);
        const kind = tabKind(info);
        return {
          id: this.idOf(tab),
          key: tabKey(kind, info, tab.label),
          kind,
          label: tab.label,
          path: info.path,
          unsaved: tab.isDirty,
          pinned: tab.isPinned,
          preview: tab.isPreview,
          visible: tab.isActive,
          index,
          group: group.viewColumn,
        };
      }),
    }));
  }

  findById(id: string): vscode.Tab | undefined {
    return allTabs().find((tab) => this.ids.get(tab) === id);
  }

  /**
   * The tab itself while it is open, else the copy it was moved to, followed across several moves; undefined when
   * it (or its last copy) was closed.
   */
  liveCopy(tab: vscode.Tab): vscode.Tab | undefined {
    const open = allTabs();
    const seen = new Set<vscode.Tab>();
    for (let t: vscode.Tab | undefined = tab; t !== undefined && !seen.has(t); t = this.movedTo.get(t)) {
      if (open.includes(t)) return t;
      seen.add(t);
    }
    return undefined;
  }

  /**
   * The ages list_tabs shows for one tab: the stored opening time of its key, and the last use and openedByClaude
   * of that very tab (copies of a file and chats with the same label share a key; see bindStored for a reload).
   */
  ageView(snap: TabSnap): AgeView | undefined {
    const stored = this.ages.get(snap.key);
    const tab = this.findById(snap.id);
    const lastUsedAt = tab === undefined ? undefined : this.lastUse.get(tab);
    const claude = tab !== undefined && this.claudeTabs.has(tab);
    if (stored === undefined && lastUsedAt === undefined && !claude) return undefined;
    return { ...stored, lastUsedAt, openedByClaude: claude || undefined };
  }

  /** The chat tab that is probably this session's (see thisChatTab). */
  thisChat(): TabSnap | undefined {
    return thisChatTab(this.snapshot(), (t) => this.ageView(t));
  }

  /** The chat tab used most recently, also when it is hidden behind another tab (see lastUsedChatTab). */
  lastUsedChat(): TabSnap | undefined {
    return lastUsedChatTab(this.snapshot(), (t) => this.ageView(t));
  }

  /** Records that open_file or open_chat created this tab. */
  markOpenedByClaude(tab: vscode.Tab): void {
    this.claudeTabs.add(tab);
    this.ages.openedByClaude(this.keyOf(tab));
    this.scheduleSave();
  }

  /** Records `tab` as used now: a chat open_chat put the cursor into (typing in a webview fires no tab event). */
  markUsed(tab: vscode.Tab): void {
    this.lastUse.set(tab, Date.now());
    this.ages.used(this.keyOf(tab));
    this.scheduleSave();
  }

  /**
   * Runs `fn` with the extension's own activations not counted as "last used": while it runs, and for the tab that
   * is active when it ends, until another tab becomes active. Nested calls are fine.
   */
  async quietly<T>(fn: () => Promise<T>): Promise<T> {
    this.quiet++;
    try {
      return await fn();
    } finally {
      this.quiet--;
    }
  }

  /**
   * "Last used" = became the active tab of the active group (compared by tab, not by key). VS Code delivers the
   * tab events of a command before the command resolves, so the extension's own activations arrive while quiet.
   */
  private noteActive(): void {
    let tab: vscode.Tab | undefined;
    try {
      tab = vscode.window.tabGroups.activeTabGroup?.activeTab;
    } catch {
      return;
    }
    if (tab === undefined || tab === this.lastActive) return;
    this.lastActive = tab;
    if (this.quiet > 0) return;
    this.lastUse.set(tab, Date.now());
    this.ages.used(this.keyOf(tab));
  }

  private scheduleSave(): void {
    if (this.disposed) return;
    if (this.saveTimer !== undefined) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined;
      this.persist();
    }, SAVE_DELAY_MS);
  }

  /** Writes the record; a failure is logged, never left unhandled. */
  private persist(): void {
    try {
      this.ages.prune();
      Promise.resolve(this.save(this.ages.toJSON())).then(undefined, (e: unknown) =>
        this.log(`tab registry: could not save the tab ages (${message(e)})`),
      );
    } catch (e) {
      this.log(`tab registry: could not save the tab ages (${message(e)})`);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.saveTimer !== undefined) {
      clearTimeout(this.saveTimer);
      this.saveTimer = undefined;
      this.persist(); // flush what the timer would have saved
    }
    for (const s of this.subscriptions) s.dispose();
  }
}

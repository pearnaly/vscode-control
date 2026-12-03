export interface AgeEntry {
  openedAt?: number;
  lastUsedAt?: number;
  openedByClaude?: boolean;
  closedAt?: number;
}
export type AgeData = Record<string, AgeEntry>;
/** What a caller may know about a tab: everything but the bookkeeping of when it was closed. */
export type AgeView = Readonly<Omit<AgeEntry, 'closedAt'>>;

/** Closed and opened again within this time counts as a move: the tab keeps its times. */
export const MOVE_WINDOW_MS = 2000;
/** Entries of tabs closed longer than this are dropped. */
export const PRUNE_AFTER_MS = 30 * 24 * 60 * 60 * 1000;
/** At most this many entries are kept; beyond it the closed ones with the oldest activity go. */
export const MAX_ENTRIES = 1000;

/** The largest time a Date can hold. */
const MAX_TIME = 8.64e15;
const num = (x: unknown): number | undefined =>
  typeof x === 'number' && Number.isSafeInteger(x) && x >= 0 && x <= MAX_TIME ? x : undefined;

/** Keys are tab keys (uris, labels): a null-prototype object keeps "__proto__" and the like harmless. */
function emptyData(): AgeData {
  return Object.create(null) as AgeData;
}

function sanitize(raw: unknown): AgeData {
  const out = emptyData();
  if (typeof raw !== 'object' || raw === null) return out;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== 'object' || value === null) continue;
    const v = value as Record<string, unknown>;
    const entry: AgeEntry = {};
    const openedAt = num(v.openedAt);
    const lastUsedAt = num(v.lastUsedAt);
    const closedAt = num(v.closedAt);
    if (openedAt !== undefined) entry.openedAt = openedAt;
    if (lastUsedAt !== undefined) entry.lastUsedAt = lastUsedAt;
    if (closedAt !== undefined) entry.closedAt = closedAt;
    if (v.openedByClaude === true) entry.openedByClaude = true;
    out[key] = entry;
  }
  return out;
}

const activity = (e: AgeEntry): number => Math.max(e.closedAt ?? 0, e.lastUsedAt ?? 0, e.openedAt ?? 0);

/**
 * When each tab (by key) was opened and last used, and whether Claude opened it. VS Code keeps none of this.
 *
 * VS Code reports moving a tab to another group as an open of the new tab followed by a close of the old one, so
 * the store counts how many tabs of a key are open (in memory only) and treats the key as closed when the count
 * reaches zero.
 */
export class AgeStore {
  private readonly data: AgeData;
  /** Open tabs per key. Not persisted: it is rebuilt by present() at start-up. */
  private readonly open = new Map<string, number>();
  /** When the last tab Claude opened of a key closed (see claudeClosed). In memory only. */
  private readonly claudeGone = new Map<string, number>();

  constructor(
    stored: unknown,
    private readonly now: () => number = Date.now,
  ) {
    this.data = sanitize(stored);
  }

  /**
   * The last open tab of `key` that Claude opened closed (other tabs of the key, e.g. the user's own copy, may still
   * be open). The flag is hidden at once; a tab of the key opening within MOVE_WINDOW_MS (a move reported
   * close-first) brings it back, otherwise it is dropped for good.
   */
  claudeClosed(key: string): void {
    if (this.data[key]?.openedByClaude === true) this.claudeGone.set(key, this.now());
  }

  /**
   * Settles a pending claudeClosed of `key`: a reopen within the move window keeps the flag, the end of the window
   * drops it. True while the flag is still hidden.
   */
  private claudeHidden(key: string, reopened = false): boolean {
    const at = this.claudeGone.get(key);
    if (at === undefined) return false;
    const withinWindow = this.now() - at <= MOVE_WINDOW_MS;
    if (withinWindow && !reopened) return true;
    this.claudeGone.delete(key);
    const entry = this.data[key];
    if (!withinWindow && entry !== undefined) delete entry.openedByClaude;
    return false;
  }

  /** The tab is open right now (seen at start-up): its opening time is unknown unless already recorded. */
  present(key: string): void {
    this.open.set(key, (this.open.get(key) ?? 0) + 1);
    const entry = this.data[key];
    if (entry === undefined) this.data[key] = {};
    else delete entry.closedAt;
  }

  /**
   * The tab was opened. The entry (and so its times) is kept when another copy is open, when the entry was never
   * closed, or when the key closed a moment ago (a move); otherwise this is a new tab.
   */
  opened(key: string): void {
    this.claudeHidden(key, true);
    const count = this.open.get(key) ?? 0;
    const entry = this.data[key];
    if (entry !== undefined && (count > 0 || entry.closedAt === undefined || this.now() - entry.closedAt <= MOVE_WINDOW_MS)) {
      delete entry.closedAt;
    } else {
      this.data[key] = { openedAt: this.now() };
    }
    this.open.set(key, count + 1);
  }

  closed(key: string): void {
    const count = Math.max(0, (this.open.get(key) ?? 0) - 1);
    if (count > 0) {
      this.open.set(key, count);
      return;
    }
    this.open.delete(key);
    const entry = this.data[key];
    if (entry !== undefined) entry.closedAt = this.now();
  }

  /** The tab became the active tab of the active group. */
  used(key: string): void {
    const entry = this.data[key];
    if (entry?.closedAt !== undefined && this.now() - entry.closedAt > MOVE_WINDOW_MS) {
      this.data[key] = { lastUsedAt: this.now() };
      return;
    }
    const kept = (this.data[key] ??= {});
    kept.lastUsedAt = this.now();
    delete kept.closedAt;
  }

  openedByClaude(key: string): void {
    this.claudeGone.delete(key);
    const entry = (this.data[key] ??= { openedAt: this.now() });
    entry.openedByClaude = true;
  }

  /** The keys whose stored entry says Claude opened the tab (at start-up: to bind each flag to its tab). */
  claudeKeys(): string[] {
    return Object.entries(this.data)
      .filter(([, entry]) => entry.openedByClaude === true)
      .map(([key]) => key);
  }

  /** Drops the flag of `key` at once and for good (unlike claudeClosed, a reopen does not bring it back). */
  dropClaudeFlag(key: string): void {
    this.claudeGone.delete(key);
    const entry = this.data[key];
    if (entry !== undefined) delete entry.openedByClaude;
  }

  get(key: string): AgeView | undefined {
    const hidden = this.claudeHidden(key);
    const entry = this.data[key];
    if (entry === undefined) return undefined;
    const { closedAt: _closed, ...rest } = entry;
    if (hidden) delete rest.openedByClaude;
    return rest;
  }

  /** After the start-up present() calls: whatever is not open now was closed while VS Code was not running. */
  settle(): void {
    for (const [key, entry] of Object.entries(this.data)) {
      if ((this.open.get(key) ?? 0) === 0 && entry.closedAt === undefined) entry.closedAt = this.now();
    }
  }

  /**
   * VS Code can rebuild its tab model without any tab event: the keys of all tabs open now (a key once per tab)
   * replace the counts, tabs that are open are not closed, tabs that are not open are marked closed.
   */
  resync(openKeys: readonly string[]): void {
    this.open.clear();
    for (const key of openKeys) {
      this.open.set(key, (this.open.get(key) ?? 0) + 1);
      this.data[key] ??= {};
    }
    for (const [key, entry] of Object.entries(this.data)) {
      if (this.open.has(key)) delete entry.closedAt;
      else entry.closedAt ??= this.now();
    }
  }

  prune(): void {
    for (const key of [...this.claudeGone.keys()]) this.claudeHidden(key); // drops the flags whose window has ended
    const limit = this.now() - PRUNE_AFTER_MS;
    const isOpen = (key: string): boolean => (this.open.get(key) ?? 0) > 0;
    for (const [key, entry] of Object.entries(this.data)) {
      if (entry.closedAt !== undefined && entry.closedAt < limit && !isOpen(key)) delete this.data[key];
    }
    const keys = Object.keys(this.data);
    if (keys.length <= MAX_ENTRIES) return;
    const evictable = keys
      .filter((key) => !isOpen(key) && this.data[key]?.closedAt !== undefined)
      .sort((a, b) => activity(this.data[a]!) - activity(this.data[b]!));
    for (const key of evictable.slice(0, keys.length - MAX_ENTRIES)) delete this.data[key];
  }

  /** A copy for workspaceState; a flag hidden by claudeClosed is left out (it comes back with the next save). */
  toJSON(): AgeData {
    const hidden = [...this.claudeGone.keys()].filter((key) => this.claudeHidden(key));
    const copy = JSON.parse(JSON.stringify(this.data)) as AgeData;
    for (const key of hidden) delete copy[key]?.openedByClaude;
    return copy;
  }
}

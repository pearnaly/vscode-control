import type { AgeView } from './ageStore';
import type { GroupSnap, TabSnap } from './types';

export type AgesOf = (tab: TabSnap) => AgeView | undefined;

/**
 * The chat tab that is probably this session's: of the chats in front in their groups, the one used last (the user
 * typed the prompt into it); on a tie or without times, the one in the active group, else the first. A chat that is
 * hidden behind another tab is never picked.
 */
export function thisChatTab(groups: readonly GroupSnap[], ages?: AgesOf): TabSnap | undefined {
  const visible = groups.flatMap((g) => g.tabs).filter((t) => t.kind === 'claude-chat' && t.visible);
  return latestUsed(visible, groups, ages);
}

/**
 * The chat tab used most recently, visible or hidden behind another tab (e.g. the user clicked a file in the chat's
 * group); on a tie the one in the active group, else the first. Only chats with a known use time count: without
 * one this does not guess (thisChatTab does, among the visible chats). close_tabs guards this tab as well.
 */
export function lastUsedChatTab(groups: readonly GroupSnap[], ages?: AgesOf): TabSnap | undefined {
  const used = groups.flatMap((g) => g.tabs).filter((t) => t.kind === 'claude-chat' && ages?.(t)?.lastUsedAt !== undefined);
  return latestUsed(used, groups, ages);
}

/** Of `tabs`, the one used last; on a tie (or without times) the one in the active group, else the first. */
function latestUsed(tabs: readonly TabSnap[], groups: readonly GroupSnap[], ages: AgesOf | undefined): TabSnap | undefined {
  const usedAt = (t: TabSnap): number => ages?.(t)?.lastUsedAt ?? Number.NEGATIVE_INFINITY;
  const latest = Math.max(...tabs.map(usedAt));
  const best = tabs.filter((t) => usedAt(t) === latest);
  return best.find((t) => groups.some((g) => g.active && g.tabs.includes(t))) ?? best[0];
}

export const DEFAULT_MAX_CHARS = 19_000;

export interface DescribeInput {
  windowName: string;
  groups: readonly GroupSnap[];
  ages: AgesOf;
  thisChatId: string | undefined;
  /** The JSON is kept within this many characters (default 19 000): first without times, then with fewer tabs. */
  maxChars?: number;
}

/** ISO time without milliseconds, or undefined for a value that is not a valid time. */
function iso(ms: number | undefined): string | undefined {
  if (ms === undefined) return undefined;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return undefined;
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

interface Row {
  tab: TabSnap;
  age: AgeView | undefined;
}
interface Block {
  group: GroupSnap;
  rows: Row[];
  omitted: number;
}

const LABEL_LIMIT = 80;

/** The first 79 characters and "…" for a label over 80 characters (never cutting a surrogate pair in two). */
function shortLabel(label: string): string {
  if (label.length <= LABEL_LIMIT) return label;
  const cut = label.slice(0, LABEL_LIMIT - 1);
  const last = cut.charCodeAt(cut.length - 1);
  return `${last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut}…`;
}

function tabJson(row: Row, withTimes: boolean, shorten: boolean, thisChatId: string | undefined) {
  const { tab, age } = row;
  return {
    id: tab.id,
    kind: tab.kind,
    label: shorten ? shortLabel(tab.label) : tab.label,
    path: tab.path,
    unsaved: tab.unsaved || undefined,
    pinned: tab.pinned || undefined,
    preview: tab.preview || undefined,
    visible: tab.visible || undefined,
    openedAt: withTimes ? iso(age?.openedAt) : undefined,
    lastUsedAt: withTimes ? iso(age?.lastUsedAt) : undefined,
    openedByClaude: age?.openedByClaude || undefined,
    thisChat: tab.id === thisChatId || undefined,
  };
}

/**
 * The list_tabs JSON, groups in VS Code's grid order: flags only when true, times only when known, and within the
 * size budget. Over the budget, all times go first; then tabs are dropped from the end of the group with the most
 * tabs, never the visible tab or the this-chat tab, and every group that lost tabs says how many in "omitted". Last,
 * labels over 80 characters are cut to 79 characters and "…". The result is always valid JSON, but when even that is
 * not enough (many groups, each with a visible tab and long paths) it is longer than maxChars rather than cut off.
 */
export function describeLayout(input: DescribeInput): string {
  const max = input.maxChars ?? DEFAULT_MAX_CHARS;
  // Grid order, whatever order the caller has them in: VS Code's tabGroups.all is in creation order.
  const blocks: Block[] = [...input.groups].sort((a, b) => a.group - b.group).map((group) => ({
    group,
    rows: group.tabs.map((tab) => ({ tab, age: input.ages(tab) })),
    omitted: 0,
  }));
  const render = (withTimes: boolean, shorten = false): string =>
    JSON.stringify({
      window: input.windowName,
      groups: blocks.map((b) => ({
        group: b.group.group,
        active: b.group.active,
        tabs: b.rows.map((r) => tabJson(r, withTimes, shorten, input.thisChatId)),
        omitted: b.omitted || undefined,
      })),
    });

  const full = render(true);
  if (full.length <= max) return full;
  let text = render(false);

  const droppable = (r: Row): boolean => !r.tab.visible && r.tab.id !== input.thisChatId;
  /** The last droppable tab of the group with the most tabs (a group without one is skipped). */
  const victim = (): { block: Block; at: number } | undefined => {
    for (const block of [...blocks].sort((a, b) => b.rows.length - a.rows.length)) {
      for (let at = block.rows.length - 1; at >= 0; at--) {
        if (droppable(block.rows[at]!)) return { block, at };
      }
    }
    return undefined;
  };

  while (text.length > max) {
    // Drop tabs one at a time until their size covers the excess, then measure again (omitted counts add a little).
    let freed = 0;
    const excess = text.length - max;
    while (freed < excess) {
      const v = victim();
      if (v === undefined) break;
      const [row] = v.block.rows.splice(v.at, 1);
      v.block.omitted += 1;
      freed += JSON.stringify(tabJson(row!, false, false, input.thisChatId)).length + 1;
    }
    if (freed === 0) break;
    text = render(false);
  }
  return text.length > max ? render(false, true) : text;
}

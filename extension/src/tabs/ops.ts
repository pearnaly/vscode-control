import * as vscode from 'vscode';
import type { Direction } from '../layout';
import { createSerial } from './queue';
import { placeInPart, reorderPlan } from './reorderPlan';
import type { TabRegistry } from './tabRegistry';

const FOCUS_GROUP_COMMANDS = [
  'workbench.action.focusFirstEditorGroup',
  'workbench.action.focusSecondEditorGroup',
  'workbench.action.focusThirdEditorGroup',
  'workbench.action.focusFourthEditorGroup',
  'workbench.action.focusFifthEditorGroup',
  'workbench.action.focusSixthEditorGroup',
  'workbench.action.focusSeventhEditorGroup',
  'workbench.action.focusEighthEditorGroup',
];
const NEW_GROUP_COMMANDS: Record<Direction, string> = {
  left: 'workbench.action.newGroupLeft',
  right: 'workbench.action.newGroupRight',
  above: 'workbench.action.newGroupAbove',
  below: 'workbench.action.newGroupBelow',
};

/**
 * Layout operations steer VS Code's focus, so they run one at a time. Everything that depends on the layout
 * (references, groups, the chat's group, placement) is resolved inside `fn`, so a call sees what the calls queued
 * before it did. A call whose caller has gone by its turn (the bridge timed out) is not started.
 */
export const serial = createSerial();

/**
 * The open groups in VS Code's grid order. tabGroups.all is in creation order (a group created between two others
 * comes last), while viewColumn is the grid position the tools number groups by.
 */
export function groupsInGridOrder(): vscode.TabGroup[] {
  return [...vscode.window.tabGroups.all].sort((a, b) => a.viewColumn - b.viewColumn);
}

export function groupAt(column: number): vscode.TabGroup {
  const group = vscode.window.tabGroups.all.find((g) => g.viewColumn === column);
  if (group === undefined) throw new Error(`there is no group ${column}`);
  return group;
}

const isOpen = (tab: vscode.Tab): boolean => vscode.window.tabGroups.all.includes(tab.group) && tab.group.tabs.includes(tab);
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));
/** A label in quotes, escaped: on Linux and macOS a file name can contain quotes and even a newline. */
const label = (tab: vscode.Tab): string => JSON.stringify(tab.label);
/** Labels in quotes (escaped like `label`), comma-separated. */
export const quoted = (labels: readonly string[]): string => labels.map((l) => JSON.stringify(l)).join(', ');

/**
 * Groups 1-8 have a focus command each, the last group in grid order has its own (focusLastEditorGroup); a group in
 * between cannot be focused.
 */
function canFocus(group: vscode.TabGroup): boolean {
  const ordered = groupsInGridOrder();
  return group.viewColumn <= FOCUS_GROUP_COMMANDS.length || ordered[ordered.length - 1] === group;
}

/**
 * Throws, before anything changes, when activateTab could not bring one of these tabs to the front: file tabs work
 * in any group, other tabs (chats, diffs, terminals …) only in a group that can be focused.
 */
export function assertCanActivate(tabs: readonly vscode.Tab[]): void {
  const stuck = tabs.find((t) => !(t.input instanceof vscode.TabInputText) && !canFocus(t.group));
  if (stuck !== undefined) {
    throw new Error(
      `${label(stuck)} is in group ${stuck.group.viewColumn}: tabs other than plain files can be handled only in groups 1-8 and the last group`,
    );
  }
}

/** Focuses a group. The focusNth commands create a group when it is missing, so callers pass existing groups only. */
export async function focusGroup(group: vscode.TabGroup): Promise<void> {
  if (!vscode.window.tabGroups.all.includes(group)) throw new Error(`group ${group.viewColumn} is no longer open`);
  const command = FOCUS_GROUP_COMMANDS[group.viewColumn - 1];
  if (command !== undefined) {
    await vscode.commands.executeCommand(command);
  } else if (canFocus(group)) {
    await vscode.commands.executeCommand('workbench.action.focusLastEditorGroup');
  } else {
    throw new Error(`group ${group.viewColumn} cannot be focused (only groups 1-8 and the last group can)`);
  }
}

/**
 * Brings a tab to the front of its group and focuses it; throws when it is not the active tab afterwards. Every
 * activation resets the group's multi-selection to this tab, which moveActiveEditor relies on (it moves the
 * selection); this holds for a tab that is already the active tab of the active group too.
 */
export async function activateTab(tab: vscode.Tab): Promise<void> {
  if (!isOpen(tab)) throw new Error(`${label(tab)} is no longer open`);
  const group = tab.group;
  const inFront = (): boolean => vscode.window.tabGroups.activeTabGroup.activeTab === tab;
  const byPosition = async (): Promise<void> => {
    await focusGroup(group);
    await vscode.commands.executeCommand('workbench.action.openEditorAtIndex', group.tabs.indexOf(tab));
  };
  if (tab.input instanceof vscode.TabInputText) {
    try {
      await vscode.window.showTextDocument(tab.input.uri, {
        viewColumn: group.viewColumn,
        preserveFocus: false,
        preview: tab.isPreview,
      });
    } catch (e) {
      // VS Code cannot load the document (e.g. a file over 50 MB, or one deleted since), but its tab can still be
      // brought to the front by position, in a group that can be focused.
      if (!isOpen(tab) || !canFocus(group)) throw e;
      await byPosition();
    }
  } else {
    await byPosition();
  }
  if (!inFront()) throw new Error(`could not bring ${label(tab)} to the front`);
}

/**
 * Runs `fn`, then gives focus back to the tab that was active before (normally the Claude chat), but only when the
 * operation moved it: restoring focuses the editor area, which would take the keyboard focus from a chat in the side
 * bar or a terminal. `restore` can veto that from `fn`'s result (open_chat: the opened chat is in the chat's own
 * group, where restoring would hide it again); after a failure focus is always given back. Quiet: neither the
 * operation's activations nor the final restore count as "last used".
 */
export function withFocusRestored<T>(
  registry: TabRegistry,
  fn: () => Promise<T>,
  restore: (result: T) => boolean = () => true,
): Promise<T> {
  return registry.quietly(async () => {
    const beforeGroup = vscode.window.tabGroups.activeTabGroup;
    const before = beforeGroup.activeTab;
    let giveBack = true;
    try {
      const result = await fn();
      giveBack = restore(result);
      return result;
    } finally {
      const moved = vscode.window.tabGroups.activeTabGroup !== beforeGroup || beforeGroup.activeTab !== before;
      // The same Tab object if it is still open, else the copy it was moved to (a move to another group gives the
      // tab a new object), followed across several moves. Nothing when it was closed: never by key, so focus never
      // lands in another copy of the file or another chat of the same name.
      const again = giveBack && moved && before !== undefined ? registry.liveCopy(before) : undefined;
      if (again !== undefined) await activateTab(again).catch(() => undefined);
    }
  });
}

/** Creates an empty group on `direction` of `of` and returns it (it becomes the active group). */
export async function createGroup(direction: Direction, of: vscode.TabGroup): Promise<vscode.TabGroup> {
  await focusGroup(of);
  if (vscode.window.tabGroups.activeTabGroup !== of) throw new Error(`could not focus group ${of.viewColumn}`);
  const before = [...vscode.window.tabGroups.all];
  await vscode.commands.executeCommand(NEW_GROUP_COMMANDS[direction]);
  const created = vscode.window.tabGroups.activeTabGroup;
  if (before.includes(created)) throw new Error(`VS Code did not create a new group ${direction} of group ${of.viewColumn}`);
  return created;
}

/** Closes a group this operation created if it is still empty, after a failure. Best effort: never throws. */
export async function discardIfEmpty(group: vscode.TabGroup): Promise<void> {
  try {
    if (vscode.window.tabGroups.all.includes(group) && group.tabs.length === 0) {
      await vscode.window.tabGroups.close(group, true);
    }
  } catch {
    // the caller reports the error that made the operation fail
  }
}

/** Moves the tab to `position` (1-based) of its group; throws when it is not there afterwards. */
async function moveWithinGroup(tab: vscode.Tab, position: number): Promise<void> {
  if (isOpen(tab) && tab.group.tabs.indexOf(tab) === position - 1) return;
  await activateTab(tab);
  // activateTab reset the selection to this tab, and moveActiveEditor moves the selection: only this tab moves.
  await vscode.commands.executeCommand('moveActiveEditor', { to: 'position', by: 'tab', value: position });
  if (tab.group.tabs.indexOf(tab) !== position - 1) throw new Error(`VS Code did not move ${label(tab)} to position ${position}`);
}

/**
 * Moves the tab into `target` and returns the moved tab: a new Tab object (its id includes the group), which is
 * the target's active tab. Throws when VS Code did not move it (a refused move shows VS Code's own message).
 */
async function moveToGroup(registry: TabRegistry, tab: vscode.Tab, target: vscode.TabGroup): Promise<vscode.Tab> {
  if (!vscode.window.tabGroups.all.includes(target)) throw new Error('the target group is no longer open');
  const key = registry.keyOf(tab);
  await activateTab(tab);
  // activateTab reset the selection to this tab, and moveActiveEditor moves the selection: only this tab moves.
  await vscode.commands.executeCommand('moveActiveEditor', { to: 'position', by: 'group', value: target.viewColumn });
  const moved = target.activeTab;
  if (isOpen(tab) || moved === undefined || registry.keyOf(moved) !== key) {
    throw new Error(`VS Code did not move ${label(tab)} to group ${target.viewColumn}`);
  }
  return moved;
}

export interface MoveResult {
  /** Labels of the tabs moved in from other groups. */
  moved: string[];
  /** Tabs that were in the target group already (positioned like the others when an index is given). */
  alreadyThere: number;
  /** Positioned at the nearest place within their own part (pinned tabs stay in front). */
  clamped: string[];
}

/**
 * Moves tabs into `target`, optionally from 1-based position `index` on, keeping their order. Moving one tab
 * leaves the Tab objects of the others valid, so each tab is used by object. Throws with the progress so far.
 */
export async function moveTabsTo(
  registry: TabRegistry,
  tabs: readonly vscode.Tab[],
  target: vscode.TabGroup,
  index: number | undefined,
): Promise<MoveResult> {
  const result: MoveResult = { moved: [], alreadyThere: 0, clamped: [] };
  let next = index;
  for (const tab of tabs) {
    try {
      if (!isOpen(tab)) throw new Error(`${label(tab)} is no longer open`);
      let placed = tab;
      if (tab.group === target) result.alreadyThere++;
      else {
        placed = await moveToGroup(registry, tab, target);
        result.moved.push(tab.label);
      }
      if (next !== undefined) {
        const pinnedCount = target.tabs.filter((t) => t.isPinned).length;
        const place = placeInPart(next, placed.isPinned, pinnedCount, target.tabs.length);
        if (place.clamped) result.clamped.push(tab.label);
        await moveWithinGroup(placed, place.position);
        next = place.next;
      }
    } catch (e) {
      const done = [
        result.moved.length > 0 ? quoted(result.moved) : '',
        result.alreadyThere > 0 ? `${result.alreadyThere} already there` : '',
      ].filter(Boolean);
      throw new Error(`moved ${result.moved.length} of ${tabs.length}${done.length > 0 ? ` (${done.join('; ')})` : ''}: ${message(e)}`);
    }
  }
  return result;
}

/**
 * Puts `wanted` first in `group` (within the pinned and unpinned parts). Returns the number of moves made. Tabs
 * are taken by id: a move within a group keeps the Tab object (and so its id).
 */
export async function reorderGroup(registry: TabRegistry, group: vscode.TabGroup, wanted: readonly vscode.Tab[]): Promise<number> {
  const byId = new Map(group.tabs.map((t) => [registry.idOf(t), t] as const));
  const plan = reorderPlan(
    group.tabs.map((t) => ({ id: registry.idOf(t), pinned: t.isPinned })),
    wanted.map((t) => registry.idOf(t)),
  );
  const steps = plan.flatMap((s) => {
    const tab = byId.get(s.id);
    return tab === undefined ? [] : [{ tab, position: s.position }];
  });
  assertCanActivate(steps.map((s) => s.tab));
  for (const [done, step] of steps.entries()) {
    try {
      if (!isOpen(step.tab) || step.tab.group !== group) throw new Error(`${label(step.tab)} is no longer in this group`);
      await moveWithinGroup(step.tab, step.position);
    } catch (e) {
      throw new Error(`reorder stopped after ${done} of ${steps.length} moves: ${message(e)}`);
    }
  }
  return steps.length;
}

/** Pins or unpins tabs. Returns how many changed; throws with the progress so far. */
export async function pinTabs(tabs: readonly vscode.Tab[], pinned: boolean): Promise<number> {
  const todo = tabs.filter((t) => t.isPinned !== pinned);
  for (const [done, tab] of todo.entries()) {
    try {
      await activateTab(tab);
      await vscode.commands.executeCommand(pinned ? 'workbench.action.pinEditor' : 'workbench.action.unpinEditor');
      // The Tab object survives pinning (it only moves within its group).
      if (tab.isPinned !== pinned) throw new Error(`VS Code did not ${pinned ? 'pin' : 'unpin'} ${label(tab)}`);
    } catch (e) {
      throw new Error(`${pinned ? 'pinned' : 'unpinned'} ${done} of ${todo.length}: ${message(e)}`);
    }
  }
  return todo.length;
}

/**
 * Closes tabs, then groups. Returns the labels of requested tabs that are still open (closing was cancelled, e.g.
 * at a save prompt) — judged by Tab object: VS Code keeps the objects of tabs it did not close.
 */
export async function closeTabsAndGroups(tabs: readonly vscode.Tab[], groups: readonly vscode.TabGroup[]): Promise<string[]> {
  const requested = [...new Set([...tabs, ...groups.flatMap((g) => [...g.tabs])])];
  if (tabs.length > 0) await vscode.window.tabGroups.close([...tabs], true);
  const liveGroups = groups.filter((g) => vscode.window.tabGroups.all.includes(g));
  if (liveGroups.length > 0) await vscode.window.tabGroups.close(liveGroups, true);
  return requested.filter(isOpen).map((t) => t.label);
}

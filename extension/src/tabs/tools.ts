import * as vscode from 'vscode';
import type { CloseTabsArgs, MoveTabsArgs, PinTabsArgs, ReorderTabsArgs } from '../../../shared/protocol';
import type { Direction } from '../layout';
import { windowName } from '../windowInfo';
import { DEFAULT_MAX_CHARS, describeLayout } from './describe';
import {
  assertCanActivate,
  closeTabsAndGroups,
  createGroup,
  discardIfEmpty,
  groupAt,
  moveTabsTo,
  pinTabs,
  quoted,
  reorderGroup,
  serial,
  withFocusRestored,
} from './ops';
import { resolveRefs } from './refs';
import type { TabRegistry } from './tabRegistry';

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Where move_tabs goes, resolved inside the queue. */
type MovePlan =
  | { tabs: vscode.Tab[]; group: vscode.TabGroup }
  | { tabs: vscode.Tab[]; newGroup: Direction; of: vscode.TabGroup };

/** The five tab tools. Each answers with a summary line and the updated layout. */
export class TabTools {
  constructor(private readonly registry: TabRegistry) {}

  list(maxChars: number = DEFAULT_MAX_CHARS): string {
    const groups = this.registry.snapshot();
    return describeLayout({
      windowName: windowName(),
      groups,
      ages: (tab) => this.registry.ageView(tab),
      thisChatId: this.registry.thisChat()?.id,
      maxChars,
    });
  }

  private resolve(refs: readonly string[], single: boolean, inGroup?: number): vscode.Tab[] {
    const result = resolveRefs(refs, this.registry.snapshot(), single, inGroup);
    if (!result.ok) throw new Error(result.error);
    // In the same tick as the snapshot: every id in it belongs to an open tab.
    return result.tabs.map((t) => this.registry.findById(t.id)!);
  }

  /**
   * The summary plus the layout, which gets what is left of the budget so the whole answer stays within it. Also
   * used by open_chat.
   */
  answer(summary: string): string {
    return `${summary}\n${this.list(Math.max(2000, DEFAULT_MAX_CHARS - summary.length - 1))}`;
  }

  /**
   * Runs an operation in the queue. `prepare` resolves references and groups against the layout as it is when the
   * call's turn comes (after the calls queued before it) and throws before anything changes. `op` runs with focus
   * restored and quietly (see withFocusRestored); its summary or failure gets the layout appended. When `signal`
   * has fired by the call's turn (the caller stopped waiting), neither runs.
   */
  private run<P>(prepare: () => P, op: (prepared: P) => Promise<string>, signal: AbortSignal | undefined): Promise<string> {
    return serial(async () => {
      const prepared = prepare();
      try {
        return this.answer(await withFocusRestored(this.registry, () => op(prepared)));
      } catch (e) {
        throw new Error(this.answer(message(e)));
      }
    }, signal);
  }

  move(args: MoveTabsArgs, signal?: AbortSignal): Promise<string> {
    const to = args.to;
    return this.run(
      (): MovePlan => {
        const tabs = this.resolve(args.tabs, true);
        if ('group' in to) {
          const group = groupAt(to.group);
          // A tab already in the target is activated only to position it.
          assertCanActivate(tabs.filter((t) => t.group !== group || args.index !== undefined));
          return { tabs, group };
        }
        assertCanActivate(tabs);
        const chat = this.registry.thisChat();
        const of =
          to.of !== undefined
            ? groupAt(to.of)
            : chat !== undefined
              ? groupAt(chat.group)
              : vscode.window.tabGroups.activeTabGroup;
        return { tabs, newGroup: to.newGroup, of };
      },
      async (plan) => {
        let target: vscode.TabGroup;
        let where: string;
        let created: vscode.TabGroup | undefined;
        try {
          if ('newGroup' in plan) {
            // Read before the new group exists: a group created left or above renumbers the groups after it.
            where = `a new group ${plan.newGroup} of group ${plan.of.viewColumn}`;
            created = await createGroup(plan.newGroup, plan.of);
            target = created;
          } else {
            target = plan.group;
            where = `group ${target.viewColumn}`;
          }
          const startedAs = target.viewColumn;
          const r = await moveTabsTo(this.registry, plan.tabs, target, args.index);
          // Read at the end, like the layout below: moving the last tab out of a group closes it and renumbers the
          // groups after it.
          const now = created !== undefined || target.viewColumn !== startedAs ? ` (now group ${target.viewColumn})` : '';
          const notes = [
            r.alreadyThere > 0 ? ` ${r.alreadyThere} already there.` : '',
            r.clamped.length > 0 ? ` Kept within the pinned/unpinned part: ${quoted(r.clamped)}.` : '',
          ].join('');
          return `Moved ${plural(r.moved.length, 'tab')} to ${where}${now}.${notes}`;
        } catch (e) {
          if (created !== undefined) await discardIfEmpty(created);
          throw e;
        }
      },
      signal,
    );
  }

  reorder(args: ReorderTabsArgs, signal?: AbortSignal): Promise<string> {
    return this.run(
      () => {
        const group = groupAt(args.group);
        const tabs = this.resolve(args.order, true, args.group);
        const stray = tabs.find((t) => t.group !== group);
        if (stray !== undefined) throw new Error(`${JSON.stringify(stray.label)} is not in group ${args.group}`);
        return { group, tabs };
      },
      async ({ group, tabs }) => {
        const moves = await reorderGroup(this.registry, group, tabs);
        return moves === 0 ? `Group ${args.group} was already in that order.` : `Reordered group ${args.group}.`;
      },
      signal,
    );
  }

  close(args: CloseTabsArgs, signal?: AbortSignal): Promise<string> {
    return this.run(
      () => {
        const tabs = this.resolve(args.tabs ?? [], false);
        const numbers = [...new Set(args.groups ?? [])];
        const groups = numbers.map(groupAt);
        // Closing a group would take the session's chat along: only when the caller names it. Both guesses count:
        // the visible chat used last (thisChat) and the chat used last even when it is hidden behind another tab.
        const listed = new Set(tabs.map((t) => this.registry.idOf(t)));
        for (const chat of [this.registry.thisChat(), this.registry.lastUsedChat()]) {
          if (chat !== undefined && numbers.includes(chat.group) && !listed.has(chat.id)) {
            throw new Error(
              `group ${chat.group} holds this chat (${chat.id}); list ${chat.id} in tabs to close it too, or close the other tabs of that group`,
            );
          }
        }
        return { tabs, groups };
      },
      async ({ tabs, groups }) => {
        const kept = await closeTabsAndGroups(tabs, groups);
        const what = [tabs.length > 0 ? plural(tabs.length, 'tab') : '', groups.length > 0 ? plural(groups.length, 'group') : '']
          .filter(Boolean)
          .join(' and ');
        return kept.length === 0
          ? `Closed ${what}.`
          : `Closed ${what} except ${plural(kept.length, 'tab')}: closing was cancelled for: ${quoted(kept)}.`;
      },
      signal,
    );
  }

  pin(args: PinTabsArgs, signal?: AbortSignal): Promise<string> {
    return this.run(
      () => {
        const tabs = this.resolve(args.tabs, false);
        assertCanActivate(tabs.filter((t) => t.isPinned !== args.pinned));
        return tabs;
      },
      async (tabs) => {
        const changed = await pinTabs(tabs, args.pinned);
        const state = args.pinned ? 'pinned' : 'unpinned';
        const same = tabs.length - changed;
        return `${args.pinned ? 'Pinned' : 'Unpinned'} ${plural(changed, 'tab')}${same > 0 ? ` (${same} already ${state})` : ''}.`;
      },
      signal,
    );
  }
}

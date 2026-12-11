import * as vscode from 'vscode';
import type { OpenChatArgs } from '../../../shared/protocol';
import { resolveTarget } from '../layout';
import { chatTabHasFocus, currentLayout, isClaudeChatTab } from '../placement';
import { activateTab, createGroup, discardIfEmpty, groupAt, serial, withFocusRestored } from '../tabs/ops';
import type { TabRegistry } from '../tabs/tabRegistry';
import type { TabTools } from '../tabs/tools';
import { workspaceFolderPaths } from '../windowInfo';
import { claudeConfigDir, resolveSession, transcriptDirs } from './sessionFiles';
import { quotedTitle, type SessionInfo } from './sessions';

/**
 * Claude Code's command that opens a chat in an editor tab. Its arguments are not a public interface (checked in
 * Claude Code 2.1.341 to 2.1.345): sessionId?, initialPrompt?, viewColumn?, sessionGroupId?, fullEditor?, options?.
 * The check after the call turns a changed interface into a clear error.
 */
export const OPEN_CHAT_COMMAND = 'claude-vscode.editor.open';
/** Opens an editor tab and leaves the user's preferred chat location alone (without options Claude Code sets it to "panel"). */
const OPEN_OPTIONS = { programmatic: 'pin-to-panel' } as const;
/** How long to wait for the chat tab: Claude Code creates it, but its tab reaches tabGroups after the command returns. */
const CHECK_TIMEOUT_MS = 5000;
/** How long to wait for VS Code to make a new chat tab the active tab, after the tab has shown up in tabGroups. */
const SETTLE_TIMEOUT_MS = 2000;
/**
 * How long a new chat may still take the focus after it was given back: VS Code focuses a webview once its page has
 * loaded, which after a window start came ~0.35 s after the restore (live test, VS Code 1.147).
 */
const FOCUS_GUARD_MS = 3000;
/**
 * Reopening can take several steps: for a restored tab it has not loaded yet, Claude Code focuses the tab's group,
 * selects the tab, polls up to 1 s for it to become active, and opens a new tab if that fails (Claude Code 2.1.341).
 * So a reopen is judged only once the tabs have not changed for this long, and at the latest after REOPEN_MAX_MS.
 */
const REOPEN_QUIET_MS = 1500;
const REOPEN_MAX_MS = 6000;

const NOT_OPENED =
  'Claude Code did not open the chat (its command may have changed in an update; the link vscode://anthropic.claude-code/open?prompt=<text> is the known alternative).';

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const allTabs = (): vscode.Tab[] => vscode.window.tabGroups.all.flatMap((g) => g.tabs);

/** What the command did: a chat tab that did not exist before; an existing chat brought to the front; nothing seen. */
type Outcome = { kind: 'created'; tab: vscode.Tab } | { kind: 'revealed'; tab: vscode.Tab } | { kind: 'unchanged' };

/**
 * probe's first defined value, checked now and on every tab change; after `timeoutMs` whatever probe gives then.
 * A probe that throws ends the wait with undefined: this runs inside the layout queue, which must never hang.
 */
function waitForTabs<T>(probe: () => T | undefined, timeoutMs: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    let done = false;
    const subscriptions: vscode.Disposable[] = [];
    const finish = (value: T | undefined): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      for (const s of subscriptions) s.dispose();
      resolve(value);
    };
    const check = (): void => {
      try {
        const value = probe();
        if (value !== undefined) finish(value);
      } catch {
        finish(undefined);
      }
    };
    const timer = setTimeout(() => {
      try {
        finish(probe());
      } catch {
        finish(undefined);
      }
    }, timeoutMs);
    subscriptions.push(vscode.window.tabGroups.onDidChangeTabs(check), vscode.window.tabGroups.onDidChangeTabGroups(check));
    check();
  });
}

/** Resolves once no tab or group has changed for `quietMs`, or after `maxMs` at the latest. */
function tabsQuiet(quietMs: number, maxMs: number): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const subscriptions: vscode.Disposable[] = [];
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const finish = (): void => {
      if (done) return;
      done = true;
      clearTimeout(quiet);
      clearTimeout(max);
      for (const s of subscriptions) s.dispose();
      resolve();
    };
    const restart = (): void => {
      clearTimeout(quiet);
      quiet = setTimeout(finish, quietMs);
    };
    const max = setTimeout(finish, maxMs);
    subscriptions.push(vscode.window.tabGroups.onDidChangeTabs(restart), vscode.window.tabGroups.onDidChangeTabGroups(restart));
    restart();
  });
}

/** Watches for a late focus grab by `opened` (see FOCUS_GUARD_MS) and gives the focus back to `back` once more. */
async function guardFocus(registry: TabRegistry, opened: vscode.Tab, back: vscode.Tab): Promise<void> {
  const grabbed = await waitForTabs(
    () => (vscode.window.tabGroups.activeTabGroup.activeTab === opened ? true : undefined),
    FOCUS_GUARD_MS,
  );
  if (grabbed === undefined) return;
  const again = registry.liveCopy(back);
  if (again !== undefined) await activateTab(again).catch(() => undefined);
}

/**
 * A chat tab that did not exist before the command; else, when reopening, a chat that the command brought to the
 * front of the active group (an already open conversation is revealed where it is). Compared with the active group
 * and tab right before the command.
 */
function outcomeOf(
  chatsBefore: ReadonlySet<vscode.Tab>,
  groupBefore: vscode.TabGroup,
  tabBefore: vscode.Tab | undefined,
  reopening: boolean,
): Outcome | undefined {
  const created = allTabs().find((t) => isClaudeChatTab(t) && !chatsBefore.has(t));
  if (created !== undefined) return { kind: 'created', tab: created };
  if (!reopening) return undefined;
  const group = vscode.window.tabGroups.activeTabGroup;
  const tab = group.activeTab;
  if (tab !== undefined && isClaudeChatTab(tab) && (group !== groupBefore || tab !== tabBefore)) {
    return { kind: 'revealed', tab };
  }
  return undefined;
}

function summary(outcome: Outcome, session: SessionInfo | undefined, prompt: string | undefined, registry: TabRegistry): string {
  const name =
    session === undefined ? '' : session.title !== undefined ? quotedTitle(session.title) : `session ${session.id}`;
  const notApplied =
    prompt !== undefined
      ? " The prompt was not pre-filled: Claude Code leaves an open chat's input alone (it shows the user a notice)."
      : '';
  if (outcome.kind === 'created') {
    const where = `(${registry.idOf(outcome.tab)}) in group ${outcome.tab.group.viewColumn}`;
    const filled = prompt !== undefined ? ' with the prompt pre-filled (not sent: the user presses Enter)' : '';
    return session === undefined ? `Opened a new chat ${where}${filled}.` : `Reopened ${name} ${where}${filled}.`;
  }
  if (outcome.kind === 'revealed') {
    return `Already open: ${name}; brought its tab (${registry.idOf(outcome.tab)}) to the front in group ${outcome.tab.group.viewColumn}, where it stays.${notApplied}`;
  }
  return `Claude Code opened no tab for ${name}: it is probably already in front or shown in the Claude side bar (or Claude Code's command did nothing).${notApplied}`;
}

/**
 * open_chat: a new Claude Code chat (prompt pre-filled, never sent) or an earlier conversation again, placed like
 * open_file. Answers with a summary line and the layout. `signal`: the caller stopped waiting; a call still queued
 * then is not started.
 */
export async function openChat(
  args: OpenChatArgs,
  registry: TabRegistry,
  tabs: TabTools,
  signal?: AbortSignal,
): Promise<string> {
  const prompt = args.prompt !== undefined && args.prompt !== '' ? args.prompt : undefined;
  const focus = args.focus ?? false;
  // Before the queue, and before anything changes: an unknown or ambiguous session opens nothing.
  let session: SessionInfo | undefined;
  if (args.session !== undefined) {
    const found = await resolveSession(args.session, transcriptDirs(workspaceFolderPaths(), claudeConfigDir()));
    if (!found.ok) throw new Error(found.error);
    session = found.session;
  }

  return serial(
    () =>
      registry.quietly(async () => {
        // The same chat heuristic as list_tabs' thisChat, so "beside" and new-* are relative to the same chat.
        const target = resolveTarget(args.group ?? 'beside', currentLayout(), registry.thisChat()?.group ?? null);
        const chatGroup = vscode.window.tabGroups.activeTabGroup;
        // The chat that has the focus when keepChat is true; guardFocus gives the focus back to it.
        const chatTab = chatGroup.activeTab;
        // As in open_file: only a chat that is an editor tab and has the focus gets it back. Restoring would take the
        // focus from a chat in the side bar or a terminal (the new chat tab takes it either way).
        const keepChat = !focus && chatTabHasFocus();
        const made: { group?: vscode.TabGroup } = {};

        const open = async (): Promise<Outcome> => {
          let column: vscode.ViewColumn;
          if (target.kind === 'new') {
            const reference = target.of !== undefined ? groupAt(target.of) : vscode.window.tabGroups.activeTabGroup;
            made.group = await createGroup(target.direction, reference);
            column = made.group.viewColumn;
          } else {
            // groupAt throws for a group number that does not exist; passing it on would make VS Code open a new group.
            column =
              target.kind === 'column'
                ? groupAt(target.column).viewColumn
                : target.kind === 'active'
                  ? vscode.ViewColumn.Active
                  : vscode.ViewColumn.Beside;
          }
          const chatsBefore = new Set(allTabs().filter(isClaudeChatTab));
          const groupBefore = vscode.window.tabGroups.activeTabGroup;
          const tabBefore = groupBefore.activeTab;
          try {
            await vscode.commands.executeCommand(OPEN_CHAT_COMMAND, session?.id, prompt, column, undefined, undefined, OPEN_OPTIONS);
          } catch (e) {
            throw new Error(`Claude Code could not open the chat (is its extension installed and enabled?): ${message(e)}`);
          }
          const reopening = session !== undefined;
          const probe = (): Outcome | undefined => outcomeOf(chatsBefore, groupBefore, tabBefore, reopening);
          let seen = await waitForTabs(probe, CHECK_TIMEOUT_MS);
          if (seen !== undefined && reopening) {
            // The first change may be an intermediate step (see REOPEN_QUIET_MS): judge the settled state instead.
            await tabsQuiet(REOPEN_QUIET_MS, REOPEN_MAX_MS);
            seen = probe();
          }
          if (seen?.kind === 'created') {
            // The new tab reaches tabGroups before VS Code makes it the active tab (live test, VS Code 1.147). Wait for
            // that, so the focus restore and the quiet period (no "last used") come after it, not before.
            const tab = seen.tab;
            await waitForTabs(() => (vscode.window.tabGroups.activeTabGroup.activeTab === tab ? true : undefined), SETTLE_TIMEOUT_MS);
          }
          return seen ?? { kind: 'unchanged' };
        };

        try {
          // Not restored when the opened chat is in the chat's own group: restoring would hide it again.
          const outcome = await (keepChat
            ? withFocusRestored(registry, open, (o) => o.kind === 'unchanged' || o.tab.group !== chatGroup)
            : open());
          // A group created for a conversation that turned out to be open elsewhere stays empty. Closed before the
          // focus guard below, so it does not stay visible for its 3 s.
          if (made.group !== undefined) await discardIfEmpty(made.group);
          // Only where the focus was given back: the opened chat is in another group than the chat that had it.
          if (keepChat && outcome.kind !== 'unchanged' && outcome.tab.group !== chatGroup && chatTab !== undefined) {
            await guardFocus(registry, outcome.tab, chatTab);
          }
          // A conversation held by the Claude side bar is revealed there (no tab changes), which can take the keyboard
          // focus: give it back to the chat tab that had it.
          if (keepChat && outcome.kind === 'unchanged' && chatTab !== undefined) {
            const again = registry.liveCopy(chatTab);
            if (again !== undefined) await activateTab(again).catch(() => undefined);
          }
          // Only a tab this call created counts as opened by Claude, not one the user already had open.
          if (outcome.kind === 'created') registry.markOpenedByClaude(outcome.tab);
          if (outcome.kind === 'unchanged' && session === undefined) throw new Error(NOT_OPENED);
          if (focus && outcome.kind !== 'unchanged') {
            if (vscode.window.tabGroups.activeTabGroup.activeTab !== outcome.tab) await activateTab(outcome.tab).catch(() => undefined);
            // The user types into this chat next, which VS Code does not report: count it as used, so thisChat follows.
            registry.markUsed(outcome.tab);
          }
          return tabs.answer(summary(outcome, session, prompt, registry));
        } catch (e) {
          if (made.group !== undefined) await discardIfEmpty(made.group);
          throw new Error(tabs.answer(message(e)));
        }
      }),
    signal,
  );
}

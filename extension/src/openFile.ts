import { open } from 'node:fs/promises';
import * as vscode from 'vscode';
import { displayPath } from '../../shared/paths';
import type { OpenFileArgs } from '../../shared/protocol';
import { binaryRefusal, SNIFF_BYTES } from './binaryGuard';
import { formatOpenResult } from './format';
import { assertExists } from './fsCheck';
import { isClaudeChatViewType, resolveTarget, type GroupInfo } from './layout';
import { computeSelection } from './range';
import { createGroup, discardIfEmpty, groupAt, groupsInGridOrder, serial, withFocusRestored } from './tabs/ops';
import type { TabRegistry } from './tabs/tabRegistry';
import { windowName, workspaceFolderPaths } from './windowInfo';

const isClaudeChatTab = (tab: vscode.Tab): boolean =>
  tab.input instanceof vscode.TabInputWebview && isClaudeChatViewType(tab.input.viewType);

/** The groups in grid order, as resolveTarget sees them. */
function currentLayout(): GroupInfo[] {
  return groupsInGridOrder().map((group) => ({
    viewColumn: group.viewColumn,
    isActive: group.isActive,
    tabs: group.tabs.map((tab) => ({ isActive: tab.isActive, isClaudeChat: isClaudeChatTab(tab) })),
  }));
}

/** True when the active tab of the active group is a Claude chat, i.e. a chat that is an editor tab holds the focus. */
function chatTabHasFocus(): boolean {
  const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
  return tab !== undefined && isClaudeChatTab(tab);
}

/** The first SNIFF_BYTES of a file; `truncated` when the file is longer (a cut-off character is then not an error). */
async function readHead(p: string): Promise<{ head: Uint8Array; truncated: boolean }> {
  const handle = await open(p, 'r');
  try {
    const buffer = new Uint8Array(SNIFF_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, SNIFF_BYTES, 0);
    return { head: buffer.subarray(0, bytesRead), truncated: bytesRead === SNIFF_BYTES };
  } finally {
    await handle.close();
  }
}

/** `signal`: the caller stopped waiting; a call still queued then is not started (see tabs/queue.ts). */
export async function openFile(args: OpenFileArgs, registry: TabRegistry, signal?: AbortSignal): Promise<string> {
  await assertExists(args.path, 'file');
  // Before VS Code ever opens it: a binary file opened as text and saved is destroyed (2026-11-20, a PDF).
  const { head, truncated } = await readHead(args.path);
  const refusal = binaryRefusal(args.path, head, truncated);
  if (refusal !== undefined) throw new Error(refusal);

  let doc: vscode.TextDocument;
  try {
    doc = await vscode.workspace.openTextDocument(vscode.Uri.file(args.path));
  } catch (e) {
    throw new Error(`Cannot open ${args.path} as text: ${e instanceof Error ? e.message : String(e)}`);
  }

  const selection = computeSelection(args, doc.lineCount, (line) => doc.lineAt(line).text.length);
  const range =
    selection &&
    new vscode.Range(selection.start.line, selection.start.character, selection.end.line, selection.end.character);
  const focus = args.focus ?? false;

  const show = async (viewColumn: vscode.ViewColumn): Promise<vscode.TextEditor> => {
    const editor = await vscode.window.showTextDocument(doc, {
      viewColumn,
      preserveFocus: !focus,
      preview: args.preview ?? false,
      selection: range,
    });
    if (range) editor.revealRange(range, vscode.TextEditorRevealType.InCenter);
    return editor;
  };

  const sameDoc = (t: vscode.Tab): boolean =>
    t.input instanceof vscode.TabInputText && t.input.uri.toString() === doc.uri.toString();

  // Placement and showing run in the layout queue, quietly (the extension's own activations are no "use"): a call
  // queued behind another sees the group that call created, so parallel calls beside a lone chat share one new
  // group instead of creating one each.
  const viewColumn = await serial(() =>
    registry.quietly(async () => {
      // The same chat heuristic as list_tabs' thisChat, so "beside" and new-* are relative to the same chat; null =
      // no visible chat tab (then "beside" is VS Code's Beside and new-* is relative to the active group, as in
      // move_tabs).
      const target = resolveTarget(args.group ?? 'beside', currentLayout(), registry.thisChat()?.group ?? null);
      const tabsBefore = new Set(vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter(sameDoc));
      let editor: vscode.TextEditor;
      if (target.kind === 'new') {
        const reference = target.of !== undefined ? groupAt(target.of) : vscode.window.tabGroups.activeTabGroup;
        const create = async (): Promise<vscode.TextEditor> => {
          const group = await createGroup(target.direction, reference);
          try {
            return await show(group.viewColumn);
          } catch (e) {
            await discardIfEmpty(group);
            throw e;
          }
        };
        // Creating a group moves focus into it; give it back afterwards unless focus was asked for.
        editor = await (focus ? create() : withFocusRestored(registry, create));
      } else {
        const column =
          target.kind === 'column'
            ? (target.column as vscode.ViewColumn)
            : target.kind === 'active'
              ? vscode.ViewColumn.Active
              : vscode.ViewColumn.Beside;
        // preserveFocus does not hold when the target group's visible editor is a webview (a chat; live test, VS Code
        // 1.147): that group becomes the active one and the keyboard focus leaves the chat's input box without
        // landing in the file. So, unless focus was asked for, a chat that is an editor tab and has the focus gets it
        // back afterwards. withFocusRestored restores only when the active group or tab changed; a chat in the side
        // bar or a terminal is left alone (restoring would activate an editor and pull the focus out of it). Not for
        // the chat's own group either: there the file covers the chat, and restoring would hide the file again.
        const keepChat =
          !focus &&
          column !== vscode.ViewColumn.Active &&
          column !== vscode.window.tabGroups.activeTabGroup.viewColumn &&
          chatTabHasFocus();
        editor = await (keepChat ? withFocusRestored(registry, () => show(column)) : show(column));
      }
      // Only a tab this call created counts as opened by Claude, not one the user already had open. (After a focus
      // restore the chat is the active tab again, but editor.viewColumn still names the group the file went to.)
      const shown = vscode.window.tabGroups.all.find((g) => g.viewColumn === editor.viewColumn)?.tabs.find(sameDoc);
      if (shown !== undefined && !tabsBefore.has(shown)) registry.markOpenedByClaude(shown);
      return editor.viewColumn;
    }),
    signal,
  );

  return formatOpenResult({
    display: displayPath(args.path, workspaceFolderPaths()),
    selection,
    viewColumn,
    windowName: windowName(),
  });
}

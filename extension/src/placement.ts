import * as vscode from 'vscode';
import { isClaudeChatViewType, type GroupInfo } from './layout';
import { groupsInGridOrder } from './tabs/ops';

/** True for a Claude Code chat editor tab. */
export const isClaudeChatTab = (tab: vscode.Tab): boolean =>
  tab.input instanceof vscode.TabInputWebview && isClaudeChatViewType(tab.input.viewType);

/** The groups in grid order, as resolveTarget sees them. */
export function currentLayout(): GroupInfo[] {
  return groupsInGridOrder().map((group) => ({
    viewColumn: group.viewColumn,
    isActive: group.isActive,
    tabs: group.tabs.map((tab) => ({ isActive: tab.isActive, isClaudeChat: isClaudeChatTab(tab) })),
  }));
}

/** True when the active tab of the active group is a Claude chat, i.e. a chat that is an editor tab holds the focus. */
export function chatTabHasFocus(): boolean {
  const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
  return tab !== undefined && isClaudeChatTab(tab);
}

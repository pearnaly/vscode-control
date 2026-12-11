import type { NEW_GROUP_PLACEMENTS, OpenFileArgs } from '../../shared/protocol';

/** View type of the Claude Code chat editor tab (VS Code may prefix it with "mainThreadWebview-"). */
export const CLAUDE_CHAT_VIEW_TYPE = 'claudeVSCodePanel';

export interface TabInfo {
  isActive: boolean;
  isClaudeChat: boolean;
}

export interface GroupInfo {
  viewColumn: number;
  isActive: boolean;
  tabs: TabInfo[];
}

export type Direction = 'left' | 'right' | 'above' | 'below';
export type Target =
  | { kind: 'column'; column: number }
  | { kind: 'active' }
  | { kind: 'beside' }
  | { kind: 'new'; direction: Direction; of: number | undefined };

const NEW_PLACEMENT: Record<(typeof NEW_GROUP_PLACEMENTS)[number], Direction> = {
  'new-left': 'left',
  'new-right': 'right',
  'new-above': 'above',
  'new-below': 'below',
};

/** The `group` argument of open_file; open_chat shares the same schema, so it takes the same values. */
export type GroupArg = NonNullable<OpenFileArgs['group']>;

export function isClaudeChatViewType(viewType: string): boolean {
  return viewType === CLAUDE_CHAT_VIEW_TYPE || viewType.endsWith(`-${CLAUDE_CHAT_VIEW_TYPE}`);
}

/** True when the group's visible tab is a Claude chat, i.e. opening a file there would cover it. */
const showsChat = (g: GroupInfo): boolean => g.tabs.some((t) => t.isActive && t.isClaudeChat);

/** The view column nearest to `chat`; the later one on a tie (view columns follow VS Code's grid order). */
function nearest(columns: readonly number[], chat: number): number | undefined {
  return [...columns].sort((a, b) => Math.abs(a - chat) - Math.abs(b - chat) || b - a)[0];
}

/**
 * Where open_file and open_chat open.
 * - A number: that group. "active": the active group.
 * - "new-left" … "new-below": a new group on that side of the chat's group, else (no visible chat tab) of the
 *   active group (of: undefined).
 * - "beside": the nearest other group not showing a Claude chat; else the nearest other group (a group showing
 *   another chat is reused rather than creating one); only when the chat is alone, a new group right of it.
 *   VS Code's own Beside when there is no visible chat tab.
 *
 * `chat` is the chat's group: open_file and open_chat pass list_tabs' thisChat group, so all three agree on which
 * chat it is. null, or a number that is not a group in `groups`: there is no visible chat tab.
 */
export function resolveTarget(group: GroupArg, groups: readonly GroupInfo[], chat: number | null): Target {
  if (typeof group === 'number') return { kind: 'column', column: group };
  if (group === 'active') return { kind: 'active' };
  const chatColumn = chat !== null && groups.some((g) => g.viewColumn === chat) ? chat : undefined;
  if (group !== 'beside') return { kind: 'new', direction: NEW_PLACEMENT[group], of: chatColumn };
  if (chatColumn === undefined) return { kind: 'beside' };
  const others = groups.filter((g) => g.viewColumn !== chatColumn);
  const free = nearest(others.filter((g) => !showsChat(g)).map((g) => g.viewColumn), chatColumn);
  if (free !== undefined) return { kind: 'column', column: free };
  const any = nearest(others.map((g) => g.viewColumn), chatColumn);
  if (any !== undefined) return { kind: 'column', column: any };
  return { kind: 'new', direction: 'right', of: chatColumn };
}

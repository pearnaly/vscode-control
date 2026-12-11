import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  closeTabsObject,
  listTabsArgs,
  moveTabsArgs,
  openChatArgs,
  openFileObject,
  pinTabsArgs,
  reorderTabsArgs,
  revealArgs,
} from '../../shared/protocol';
import {
  CLOSE_TABS_DESCRIPTION,
  LIST_TABS_DESCRIPTION,
  MOVE_TABS_DESCRIPTION,
  OPEN_CHAT_DESCRIPTION,
  OPEN_FILE_DESCRIPTION,
  PIN_TABS_DESCRIPTION,
  REORDER_TABS_DESCRIPTION,
  REVEAL_DESCRIPTION,
  SERVER_INSTRUCTIONS,
} from './descriptions';
import { handleTool, type HandleDeps } from './handle';

/** The MCP server with all tools. Strict input schemas: unknown keys are rejected, not dropped. */
export function buildServer(deps: HandleDeps): McpServer {
  const server = new McpServer({ name: 'vscode-control', version: '0.4.0' }, { instructions: SERVER_INSTRUCTIONS });
  const tools = [
    ['open_file', 'Open file in VS Code', OPEN_FILE_DESCRIPTION, openFileObject],
    ['reveal_in_explorer', 'Reveal in VS Code Explorer', REVEAL_DESCRIPTION, revealArgs],
    ['list_tabs', 'List VS Code tabs and groups', LIST_TABS_DESCRIPTION, listTabsArgs],
    ['move_tabs', 'Move VS Code tabs', MOVE_TABS_DESCRIPTION, moveTabsArgs],
    ['reorder_tabs', 'Reorder VS Code tabs', REORDER_TABS_DESCRIPTION, reorderTabsArgs],
    ['close_tabs', 'Close VS Code tabs or groups', CLOSE_TABS_DESCRIPTION, closeTabsObject],
    ['pin_tabs', 'Pin or unpin VS Code tabs', PIN_TABS_DESCRIPTION, pinTabsArgs],
    ['open_chat', 'Open a Claude Code chat in VS Code', OPEN_CHAT_DESCRIPTION, openChatArgs],
  ] as const;
  for (const [name, title, description, inputSchema] of tools) {
    server.registerTool(name, { title, description, inputSchema }, (args: unknown) => handleTool(name, args, deps));
  }
  return server;
}

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SERVER_INSTRUCTIONS } from '../../bridge/src/descriptions';
import type { HandleDeps } from '../../bridge/src/handle';
import { buildServer } from '../../bridge/src/mcpServer';
import type { CallRequest } from '../../shared/protocol';

const file = path.resolve(os.tmpdir(), 'a.ts');

async function connect(): Promise<{ client: Client; calls: CallRequest[] }> {
  const calls: CallRequest[] = [];
  const deps: HandleDeps = {
    readWindows: async () => [
      { pid: 7, port: 1007, token: 't'.repeat(64), workspaceFolders: [], windowName: 'w7', lastFocusedAt: 0 },
    ],
    snapshot: async () => ({
      table: new Map([
        [1, { parent: 7, created: 0 }],
        [7, { parent: 0, created: 0 }],
      ]),
      takenAt: Date.now(),
      timed: true,
    }),
    selfPid: 1,
    log: () => undefined,
    cwd: os.tmpdir(),
    callWindow: async (_win, req) => {
      calls.push(req);
      return { ok: true, text: 'done' };
    },
    forgetWindow: async () => undefined,
  };
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await buildServer(deps).connect(serverSide);
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(clientSide);
  return { client, calls };
}

describe('buildServer', () => {
  it('lists all eight tools with their descriptions', async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'close_tabs',
      'list_tabs',
      'move_tabs',
      'open_chat',
      'open_file',
      'pin_tabs',
      'reorder_tabs',
      'reveal_in_explorer',
    ]);
    expect(tools.find((t) => t.name === 'open_file')?.description).toContain('walkthrough');
  });

  it('states the tab policy in the descriptions', async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    const description = (name: string): string => tools.find((t) => t.name === name)?.description ?? '';
    // Anything may be closed, chats included; VS Code's save prompt applies; never the chat Claude runs in.
    expect(description('close_tabs')).toContain('Any tab can be closed, Claude chats included');
    expect(description('close_tabs')).toContain('never close the chat you are running in (thisChat) unless the user asks');
    expect(description('close_tabs')).toContain('VS Code ask the user to save');
    // Ids can change after a move: use the layout in the answer.
    expect(description('list_tabs')).toContain('Ids can change when tabs move; every tab tool answers with the updated layout');
    expect(description('move_tabs')).toContain('Answers with the updated layout');
    // Binary files are refused, and the new placements are described.
    expect(description('open_file')).toContain('binary files are refused');
    expect(description('open_file')).toContain('"new-left"/"new-right"/"new-above"/"new-below"');
    // The fallbacks apply when no chat tab is visible (thisChat), not only when there is none at all.
    expect(description('open_file')).toContain('VS Code\'s own "beside" when there is no visible chat tab');
    expect(description('open_file')).toContain('(of the active group when there is no visible chat tab)');
    expect(description('open_file')).not.toMatch(/no chat tab/);
    // The close guard also covers a hidden chat.
    expect(description('close_tabs')).toContain('(or the chat used last, when it is hidden behind another tab)');
  });

  it('says that a path names every copy for close_tabs and pin_tabs', async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    const tool = (name: string) => tools.find((t) => t.name === name);
    const tabsField = (name: string): string =>
      (tool(name)?.inputSchema.properties as { tabs?: { description?: string } } | undefined)?.tabs?.description ?? '';
    expect(tool('close_tabs')?.description).toContain(
      'A path closes every tab of that file (copies in other groups, its diff); use tab ids to close one copy.',
    );
    expect(tool('pin_tabs')?.description).toContain(
      'A path pins every tab of that file (copies in other groups, its diff); use tab ids to pin one copy.',
    );
    expect(tabsField('close_tabs')).toContain('A path names every tab of that file (copies in other groups, its diff); use tab ids to close one copy only.');
    expect(tabsField('pin_tabs')).toContain('use tab ids to pin or unpin one copy only.');
    expect(tabsField('move_tabs')).not.toContain('every tab of that file');
  });

  it('describes the secret flow with a safe file location and the reveal focus honestly', async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    const open = tools.find((t) => t.name === 'open_file');
    const reveal = tools.find((t) => t.name === 'reveal_in_explorer');
    expect(open?.description).toContain(
      'neither committed nor synced (outside any cloud-synced folder (OneDrive, Dropbox, iCloud…), and gitignored or outside any repository)',
    );
    expect(open?.description).toContain('tell the user not to select the value after typing it');
    expect(reveal?.description).toContain('keyboard focus goes back to the active editor group (normally the chat tab)');
    expect(reveal?.description).toContain('Items hidden by files.exclude are not shown even though the call succeeds.');
    const focus = (reveal?.inputSchema.properties as { focus?: { description?: string } } | undefined)?.focus;
    expect(focus?.description).toContain('keyboard focus goes back to the active editor group (normally the chat tab)');
  });

  it('sends the usage instructions with the handshake', async () => {
    const { client } = await connect();
    expect(client.getInstructions()).toBe(SERVER_INSTRUCTIONS);
    expect(SERVER_INSTRUCTIONS).toContain('open_file');
    expect(SERVER_INSTRUCTIONS).toContain('list_tabs');
    expect(SERVER_INSTRUCTIONS).toContain('Never close the chat you run in');
    expect(SERVER_INSTRUCTIONS).toContain('Claude chats included');
    expect(SERVER_INSTRUCTIONS).toContain('ids change when tabs move');
    expect(SERVER_INSTRUCTIONS).toContain('open_file refuses binary files');
    // Tab operations leave the keyboard focus in the editor area when the chat is in the side bar or a terminal.
    expect(SERVER_INSTRUCTIONS).toContain('If list_tabs shows no thisChat (the chat is not an editor tab), rearrange tabs only on request.');
    expect(SERVER_INSTRUCTIONS).toContain('and on your own when it helps');
    expect(SERVER_INSTRUCTIONS).toContain(
      'or to let the user type a secret into a file that is neither committed nor synced (focus true, placeholder selected; wait for "done"; never reopen it with a selection)',
    );
  });

  it('publishes strict input schemas (additionalProperties: false) for every tool', async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(8);
    for (const tool of tools) {
      expect(tool.inputSchema.additionalProperties, tool.name).toBe(false);
    }
  });

  it('forwards a valid call', async () => {
    const { client, calls } = await connect();
    const r = await client.callTool({ name: 'open_file', arguments: { path: file, line: 2 } });
    expect(r.isError).toBeFalsy();
    expect(calls).toEqual([{ tool: 'open_file', args: { path: file, line: 2 } }]);
  });

  it('forwards the tab tools and applies the cross-field rule of close_tabs', async () => {
    const { client, calls } = await connect();
    expect((await client.callTool({ name: 'list_tabs', arguments: {} })).isError).toBeFalsy();
    const move = { tabs: ['t1', file], to: { newGroup: 'right', of: 2 }, index: 1 };
    expect((await client.callTool({ name: 'move_tabs', arguments: move })).isError).toBeFalsy();
    const close = await client.callTool({ name: 'close_tabs', arguments: {} });
    expect(close.isError).toBe(true);
    expect(JSON.stringify(close.content)).toContain('give tabs and/or groups to close');
    expect(calls).toEqual([
      { tool: 'list_tabs', args: {} },
      { tool: 'move_tabs', args: move },
    ]);
  });

  it('describes open_chat: prompt never sent, tell the user, reopen by id or title, close with close_tabs', async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    const description = tools.find((t) => t.name === 'open_chat')?.description ?? '';
    expect(description).toContain('The prompt is never sent: the user reviews it and presses Enter');
    expect(description).toContain('Always tell the user what you opened and with which prompt.');
    expect(description).toContain('session id');
    expect(description).toContain('lists them with their session ids');
    expect(description).toContain('close it later with close_tabs');
    expect(SERVER_INSTRUCTIONS).toContain('open_chat');
    expect(SERVER_INSTRUCTIONS).toContain('The prompt is only pre-filled, never sent; always tell the user what you opened and with which prompt.');
    expect(SERVER_INSTRUCTIONS).toContain('Close chats with close_tabs; never the chat you run in (thisChat) unless asked.');
    expect(tools.find((t) => t.name === 'list_tabs')?.description).toContain('openedByClaude = opened by open_file or open_chat');
  });

  it('forwards open_chat, also without arguments', async () => {
    const { client, calls } = await connect();
    const args = { prompt: 'Review the parser', group: 'new-right', focus: false };
    expect((await client.callTool({ name: 'open_chat', arguments: args })).isError).toBeFalsy();
    expect((await client.callTool({ name: 'open_chat', arguments: {} })).isError).toBeFalsy();
    expect(calls).toEqual([
      { tool: 'open_chat', args },
      { tool: 'open_chat', args: {} },
    ]);
  });

  it.each([
    ['open_file', { path: file, lines: 3 }],
    ['reveal_in_explorer', { path: file, focused: true }],
    ['move_tabs', { tabs: ['t1'], to: { group: 1 }, extra: 1 }],
    ['open_chat', { prompt: 'x', name: 'My chat' }],
  ])('%s rejects unknown keys instead of dropping them', async (name, args) => {
    const { client, calls } = await connect();
    // Depending on the SDK version a validation failure is an isError result or a rejected call; both count.
    const outcome = await client
      .callTool({ name, arguments: args })
      .then((r) => (r.isError ? 'error' : 'ok'), () => 'error');
    expect(outcome).toBe('error');
    expect(calls).toEqual([]);
  });
});

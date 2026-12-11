import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MAX_PROMPT_CHARS,
  SESSION_ID,
  TAB_ID,
  TOOL_ARGS,
  TOOL_NAMES,
  callRequestSchema,
  callResponseSchema,
  closeTabsArgs,
  closeTabsObject,
  closeTabsShape,
  formatZodError,
  listTabsArgs,
  moveTabsArgs,
  openChatArgs,
  openFileArgs,
  openFileObject,
  openFileShape,
  pinTabsArgs,
  reorderTabsArgs,
  revealArgs,
  windowRecordSchema,
} from '../../shared/protocol';

const file = path.resolve(os.tmpdir(), 'a.ts');

function errorText(input: unknown): string {
  const r = openFileArgs.safeParse(input);
  if (r.success) throw new Error('expected a validation error');
  return formatZodError(r.error);
}

describe('openFileArgs', () => {
  it('accepts a minimal call', () => {
    expect(openFileArgs.safeParse({ path: file }).success).toBe(true);
  });

  it('accepts a full call', () => {
    const r = openFileArgs.safeParse({
      path: file, line: 3, column: 9, endLine: 3, endColumn: 20, group: 2, focus: true, preview: true,
    });
    expect(r.success).toBe(true);
  });

  it.each(['beside', 'active', 1, 9])('accepts group %s', (group) => {
    expect(openFileArgs.safeParse({ path: file, group }).success).toBe(true);
  });

  // 1e21 and 2**53 fail both the safe-integer check and max(9); the message must still appear exactly once.
  it.each([0, 10, 'left', 1.5, 1e21, 2 ** 53])('rejects group %s with one readable message', (group) => {
    expect(errorText({ path: file, group })).toBe(
      'group: must be "beside", "active", "new-left", "new-right", "new-above", "new-below" or an integer 1-9',
    );
  });

  it('rejects a relative path', () => {
    expect(errorText({ path: 'src/a.ts' })).toMatch(/^path: must be an absolute/);
  });

  it('reports an empty path once', () => {
    const text = errorText({ path: '' });
    expect(text).toMatch(/^path: must be an absolute/);
    expect(text).not.toContain(';');
  });

  it('rejects line 0', () => {
    expect(openFileArgs.safeParse({ path: file, line: 0 }).success).toBe(false);
  });

  it('rejects endLine without line', () => {
    expect(errorText({ path: file, endLine: 4 })).toBe('endLine: endLine requires line');
  });

  it('rejects endLine before line', () => {
    expect(errorText({ path: file, line: 5, endLine: 4 })).toBe('endLine: endLine must be >= line');
  });

  it('rejects endColumn before column on a one-line selection', () => {
    expect(errorText({ path: file, line: 5, column: 9, endLine: 5, endColumn: 8 })).toBe(
      'endColumn: endColumn must be >= column when line = endLine',
    );
  });

  it('accepts endColumn before column when the selection spans lines', () => {
    expect(openFileArgs.safeParse({ path: file, line: 3, column: 9, endLine: 4, endColumn: 2 }).success).toBe(true);
  });

  it('rejects column without line', () => {
    expect(errorText({ path: file, column: 4 })).toBe('column: column requires line');
  });

  it('rejects endColumn without endLine', () => {
    expect(errorText({ path: file, line: 3, endColumn: 4 })).toBe(
      'endColumn: endColumn requires endLine (use endLine = line for one line)',
    );
  });

  it('reports a missing line and a missing endLine together', () => {
    expect(errorText({ path: file, column: 4, endColumn: 6 })).toBe(
      'column: column requires line; endColumn: endColumn requires endLine (use endLine = line for one line)',
    );
  });

  it('rejects unknown keys', () => {
    expect(openFileArgs.safeParse({ path: file, lines: 3 }).success).toBe(false);
  });
});

describe('open_file group placements', () => {
  it.each(['new-left', 'new-right', 'new-above', 'new-below'])('accepts %s', (group) => {
    expect(openFileArgs.safeParse({ path: file, group }).success).toBe(true);
  });
});

describe('tab tools', () => {
  it('list_tabs takes no arguments', () => {
    expect(listTabsArgs.safeParse({}).success).toBe(true);
    expect(listTabsArgs.safeParse({ x: 1 }).success).toBe(false);
  });

  it('accepts tab ids and absolute paths as references, nothing else', () => {
    expect(pinTabsArgs.safeParse({ tabs: ['t1', file], pinned: true }).success).toBe(true);
    // Ids start at a random base per activation (6 digits, 7 after many tabs).
    expect(pinTabsArgs.safeParse({ tabs: ['t482913', 't1000004'], pinned: true }).success).toBe(true);
    expect(TAB_ID.test('t482913')).toBe(true);
    const r = pinTabsArgs.safeParse({ tabs: ['a.ts'], pinned: true });
    expect(r.success).toBe(false);
    if (!r.success) {
      const hint = process.platform === 'win32'
        ? 'an absolute Windows path like C:\\dir\\file (not /c/dir/file)'
        : 'an absolute file path';
      expect(formatZodError(r.error)).toBe(`tabs.0: must be a tab id from list_tabs (like "t12") or ${hint}`);
    }
  });

  it('move_tabs goes to an existing group or a new one', () => {
    expect(moveTabsArgs.safeParse({ tabs: ['t1'], to: { group: 2 } }).success).toBe(true);
    expect(moveTabsArgs.safeParse({ tabs: ['t1'], to: { newGroup: 'left', of: 2 }, index: 1 }).success).toBe(true);
    expect(moveTabsArgs.safeParse({ tabs: ['t1'], to: { newGroup: 'left' } }).success).toBe(true);
    expect(moveTabsArgs.safeParse({ tabs: ['t1'], to: { group: 10 } }).success).toBe(false);
    expect(moveTabsArgs.safeParse({ tabs: ['t1'], to: { newGroup: 'middle' } }).success).toBe(false);
    expect(moveTabsArgs.safeParse({ tabs: [], to: { group: 1 } }).success).toBe(false);
    expect(moveTabsArgs.safeParse({ tabs: ['t1'], to: { group: 1 }, index: 0 }).success).toBe(false);
  });

  it('move_tabs reports a bad destination in one readable message', () => {
    const TO_MESSAGE = 'must be { group: 1-9 } or { newGroup: "left" | "right" | "above" | "below", of?: 1-9 }';
    const r = moveTabsArgs.safeParse({ tabs: ['t1'], to: { newGroup: 'middle' } });
    expect(r.success).toBe(false);
    if (!r.success) expect(formatZodError(r.error)).toBe(`to: ${TO_MESSAGE}`);
    // A group number beyond 9 fails within its branch, with the group-number message.
    const GROUP_INDEX_MESSAGE = 'must be a group number 1-9 (as in list_tabs; groups after the 9th cannot be named by number)';
    for (const [to, field] of [[{ group: 10 }, 'to.group'], [{ newGroup: 'left', of: 10 }, 'to.of']] as const) {
      const beyond = moveTabsArgs.safeParse({ tabs: ['t1'], to });
      expect(beyond.success).toBe(false);
      if (!beyond.success) expect(formatZodError(beyond.error)).toBe(`${field}: ${GROUP_INDEX_MESSAGE}`);
    }
    expect(moveTabsArgs.safeParse({ tabs: ['t1'], to: { group: 1, newGroup: 'left' } }).success).toBe(false);
    expect(moveTabsArgs.safeParse({ tabs: ['t1'], to: { group: '2' } }).success).toBe(false);
  });

  it('enforces the list limits', () => {
    const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => `t${i + 1}`);
    expect(moveTabsArgs.safeParse({ tabs: ids(50), to: { group: 1 } }).success).toBe(true);
    expect(moveTabsArgs.safeParse({ tabs: ids(51), to: { group: 1 } }).success).toBe(false);
    expect(closeTabsArgs.safeParse({ groups: [1, 2, 3, 4, 5, 6, 7, 8, 9] }).success).toBe(true);
    expect(closeTabsArgs.safeParse({ groups: [1, 2, 3, 4, 5, 6, 7, 8, 9, 9] }).success).toBe(false);
  });

  it('pin_tabs needs pinned', () => {
    expect(pinTabsArgs.safeParse({ tabs: ['t1'] }).success).toBe(false);
    expect(pinTabsArgs.safeParse({ tabs: ['t1'], pinned: false }).success).toBe(true);
  });

  it('reorder_tabs rejects a bad reference', () => {
    expect(reorderTabsArgs.safeParse({ group: 1, order: ['t1', 'a.ts'] }).success).toBe(false);
  });

  it('closeTabsObject is a strict object over closeTabsShape that the MCP SDK can register', () => {
    expect(Object.keys(closeTabsObject.shape)).toEqual(Object.keys(closeTabsShape));
    expect(closeTabsObject.safeParse({}).success).toBe(true);
    expect(closeTabsObject.safeParse({ tabs: ['t1'], extra: 1 }).success).toBe(false);
  });

  it('says that groups after the 9th cannot be named by number', () => {
    const GROUP_INDEX_MESSAGE = 'must be a group number 1-9 (as in list_tabs; groups after the 9th cannot be named by number)';
    const reorder = reorderTabsArgs.safeParse({ group: 10, order: ['t1'] });
    expect(reorder.success).toBe(false);
    if (!reorder.success) expect(formatZodError(reorder.error)).toBe(`group: ${GROUP_INDEX_MESSAGE}`);
    const close = closeTabsArgs.safeParse({ groups: [2, 0] });
    expect(close.success).toBe(false);
    if (!close.success) expect(formatZodError(close.error)).toBe(`groups.1: ${GROUP_INDEX_MESSAGE}`);
    const fraction = closeTabsArgs.safeParse({ groups: [1.5] });
    expect(fraction.success).toBe(false);
    if (!fraction.success) expect(formatZodError(fraction.error)).toBe(`groups.0: ${GROUP_INDEX_MESSAGE}`);
  });

  it('reorder_tabs needs a group and an order', () => {
    expect(reorderTabsArgs.safeParse({ group: 1, order: ['t2', 't1'] }).success).toBe(true);
    expect(reorderTabsArgs.safeParse({ group: 1, order: [] }).success).toBe(false);
  });

  it('close_tabs needs tabs or groups', () => {
    expect(closeTabsArgs.safeParse({ tabs: ['t1'] }).success).toBe(true);
    expect(closeTabsArgs.safeParse({ groups: [2] }).success).toBe(true);
    const r = closeTabsArgs.safeParse({});
    expect(r.success).toBe(false);
    if (!r.success) expect(formatZodError(r.error)).toBe('arguments: give tabs and/or groups to close');
  });

  it('has an argument schema for every tool', () => {
    expect(Object.keys(TOOL_ARGS).sort()).toEqual([...TOOL_NAMES].sort());
  });
});

describe('openFileObject', () => {
  it('is a strict object over openFileShape that the MCP SDK can register', () => {
    expect(Object.keys(openFileObject.shape)).toEqual(Object.keys(openFileShape));
  });

  it('rejects unknown keys instead of stripping them', () => {
    const r = openFileObject.safeParse({ path: file, lines: 3 });
    expect(r.success).toBe(false);
    if (!r.success) expect(formatZodError(r.error)).toBe('arguments: Unrecognized key: "lines"');
  });

  it('accepts a valid call', () => {
    expect(openFileObject.safeParse({ path: file, line: 3 }).success).toBe(true);
  });
});

describe.runIf(process.platform === 'win32')('absolute paths on Windows', () => {
  const message = 'must be an absolute Windows path like C:\\dir\\file (not /c/dir/file)';

  it.each(['/c/Users/x.ts', '\\foo\\x.ts', '\\\\server', '\\\\server\\'])('rejects %s', (p) => {
    expect(errorText({ path: p })).toBe(`path: ${message}`);
  });

  it.each(['C:\\x.ts', 'c:/x.ts', '\\\\server\\share\\x.ts', '//server/share/x.ts'])('accepts %s', (p) => {
    expect(openFileArgs.safeParse({ path: p }).success).toBe(true);
  });

  it('applies to reveal_in_explorer too', () => {
    expect(revealArgs.safeParse({ path: '/c/Users/x' }).success).toBe(false);
    expect(revealArgs.safeParse({ path: 'C:\\Users\\x' }).success).toBe(true);
  });
});

describe('revealArgs', () => {
  it('accepts path and focus', () => {
    expect(revealArgs.safeParse({ path: file, focus: true }).success).toBe(true);
  });

  it('rejects a relative path', () => {
    expect(revealArgs.safeParse({ path: 'docs' }).success).toBe(false);
  });

  it('rejects unknown keys instead of stripping them', () => {
    expect(revealArgs.safeParse({ path: file, recursive: true }).success).toBe(false);
  });
});

describe('callRequestSchema', () => {
  it('accepts a known tool', () => {
    expect(callRequestSchema.safeParse({ tool: 'open_file', args: { path: file } }).success).toBe(true);
  });

  it('rejects an unknown tool', () => {
    expect(callRequestSchema.safeParse({ tool: 'run_command', args: {} }).success).toBe(false);
  });
});

describe('callResponseSchema', () => {
  it('accepts both shapes', () => {
    expect(callResponseSchema.safeParse({ ok: true, text: 'done' }).success).toBe(true);
    expect(callResponseSchema.safeParse({ ok: false, error: 'nope' }).success).toBe(true);
  });

  it('rejects ok:true without text', () => {
    expect(callResponseSchema.safeParse({ ok: true }).success).toBe(false);
  });
});

describe('windowRecordSchema', () => {
  const record = {
    pid: 76940, port: 51234, token: 'a'.repeat(64), workspaceFolders: [file], windowName: 'my-project', lastFocusedAt: 1,
  };

  it('accepts a record', () => {
    expect(windowRecordSchema.safeParse(record).success).toBe(true);
  });

  it('rejects port 0', () => {
    expect(windowRecordSchema.safeParse({ ...record, port: 0 }).success).toBe(false);
  });

  it('accepts an optional positive startedAt', () => {
    expect(windowRecordSchema.safeParse({ ...record, startedAt: 1794528000000 }).success).toBe(true);
    expect(windowRecordSchema.safeParse(record).success).toBe(true);
    expect(windowRecordSchema.safeParse({ ...record, startedAt: 0 }).success).toBe(false);
  });

  it('rejects a non-integer startedAt', () => {
    expect(windowRecordSchema.safeParse({ ...record, startedAt: 1.5 }).success).toBe(false);
  });

  it('accepts a window without folders', () => {
    expect(windowRecordSchema.safeParse({ ...record, workspaceFolders: [] }).success).toBe(true);
  });

  it.each(['', '.', 'relative\\dir', '../up'])('rejects the workspace folder %j (not absolute)', (folder) => {
    expect(windowRecordSchema.safeParse({ ...record, workspaceFolders: [file, folder] }).success).toBe(false);
  });

  it.each([Infinity, -Infinity, NaN])('rejects lastFocusedAt %s', (lastFocusedAt) => {
    expect(windowRecordSchema.safeParse({ ...record, lastFocusedAt }).success).toBe(false);
  });
});

describe('formatZodError', () => {
  it('joins several issues with "; "', () => {
    expect(errorText({ path: file, line: 0, group: 'left' })).toBe(
      'line: Too small: expected number to be >=1; group: must be "beside", "active", "new-left", "new-right", "new-above", "new-below" or an integer 1-9',
    );
  });

  it('prefixes a root-level issue with "arguments: "', () => {
    expect(errorText({ path: file, lines: 3 })).toBe('arguments: Unrecognized key: "lines"');
  });
});

describe('SESSION_ID', () => {
  it('matches a UUID in any case and nothing else', () => {
    expect(SESSION_ID.test('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')).toBe(true);
    expect(SESSION_ID.test('AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA')).toBe(true);
    expect(SESSION_ID.test('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa')).toBe(false);
    expect(SESSION_ID.test(' aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')).toBe(false);
    expect(SESSION_ID.test('Parser rewrite')).toBe(false);
  });
});

describe('openChatArgs', () => {
  const err = (input: unknown): string => {
    const r = openChatArgs.safeParse(input);
    if (r.success) throw new Error('expected a validation error');
    return formatZodError(r.error);
  };

  it('accepts no arguments (a new, empty chat)', () => {
    expect(openChatArgs.safeParse({}).success).toBe(true);
  });

  it('accepts all arguments', () => {
    const r = openChatArgs.safeParse({ prompt: 'Review the parser', session: 'Parser', group: 'new-right', focus: true });
    expect(r.success).toBe(true);
  });

  it.each(['beside', 'active', 'new-left', 'new-right', 'new-above', 'new-below', 1, 9])('accepts group %s', (group) => {
    expect(openChatArgs.safeParse({ group }).success).toBe(true);
  });

  it('rejects a bad group with the same message as open_file', () => {
    expect(err({ group: 0 })).toBe(
      'group: must be "beside", "active", "new-left", "new-right", "new-above", "new-below" or an integer 1-9',
    );
  });

  it('accepts a prompt of 20 000 characters and rejects a longer one', () => {
    expect(MAX_PROMPT_CHARS).toBe(20_000);
    expect(openChatArgs.safeParse({ prompt: 'x'.repeat(MAX_PROMPT_CHARS) }).success).toBe(true);
    expect(err({ prompt: 'x'.repeat(MAX_PROMPT_CHARS + 1) })).toBe('prompt: must be at most 20000 characters');
  });

  it('rejects a session over 200 characters, and an empty or blank one', () => {
    expect(openChatArgs.safeParse({ session: 'x'.repeat(200) }).success).toBe(true);
    expect(err({ session: 'x'.repeat(201) })).toBe('session: must be at most 200 characters');
    expect(err({ session: '' })).toBe('session: must not be empty');
    expect(err({ session: '   ' })).toBe('session: must not be empty');
  });

  it('rejects unknown keys (there is no name: Claude Code cannot name a chat from outside)', () => {
    expect(err({ prompt: 'x', name: 'My chat' })).toMatch(/Unrecognized key/);
  });
});

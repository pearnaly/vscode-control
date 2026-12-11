import * as path from 'node:path';
// A namespace import, not `{ z }`: esbuild cannot tree-shake zod 4's `z` re-export, so `{ z }` bundles all 40+
// locales (about +540 kb in each bundle). The namespace import has the same members as the named `z`.
import * as z from 'zod';

export const TOOL_NAMES = [
  'open_file',
  'reveal_in_explorer',
  'list_tabs',
  'move_tabs',
  'reorder_tabs',
  'close_tabs',
  'pin_tabs',
  'open_chat',
] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

const WINDOWS_DRIVE_PATH = /^[A-Za-z]:[\\/]/;
const WINDOWS_UNC_PATH = /^[\\/]{2}[^\\/]+[\\/][^\\/]+/;

/**
 * On Windows `path.isAbsolute` also accepts `/c/Users/x` (Git Bash style) and `\foo`, which name no
 * file there, so only a drive path or a UNC path counts as absolute.
 */
function isAbsolutePath(p: string): boolean {
  if (process.platform === 'win32') return WINDOWS_DRIVE_PATH.test(p) || WINDOWS_UNC_PATH.test(p);
  return path.isAbsolute(p);
}

const ABSOLUTE_PATH_MESSAGE =
  process.platform === 'win32'
    ? 'must be an absolute Windows path like C:\\dir\\file (not /c/dir/file)'
    : 'must be an absolute path';

const absolutePath = z.string().refine(isAbsolutePath, { error: ABSOLUTE_PATH_MESSAGE });

export const NEW_GROUP_PLACEMENTS = ['new-left', 'new-right', 'new-above', 'new-below'] as const;
const GROUP_MESSAGE = 'must be "beside", "active", "new-left", "new-right", "new-above", "new-below" or an integer 1-9';
// The message sits on the union and on every check of the number branch, so whichever issue zod reports
// for a bad group ('left', 0, 10, 1.5), it reads the same. `abort` on the integer check stops 1e21 and 2**53,
// which fail the safe-integer check and max(9) alike, from reporting the message twice.
const groupNumber = z
  .number({ error: GROUP_MESSAGE })
  .int({ error: GROUP_MESSAGE, abort: true })
  .min(1, { error: GROUP_MESSAGE })
  .max(9, { error: GROUP_MESSAGE });

/** Where open_file and open_chat open; resolved by resolveTarget (extension/src/layout.ts). */
const groupPlacement = z.union(
  [z.literal('beside'), z.literal('active'), z.enum(NEW_GROUP_PLACEMENTS), groupNumber],
  { error: GROUP_MESSAGE },
);

/** Raw shape for open_file; the MCP SDK turns it into the tool's JSON schema. */
export const openFileShape = {
  path: absolutePath.describe('Absolute path of an existing file (on Windows C:\\… or \\\\server\\share\\…).'),
  line: z
    .number().int().min(1).optional()
    .describe('1-based line for the cursor; the line is scrolled to the middle of the screen.'),
  column: z
    .number().int().min(1).optional()
    .describe('1-based column for the cursor, in UTF-16 code units like VS Code (a tab counts 1, most emoji 2); default 1. Requires line.'),
  endLine: z
    .number().int().min(1).optional()
    .describe('Selects from line/column to this 1-based line (inclusive). Requires line.'),
  endColumn: z
    .number().int().min(1).optional()
    .describe('1-based column of the last selected character, inclusive, in UTF-16 code units (default: end of endLine). Requires endLine (use endLine = line for one line).'),
  group: groupPlacement
    .optional()
    .describe(
      '"beside" (default): next to the Claude chat — the nearest other group not showing a chat, else the nearest other group, else a new group right of the chat; VS Code\'s own "beside" when there is no visible chat tab. "active": the active group. "new-left", "new-right", "new-above", "new-below": a new group on that side of the chat\'s group, or of the active group when there is no visible chat tab. 1-9: that group (numbers as in list_tabs).',
    ),
  focus: z
    .boolean().optional()
    .describe('false (default): keyboard focus stays in the chat. true: focus moves into the file, e.g. so the user can type a secret.'),
  preview: z
    .boolean().optional()
    .describe('false (default): a normal tab. true: a preview tab that the next preview replaces.'),
};

/**
 * Strict object over `openFileShape`, without the cross-field rules. This is what gets registered
 * with the MCP SDK, so unknown keys are rejected instead of being silently stripped.
 */
export const openFileObject = z.object(openFileShape).strict();

/** `openFileObject` plus the cross-field rules; the bridge and the extension validate with this. */
export const openFileArgs = openFileObject.superRefine((a, ctx) => {
  const fail = (field: string, message: string): void => ctx.addIssue({ code: 'custom', path: [field], message });

  // Independent of the endLine chain below, so none of these hides another.
  if (a.column !== undefined && a.line === undefined) fail('column', 'column requires line');
  if (a.endColumn !== undefined && a.endLine === undefined) {
    fail('endColumn', 'endColumn requires endLine (use endLine = line for one line)');
  }

  if (a.endLine !== undefined && a.line === undefined) {
    fail('endLine', 'endLine requires line');
  } else if (a.endLine !== undefined && a.line !== undefined && a.endLine < a.line) {
    fail('endLine', 'endLine must be >= line');
  } else if (
    a.endLine !== undefined && a.endLine === a.line && a.endColumn !== undefined && a.endColumn < (a.column ?? 1)
  ) {
    fail('endColumn', 'endColumn must be >= column when line = endLine');
  }
});
export type OpenFileArgs = z.infer<typeof openFileArgs>;

/** Raw shape for reveal_in_explorer. */
export const revealShape = {
  path: absolutePath.describe(
    "Absolute path of an existing file or folder inside the window's workspace (on Windows C:\\… or \\\\server\\share\\…).",
  ),
  focus: z
    .boolean().optional()
    .describe('false (default): keyboard focus goes back to the active editor group (normally the chat tab). true: focus stays in the Explorer.'),
};
export const revealArgs = z.object(revealShape).strict();
export type RevealArgs = z.infer<typeof revealArgs>;

/** The id of a tab as list_tabs reports it ("t12"). */
export const TAB_ID = /^t\d+$/;
/** A Claude Code session id: a UUID, in any case (Claude Code writes lowercase). */
export const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TAB_REF_MESSAGE =
  process.platform === 'win32'
    ? 'must be a tab id from list_tabs (like "t12") or an absolute Windows path like C:\\dir\\file (not /c/dir/file)'
    : 'must be a tab id from list_tabs (like "t12") or an absolute file path';
const TO_MESSAGE = 'must be { group: 1-9 } or { newGroup: "left" | "right" | "above" | "below", of?: 1-9 }';
const tabRef = z.string().refine((s) => TAB_ID.test(s) || isAbsolutePath(s), { error: TAB_REF_MESSAGE });
const GROUP_INDEX_MESSAGE = 'must be a group number 1-9 (as in list_tabs; groups after the 9th cannot be named by number)';
// As with groupNumber: one message whichever check fails, and `abort` stops a huge number from reporting it twice.
const groupIndex = z
  .number({ error: GROUP_INDEX_MESSAGE })
  .int({ error: GROUP_INDEX_MESSAGE, abort: true })
  .min(1, { error: GROUP_INDEX_MESSAGE })
  .max(9, { error: GROUP_INDEX_MESSAGE });
const TABS_DESCRIPTION = 'Tabs: ids from list_tabs ("t12"), or absolute paths of open files.';
/** close_tabs and pin_tabs act on every tab a path matches (move_tabs and reorder_tabs refuse an ambiguous path). */
const ALL_COPIES_DESCRIPTION = (verb: string): string =>
  `${TABS_DESCRIPTION} A path names every tab of that file (copies in other groups, its diff); use tab ids to ${verb} one copy only.`;

export const listTabsShape = {};
export const listTabsArgs = z.object(listTabsShape).strict();

export const moveTabsShape = {
  tabs: z.array(tabRef).min(1).max(50).describe(TABS_DESCRIPTION),
  to: z
    .union(
      [
        z.object({ group: groupIndex }).strict(),
        z.object({ newGroup: z.enum(['left', 'right', 'above', 'below']), of: groupIndex.optional() }).strict(),
      ],
      { error: TO_MESSAGE },
    )
    .describe(
      '{ group: n } an existing group, or { newGroup: "left" | "right" | "above" | "below", of?: n } a new group on that side of group n (default: the Claude chat\'s group, else the active group).',
    ),
  index: z
    .number().int().min(1).optional()
    .describe(
      "1-based position in the target group for the first moved tab; the others follow it in order. Kept within the tab's pinned or unpinned part (pinned tabs stay in front). Without index VS Code decides, normally right of the target group's active tab; the answer's layout shows the result.",
    ),
};
export const moveTabsArgs = z.object(moveTabsShape).strict();
export type MoveTabsArgs = z.infer<typeof moveTabsArgs>;

export const reorderTabsShape = {
  group: groupIndex.describe('The group whose tabs are reordered.'),
  order: z
    .array(tabRef).min(1).max(100)
    .describe('Tabs of that group in the wanted order; they come first, the other tabs keep their order after them.'),
};
export const reorderTabsArgs = z.object(reorderTabsShape).strict();
export type ReorderTabsArgs = z.infer<typeof reorderTabsArgs>;

export const closeTabsShape = {
  tabs: z.array(tabRef).max(100).optional().describe(ALL_COPIES_DESCRIPTION('close')),
  groups: z.array(groupIndex).max(9).optional().describe('Whole groups to close (numbers as in list_tabs).'),
};
/** Strict object without the "at least one" rule: what the MCP SDK registers. */
export const closeTabsObject = z.object(closeTabsShape).strict();
export const closeTabsArgs = closeTabsObject.refine((a) => (a.tabs?.length ?? 0) + (a.groups?.length ?? 0) > 0, {
  error: 'give tabs and/or groups to close',
});
export type CloseTabsArgs = z.infer<typeof closeTabsArgs>;

export const pinTabsShape = {
  tabs: z.array(tabRef).min(1).max(100).describe(ALL_COPIES_DESCRIPTION('pin or unpin')),
  pinned: z.boolean().describe('true: pin, false: unpin.'),
};
export const pinTabsArgs = z.object(pinTabsShape).strict();
export type PinTabsArgs = z.infer<typeof pinTabsArgs>;

/** open_chat limits: the prompt pre-filled into the chat, and the session id or title searched for. */
export const MAX_PROMPT_CHARS = 20_000;
export const MAX_SESSION_CHARS = 200;

/** Raw shape for open_chat; the MCP SDK turns it into the tool's JSON schema. */
export const openChatShape = {
  prompt: z
    .string()
    .max(MAX_PROMPT_CHARS, { error: `must be at most ${MAX_PROMPT_CHARS} characters` })
    .optional()
    .describe("Text pre-filled into the chat's input box. Never sent: the user reviews it and presses Enter."),
  session: z
    .string()
    .max(MAX_SESSION_CHARS, { error: `must be at most ${MAX_SESSION_CHARS} characters` })
    .refine((s) => s.trim() !== '', { error: 'must not be empty' })
    .optional()
    .describe(
      "Reopen an earlier conversation instead of starting a new one: its session id (a UUID), or its title or a unique part of it (case-insensitive). Only conversations of this window's workspace folders are found.",
    ),
  group: groupPlacement
    .optional()
    .describe(
      'Where the chat tab opens, as for open_file: "beside" (default), "active", "new-left", "new-right", "new-above", "new-below", or a group number 1-9 from list_tabs. A conversation that is already open stays where it is.',
    ),
  focus: z
    .boolean().optional()
    .describe("false (default): the keyboard focus goes back to the chat tab that had it (not when the opened chat lands in that chat's own group; a chat in the side bar or a terminal loses it to the new chat). true: the cursor goes into the opened chat's input box. The opened chat then counts as thisChat in list_tabs."),
};
export const openChatArgs = z.object(openChatShape).strict();
export type OpenChatArgs = z.infer<typeof openChatArgs>;

/** Full validation per tool (cross-field rules included); the bridge and the extension both use it. */
export const TOOL_ARGS = {
  open_file: openFileArgs,
  reveal_in_explorer: revealArgs,
  list_tabs: listTabsArgs,
  move_tabs: moveTabsArgs,
  reorder_tabs: reorderTabsArgs,
  close_tabs: closeTabsArgs,
  pin_tabs: pinTabsArgs,
  open_chat: openChatArgs,
} as const satisfies Record<ToolName, z.ZodType>;

/** Body of POST /call (bridge → extension). Args are validated again by the extension. */
export const callRequestSchema = z.object({
  tool: z.enum(TOOL_NAMES),
  args: z.unknown().optional(), // zod 4 no longer makes a z.unknown() key optional by itself
});
export type CallRequest = z.infer<typeof callRequestSchema>;

/** Answer of POST /call. */
export const callResponseSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), text: z.string() }),
  z.object({ ok: z.literal(false), error: z.string() }),
]);
export type CallResponse = z.infer<typeof callResponseSchema>;

/** Content of ~/.vscode-control/windows/<pid>.json. zod 4 numbers reject ±Infinity and NaN by default. */
export const windowRecordSchema = z.object({
  pid: z.number().int().positive(),
  port: z.number().int().min(1).max(65535),
  token: z.string().min(32),
  workspaceFolders: z.array(absolutePath),
  windowName: z.string(),
  lastFocusedAt: z.number(),
  /** Epoch ms when the window's extension host started; absent in files written by 0.1.x. */
  startedAt: z.number().int().positive().optional(),
});
export type WindowRecord = z.infer<typeof windowRecordSchema>;

/** "field: message; other: message" — short enough for a tool result. Root-level issues read "arguments: …". */
export function formatZodError(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.length > 0 ? issue.path.map(String).join('.') : 'arguments'}: ${issue.message}`)
    .join('; ');
}

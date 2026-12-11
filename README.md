# vscode-control

MCP tools that let Claude Code act in the VS Code window it runs in:

- `open_file` — open a text file beside the Claude chat (or in a given or a new editor group) at a line, optionally
  selecting a range; keyboard focus stays in the chat unless `focus: true` (e.g. for typing a secret). Binary files
  are refused.
- `reveal_in_explorer` — show a file or folder in the Explorer side panel.
- `list_tabs` — list the editor groups and tabs as JSON: ids, kinds, labels, paths, flags, and when each tab was
  opened and last used.
- `move_tabs` — move tabs to another group or to a new group on one side of a group, optionally at a position.
- `reorder_tabs` — set the order of the tabs in one group.
- `close_tabs` — close tabs or whole groups.
- `pin_tabs` — pin or unpin tabs.
- `open_chat` — open a new Claude Code chat tab with a prompt pre-filled (never sent), or an earlier conversation
  again, found by session id or title.

It consists of a VS Code extension (`extension/`) and a stdio MCP bridge (`bridge/`) that Claude Code starts.
Both are built from this repository.

## Requirements

- VS Code 1.147 or later (the tab tools rely on VS Code keeping its tab objects when it rebuilds its tab model).
  Local windows and Remote-SSH windows work; WSL and dev-container windows are untested. In a Remote-SSH window the
  extension and Claude Code both run on the remote host, so install the extension there; the bridge, the
  `claude mcp add` registration and Node.js live on the remote host too.
- Node.js 22.12 or newer: it runs the bridge and builds the project.
- Claude Code, with its VS Code extension. "Beside the chat" means beside that extension's chat tab; when no chat
  tab is visible (the chat is in the side bar or a terminal, or its tab is hidden behind another tab), VS Code's own
  "beside" is used.
- To follow the install steps below: npm, and the `code` and `claude` commands on your `PATH`.

## Platform status

Developed and tested on Windows 11. Linux works: it was run through Remote-SSH, and the test suite passes there.
macOS is untested and should work the same way as Linux. On Linux and macOS the bridge reads the process table with
`ps` instead of PowerShell. It starts `ps` by absolute path (`/bin/ps` or `/usr/bin/ps`), from `/` as the working
directory, and fails if neither exists. `ps` reports no creation times, so the creation-time check in the ancestor
walk (see Security) does not apply there, and neither does the start-time check for stale discovery files (also
see Security): both run on Windows only.

"Beside the chat" finds the chat through the Claude Code chat tab's internal view type, `claudeVSCodePanel`. That
name is not a public interface and may change; if it does, `open_file` falls back to VS Code's own "beside", the
`new-*` placements and `move_tabs` with a new group count from the active group instead, and `list_tabs` no longer
marks any tab as `thisChat`. `open_chat` would then not see the chats it opens and would report a new chat as not
opened.

## How it works

```
Claude Code ──stdio MCP──▶ bridge (one per session) ──HTTP + bearer token──▶ extension (one per window) ──▶ VS Code API
```

- The **extension** (`extension/`) starts in every VS Code window, listens on `127.0.0.1:<random port>` with a
  random 32-byte token, and writes `~/.vscode-control/windows/<extension-host-pid>.json` (on Windows
  `%USERPROFILE%\.vscode-control\windows\`) with the port, token, workspace folders, window name, last focus and
  the extension host's start time (`startedAt`, used by the stale-file check on Windows, see Security).
  The file is removed when the window closes.
- The **bridge** (`bridge/`) is a stdio MCP server that Claude Code starts per session. It picks the window whose
  extension host is an ancestor of the bridge process (that is the window running the Claude session), else the
  window whose workspace contains the session folder, else the most recently focused window. Results end with
  `[window chosen by folder match]` or `[window chosen by last focus]` when a fallback was used. Claude in an
  external or the integrated terminal is always matched by that fallback: integrated-terminal shells hang off VS
  Code's shared pty host, not the extension host, so the label is expected there.
- Register the bridge as a plain stdio server, not behind a shared MCP gateway: it identifies the window through its
  own process ancestry, so a bridge that is not a descendant of the Claude session can only use the folder and focus
  fallbacks.
- In a **Remote-SSH** window the extension runs in the remote extension host (it declares
  `"extensionKind": ["workspace"]`), the same host where Claude Code starts its sessions, so the ancestry match works
  there too. The discovery files are then in the remote host's home directory.

## Install / update

Build, package and install the extension from source. With Remote-SSH, do all of this on the remote host (see
Requirements).

```powershell
npm install
npm run build
npm test
npm run package             # → vscode-control.vsix
npm run install-extension   # code --install-extension vscode-control.vsix --force
```

Then register the bridge with Claude Code:

```
claude mcp add --scope user vscode -- "<absolute path to node>" "<repo>/bridge/dist/index.js"
```

On Windows, for example:

```
claude mcp add --scope user vscode -- "C:\Program Files\nodejs\node.exe" "C:\path\to\vscode-control\bridge\dist\index.js"
```

`node` has to be an absolute path because the session's working directory may be an untrusted repository, and a
bare `node` could be resolved from there. After the first registration, running Claude sessions only see the tools
after `/mcp` or in a new session.

After an extension update VS Code may ask to reload the window. Reloading restarts the extension host, which ends
Claude sessions running in that window; resume them afterwards. After a bridge update, new Claude sessions pick it
up; running sessions keep the old one until `/mcp` → reconnect.

## Check it

```powershell
npm run smoke                                         # list tools, open README.md 1–3, reveal README.md
node scripts/smoke.mjs open_file '{"path":"C:\\...\\file.ts","line":10,"endLine":20,"group":"beside"}'
```

(PowerShell 7.3+ or Git Bash; in Windows PowerShell 5.1 escape each inner double quote with a backslash, e.g. `{\"path\":\"C:\\...\"}`)

Manual checklist (after install):

1. Walkthrough: `open_file` with `line`/`endLine` → file opens beside the chat with the block selected; you can keep
   typing in the chat.
2. Secret: create a file with a placeholder; `open_file` with `focus: true` and the placeholder selected → the cursor
   is in the file and typing replaces the placeholder.
3. `reveal_in_explorer` → the Explorer shows and selects the item; focus returns to the chat.
4. `reveal_in_explorer` with `focus: true` → focus stays in the Explorer.
5. Two windows open → calls act in the window running the Claude session.
6. Claude in an external or the integrated terminal → result says `[window chosen by folder match]` or `[window chosen by last focus]`.
7. `open_chat` with a `prompt` → a new chat tab opens beside the chat with the prompt in its input box, not sent; the
   cursor stays in your chat.
8. `open_chat` with `session` set to a title → that conversation opens, or comes to the front if it is already open.

## How Claude is told to use it

The server instructions sent with the MCP handshake and the tool descriptions (`bridge/src/descriptions.ts`)
encode a usage policy:

- **On request:** when you ask to see code or to find something, Claude opens the file or reveals it in the Explorer.
- **Walkthroughs:** for a guided tour of an implementation, Claude opens each relevant file in turn with the relevant
  block selected (`line`/`endLine`) and leaves focus in the chat.
- **Secret entry:** Claude creates a file with a placeholder in a place that is neither committed nor synced (outside
  any cloud-synced folder, and gitignored or outside any repository), opens it with `focus: true` and the placeholder
  selected, waits until you say you are done, and never reopens that file with a selection.
- **On its own initiative:** files sparingly, at most the main file of a finished task.
- **Placement:** `open_file`'s `group` is `"beside"` (default: the nearest other group that does not show a Claude
  chat, else the nearest other group, else a new group right of the chat; VS Code's own "beside" when there is no
  visible chat tab), `"active"`, `"new-left"`, `"new-right"`, `"new-above"` or `"new-below"` (a new group on that side
  of the chat's group, else of the active group when there is no visible chat tab), or a group number from
  `list_tabs`.
- **Binary files:** `open_file` refuses them (PDFs, images, archives, Office documents, and text that is not UTF-8),
  because saving a binary file from a text editor destroys it.
- **Tabs:** Claude rearranges tabs when you ask (group them by topic, sort them by age, split, close a group …) and
  on its own when it helps, for example by opening a walkthrough's files in their own group and closing the tabs it
  opened once they are no longer needed. It calls `list_tabs` first, and never closes the chat it runs in unless you
  ask. Any other tab can be closed, Claude chats included; unsaved files still get VS Code's save prompt. On its own
  initiative it closes only tabs it opened itself (`openedByClaude`). When `list_tabs` shows no `thisChat` (the chat
  is not an editor tab), it rearranges tabs only when you ask, because tab operations would take the keyboard focus
  out of the chat (see Limitations).
- **Chats:** Claude opens a new chat with `open_chat` when you ask and on its own when it helps (a separate topic,
  parallel sub-tasks with one prepared prompt each). The prompt is only pre-filled: nothing runs before you press
  Enter, and Claude tells you what it opened and with which prompt. It reopens earlier conversations by session id or
  title, and closes chats with `close_tabs`, never its own unless you ask.

## Tabs and groups

- `list_tabs` answers with JSON: per group its number (VS Code's group numbering, in grid order) and whether it is
  active; per tab an `id`, its `kind` (`file`, `diff`, `claude-chat`, `webview`, `notebook`, `terminal`, `custom`,
  `other`), `label`, `path` (files), the flags that are true (`unsaved`, `pinned`, `preview`, `visible`, i.e. in front
  in its group, `openedByClaude`, `thisChat`) and, when known, `openedAt` and `lastUsedAt`. `thisChat` marks the chat
  tab that is probably the session's own: the most recently used Claude chat that is in front in its group. A layout
  over about 19 000 characters is shortened: times are left out first, then tabs at the end of the biggest groups
  (each group says `"omitted": n`), then long labels.
- `move_tabs` moves tabs to an existing group (`{ "group": n }`) or to a new group on one side of group n
  (`{ "newGroup": "left"|"right"|"above"|"below", "of": n }`; `of` defaults to the chat's group, else the active
  group), optionally at a 1-based `index`; the other tabs follow the first in order. An index stays within the pinned
  or the unpinned part of the group; without one, VS Code decides the position, normally right of the target group's
  active tab (the layout in the answer shows it). Moving the last tab out of a group normally closes that group.
- `reorder_tabs` puts the listed tabs of one group first, in the given order; the others keep their order after
  them. Pinned tabs always stay in front.
- `close_tabs` closes tabs and/or whole groups and reports the tabs that stayed open because closing was cancelled
  (for example at VS Code's save prompt). It refuses to close a group that holds the session's own chat (`thisChat`,
  or the chat used last when its tab is hidden behind another tab) unless that chat is also listed in `tabs`.
  `pin_tabs` pins or unpins tabs.
- Tabs are named by the `id` from `list_tabs` (like `t12`) or, for files, by absolute path. A path names every tab of
  that file: its copies in other groups and its diff. `close_tabs` and `pin_tabs` act on all of them (use ids to close
  or pin one copy); `move_tabs` and `reorder_tabs` refuse a path that matches more than one tab.
- Ids belong to the tab object VS Code currently holds, so they can change when a tab moves. Every tab tool therefore
  answers with a summary line and the updated layout, and Claude uses the ids from that answer. Ids count up from a
  random number each time the extension starts, so an id from before a window reload (or from another window) names
  no tab and the call fails with "unknown tab".
- `openedAt` and `lastUsedAt` are recorded by the extension, not by VS Code: they start with the extension's first
  start in that workspace (tabs that were already open have no `openedAt`), come from VS Code's tab events ("last
  used" = became the active tab of the active group), and are kept in VS Code's workspace storage, so they survive
  reloads and restarts. A moved tab keeps its times. Entries of tabs closed for more than 30 days are dropped, and at
  most 1000 entries are kept.
- The operations use VS Code's built-in layout commands (focus a group, move the active editor, new group left/right/
  above/below, pin, unpin). When an operation changed the active tab, it then returns keyboard focus to the tab that
  had it, normally the chat; when the chat is not an editor tab (side bar or terminal), operations that bring tabs to
  the front leave the keyboard focus in the editor area, and you click back into the chat. Tabs other than
  plain file tabs (a chat, a diff, a notebook, a terminal, a webview …) are brought to the front through the group's
  focus command, which exists for groups 1–8 only, so such tabs in a group beyond the 8th can be handled only when
  that group is the last one. Plain file tabs work in any group, unless VS Code cannot load the file (over 50 MB, or
  deleted meanwhile): then they are handled like the other tabs.
- "Nearest group" follows VS Code's group numbering, which is grid order, not screen distance: in a 2×2 grid the
  group picked next to the chat can be the diagonal one. Pass a group number to choose exactly.

## Chats

- `open_chat` opens a Claude Code chat as an editor tab through Claude Code's own command `claude-vscode.editor.open`
  (tested with Claude Code 2.1.341 to 2.1.345). Without `session` it is a new chat; `prompt` (up to 20 000
  characters) is put into its input box and never sent. Claude Code titles a new chat itself after the first exchange;
  a chat cannot be named from outside.
- `session` reopens an earlier conversation: a session id (a UUID), or a title, compared case-insensitively: the
  conversations whose title equals it, else those whose title contains it. Exactly one must match; otherwise nothing
  is opened and the answer lists up to 10 candidates (title, last activity, session id), the most recent first.
- Titles come from Claude Code's transcripts, `<config>/projects/<folder>/<session id>.jsonl`: `<config>` is
  `CLAUDE_CONFIG_DIR` or `~/.claude`, and `<folder>` is the workspace folder's path with every character other than
  a letter or digit replaced by `-`. Only the last 256 KB of each transcript are read, and only its title entries are
  used (a title you set wins over Claude Code's own).
- A conversation that is already open is brought to the front where it is (another group, or the Claude side bar);
  a prompt is then not pre-filled, and Claude Code tells you so.
- `group` and `focus` work as for `open_file`. A group number that does not exist is refused (`open_file` opens a
  new group instead). A chat this call opened is marked `openedByClaude`; the answer names its tab id and shows the
  updated layout. Close a chat with `close_tabs`.
- After the command the extension waits up to 5 s for the chat tab to appear (or, when reopening, to come to the
  front). When reopening it also waits until the tabs have been quiet for 1.5 s (at most 6 s), because Claude Code
  may first try to bring a restored tab to the front and open a new one only when that fails. If no new chat
  appears, a group created for it is closed again. A new chat then fails with "Claude Code did not open the chat"
  (likely a changed command after a Claude Code update); a reopen reports that no tab was opened (the conversation is
  probably already in front or in the Claude side bar).
- With `focus: false` the keyboard focus goes back to the chat tab that had it, and for 3 s the extension gives it
  back again if the new chat takes it late (VS Code focuses a new chat once its page has loaded, which can take a
  moment after a window start). So the answer normally takes 3 to 6 s, at most about 16 s. With `focus: true` the
  cursor stays in the opened chat, and that chat counts as used, so it becomes `thisChat`.

## Security

- **Local only.** The extension's HTTP server listens on `127.0.0.1` on a random free port. It answers only
  `POST /call`, everything else gets 404, and request bodies over 256 KB are refused.
- **A token per window.** Each activation of the extension generates a 32-byte random token. A request without the
  matching `Authorization: Bearer` header gets 401 before its body is read; the comparison is constant-time.
- **Discovery files stay in your user profile.** `~/.vscode-control/windows/<pid>.json` holds the port and token. On
  macOS and Linux the directory is created with mode 0700 and the files with 0600; on Windows the user-profile ACL
  protects them. The extension deletes its file when the window closes, and the bridge deletes the files of dead
  processes.
- **Fixed operations.** The server accepts only these eight tools (`open_file`, `reveal_in_explorer`, `list_tabs`,
  `move_tabs`, `reorder_tabs`, `close_tabs`, `pin_tabs`, `open_chat`), with strictly validated arguments. The
  extension executes no command line and starts no process. Internally it runs a fixed list of VS Code layout
  commands (reveal in the Explorer, focus a group, new group left/right/above/below, move the active editor, open the
  editor at an index, pin, unpin) and Claude Code's `claude-vscode.editor.open`, never one chosen by the caller.
- **Chats.** `open_chat` never sends a prompt; you see it in the input box and decide. It reads only the tails of the
  transcripts of the window's workspace folders, on this machine, and only titles, session ids and modification times
  leave the parser. A session id must be a UUID; the prompt is capped at 20 000 characters and the `session` argument
  at 200.
- **Closing tabs.** `close_tabs` can discard unsaved work only through VS Code's own save prompt, which you answer;
  a cancelled prompt keeps the tab open. `list_tabs` names every open tab of the window (label and, for files, path),
  never its content.
- **`open_file` accepts any absolute path, on purpose.** The secret-entry flow needs files outside the workspace,
  and the only caller is your own Claude session, which can normally read those files anyway. The tool returns a
  one-line status (what was opened, where, in which window), never file content. `reveal_in_explorer` is limited to
  the window's workspace folders. Caveat: if you rely on Claude Code permission rules (for example a `Read` deny for
  `~/.ssh`) to keep files away from Claude, `open_file` can still open such a file and select text in it, and Claude
  Code's VS Code integration shares the editor's selected text with Claude. So treat `open_file` as able to read any
  file the VS Code user can read, or do not register it in setups that depend on such rules.
- **Network paths only inside the workspace.** Network (UNC) paths such as `\\server\share\file` are only opened or
  revealed inside the window's workspace folders. Anywhere else the call is refused before any file-system access,
  because Windows would connect to that host and send your credentials. VS Code's own `security.allowedUNCHosts`
  restriction applies as well.
- **PowerShell by absolute path.** On Windows the bridge reads the process table with
  `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe` and starts it with its own directory as the working
  directory, so nothing planted in the session's folder, which may be an untrusted repository, is executed or loaded.
- **Ancestry needs name = pid.** A discovery file counts only if its name is exactly `<pid>.json` for the pid it
  contains, so a file cannot claim a window's pid under another name. The ancestor walk also stops at a parent that
  is gone or was created after its child, because Windows can reuse the pid of a dead parent.
- **Stale discovery files.** After a crash a window's file stays behind, and its pid may be reused. Files of dead
  pids are deleted whenever a bridge reads the folder. On Windows, which reuses pids much sooner than Linux, the
  extension also records when its process started (`startedAt`, since 0.2.0) and the bridge compares it with the
  creation time in the OS process table. A file whose pid now belongs to a process started after that window is
  deleted and never contacted (when the bridge could read the process table). A file whose process was not
  running when the session started is ignored for the session but not deleted, because that verdict rests on the
  window's own clock. Linux and macOS hand out pids sequentially, so reuse needs a wrap-around; there, and for
  files written by 0.1.x, a refused connection still makes the bridge forget the file and retry once with the next
  window. Not covered: a window that crashes after the bridge read the process table (once per session) and whose
  pid is reused within that session.

## Troubleshooting

- "No VS Code window with vscode-control is running": the extension is not installed or not activated in any
  window. Check the Extensions view, then the Output panel → "vscode-control" (first line: extension version,
  listening port and discovery file).
- "Token rejected": reload that window.
- "did not answer within … s (the action may still complete)": the bridge waits 5 s for `reveal_in_explorer` and
  `list_tabs`, 30 s for `open_file`, `move_tabs`, `reorder_tabs` and `pin_tabs`, 45 s for `open_chat`, and 120 s for
  `close_tabs`, whose save prompt waits for you. Layout changes, `open_file` and `open_chat` run one at a time, so a
  call can also wait for the one before it. A call that is still waiting for its turn when the bridge gives up is not
  started; one that has started runs to its end. Check the result with `list_tabs`.
- "Could not reach" the session's own window: the extension there is not answering; reload that window (this also
  restarts the Claude sessions running in it).
- Wrong window: look at the `[window chosen by …]` suffix; the discovery files in `~/.vscode-control/windows/`
  (on Windows `%USERPROFILE%\.vscode-control\windows\`) show what each window advertises.
- A window picked by a fallback (folder match or last focus) that refuses connections (crashed, its discovery
  file left behind) is forgotten automatically and the call is retried once with the next window. The session's
  own window is never forgotten or replaced: if it refuses, the error says so; reload it (which also restarts the
  Claude session running in it).
- A window is missing, or a discovery file has disappeared: the bridge writes one line to its stderr (which
  Claude Code keeps in its MCP server logs) when it skips a file. `vscode-control: ignored stale discovery file <pid>.json
  (its pid now belongs to a newer process)` means the window had crashed and its pid was reused; the file was
  deleted. `vscode-control: ignored discovery file <pid>.json (its process was not running when this session
  started; not deleted)` means the file was only left out of that session's calls; if the window is alive, reload
  it so it writes a fresh file, or start a new Claude session.

## Uninstall

1. `code --uninstall-extension pearnaly.vscode-control`
2. `claude mcp remove --scope user vscode`
3. Delete the folder `~/.vscode-control` (on Windows `%USERPROFILE%\.vscode-control`), which holds the discovery files.

## Limitations

- `open_file` refuses binary files: known binary extensions, or a PDF signature, NUL bytes or non-UTF-8 content in the
  first 8 KB (Latin-1 text included, because a UTF-8 editor would damage it). Files over 50 MB fail with VS Code's
  message.
- `reveal_in_explorer` works only inside the window's workspace folders, and cannot show items hidden by
  `files.exclude` or `explorer.excludeGitIgnore`.
- After a reveal without `focus`, focus goes back to the active editor group: the chat only when the chat is an
  editor tab.
- With `focus: false` (the default), `open_file` gives the keyboard focus back to the chat when the chat is an editor
  tab (VS Code's `preserveFocus` alone loses it when the target group shows a chat or another webview); when the chat
  is in the side bar or a terminal, it is left as VS Code leaves it. Opening in the chat's own group covers the chat
  with the file, and the focus is not restored there.
- When the chat is not an editor tab (side bar or terminal), tab operations that bring tabs to the front (moving,
  reordering, pinning, a new group) leave the keyboard focus in the editor area; click back into the chat.
- `open_chat` cannot name a chat or send its prompt: Claude Code allows neither from outside.
- `open_chat` finds only conversations of the window's workspace folders. A conversation started in a subfolder is
  stored under another folder name and is not found (Claude Code's own list in this window does not show it either);
  nor are those of a folder whose path is so long that Claude Code shortens its transcript folder name. A
  conversation without a title can be reopened only by its session id.
- `open_chat` relies on the arguments of Claude Code's `claude-vscode.editor.open`, which are not a public
  interface. If an update changes them, a new chat fails with a clear error and a reopen reports that no tab was
  opened; the links `vscode://anthropic.claude-code/open?prompt=<text>` and `…/open?session=<id>` are the known
  alternative.
- When the chat runs in the side bar or a terminal, a chat opened by `open_chat` keeps the keyboard focus.
- Clicking into a chat that `open_chat` has just opened (with `focus: false`) within 3 s moves the focus back to your
  chat once.
- Secrets: Claude Code shares the editor's selected text with the chat. After typing a secret, never select it, and
  Claude must never reopen that file with a selection.
- Secrets: VS Code's Local History (on Windows `%APPDATA%\Code\User\History`, elsewhere the equivalent folder in
  VS Code's user data) keeps a copy of a saved secret file. Delete that entry too, or exclude the secret folder with
  `workbench.localHistory.exclude`.
- WSL and dev-container windows are untested (Remote-SSH works, see Requirements).

## Development

`npm test` (vitest), `npm run typecheck`, `npm run build` (esbuild: `extension/dist/extension.js` CJS,
`bridge/dist/index.js` ESM). Only the pure modules are unit-tested; files importing `vscode` are checked by the
smoke script and the manual checklist. `npm run package` copies the root `LICENSE` to `extension/LICENSE` (a generated,
git-ignored copy) because `vsce` looks for it next to the extension manifest.

## License

MIT, see [LICENSE](LICENSE).

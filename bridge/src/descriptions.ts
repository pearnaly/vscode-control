/**
 * Sent with the MCP handshake. Claude Code may load tool schemas lazily, so this is the text Claude sees
 * when it decides whether these tools are of use at all.
 */
export const SERVER_INSTRUCTIONS = [
  "Tools for the user's VS Code window: open_file (beside the chat, optional selection, or in a new group), reveal_in_explorer, open_chat (a new Claude Code chat with a pre-filled prompt, or an earlier conversation again), and tab management: list_tabs, move_tabs, reorder_tabs, close_tabs, pin_tabs.",
  'open_file: when the user asks to see code, for a walkthrough of an implementation (focus false, block selected), or to let the user type a secret into a file that is neither committed nor synced (focus true, placeholder selected; wait for "done"; never reopen it with a selection). Never for PDFs or other binary files: open_file refuses binary files.',
  'Tabs: rearrange on request (group tabs by topic, sort by age, split, close groups …) and on your own when it helps (e.g. open a walkthrough\'s files in their own group with group "new-right", close the tabs you opened when done). Call list_tabs first; ids change when tabs move, so use the layout each tab tool answers with. If list_tabs shows no thisChat (the chat is not an editor tab), rearrange tabs only on request. Any tab can be closed, Claude chats included (VS Code asks the user to save unsaved files). Never close the chat you run in (thisChat) unless asked.',
  'open_chat: on request and on your own whenever it helps (e.g. a separate topic, or parallel sub-tasks with one prepared prompt each). The prompt is only pre-filled, never sent; always tell the user what you opened and with which prompt. Reopen an earlier conversation by session id or title. Close chats with close_tabs; never the chat you run in (thisChat) unless asked.',
  'On your own initiative open files only sparingly: at most the main file of a finished task.',
].join('\n');

export const OPEN_FILE_DESCRIPTION = [
  "Open a file in the user's VS Code window (the window this Claude session runs in), optionally at a line with a range selected.",
  'Use it when the user asks to see code, or to present an implementation as a walkthrough: open each relevant file in turn with the relevant block selected (line/endLine), leaving focus in the chat.',
  'For a secret or another value the user must type: first create the file with a placeholder, then call this with focus: true and the placeholder selected (line, column, endLine, endColumn), and wait for the user to say they are done. Do not read the value back unless asked, and never reopen that file with a selection afterwards: VS Code shares the selected text with Claude.',
  'Create that file where it is neither committed nor synced (outside any cloud-synced folder (OneDrive, Dropbox, iCloud…), and gitignored or outside any repository), and tell the user not to select the value after typing it.',
  'On your own initiative use it sparingly, at most for the main file of a finished task; do not open a file for every file you mention.',
  'Placement (group): "beside" (default) is the nearest other group that does not show a Claude chat, else the nearest other group, else a new group right of the chat (VS Code\'s own "beside" when there is no visible chat tab); "active" is the active group; "new-left"/"new-right"/"new-above"/"new-below" opens in a new group on that side of the chat\'s group (of the active group when there is no visible chat tab); a number is a group from list_tabs.',
  'Text files only: PDFs, images, archives, Office documents and other binary files are refused, as is text that is not UTF-8 (e.g. Latin-1): saving either from a text editor damages it. The file must exist.',
].join(' ');

export const REVEAL_DESCRIPTION = [
  "Reveal a file or folder in the Explorer side panel of the user's VS Code window: the tree expands to it and selects it.",
  'Use it when the user asks where something is, or sparingly after a task to point at the main new file or folder.',
  "The path must exist and lie inside the window's workspace folders. Items hidden by files.exclude are not shown even though the call succeeds. Unless focus: true, keyboard focus goes back to the active editor group (normally the chat tab).",
].join(' ');

export const LIST_TABS_DESCRIPTION = [
  "List the editor groups and tabs of the user's VS Code window as JSON: per group its number and whether it is active;",
  'per tab an id (for move_tabs, reorder_tabs, close_tabs, pin_tabs), kind (file, diff, claude-chat, webview, notebook, terminal, custom, other), label, path for files,',
  'the flags that are true (unsaved, pinned, preview, visible = in front in its group, openedByClaude = opened by open_file or open_chat, thisChat = probably the chat you are running in) and, when known, openedAt and lastUsedAt.',
  'A very long layout is shortened to fit: times are left out first, then tabs at the end of the biggest groups ("omitted": n per group), then long labels.',
  'Call it before rearranging tabs. Ids can change when tabs move; every tab tool answers with the updated layout.',
].join(' ');

export const MOVE_TABS_DESCRIPTION = [
  'Move tabs (ids from list_tabs, or absolute paths of open files) to an existing group ({ group: n }) or to a new group on one side of group n ({ newGroup: "left"|"right"|"above"|"below", of: n }; of defaults to the Claude chat\'s group, else the active group), optionally at a 1-based position.',
  "Without index VS Code decides the position in the target group, normally right of its active tab (check the layout in the answer); an index is kept within the pinned or unpinned part (pinned tabs stay in front), and the other tabs follow the first in order.",
  'Use it to arrange tabs on request (e.g. group tabs by topic) or, when it helps, to give a walkthrough its own group. Moving the last tab out of a group normally closes that group, which renumbers the groups after it. Answers with the updated layout.',
].join(' ');

export const REORDER_TABS_DESCRIPTION =
  'Set the order of the tabs in one group: the listed tabs come first in the given order, the others keep their order after them (e.g. sort by age with openedAt/lastUsedAt from list_tabs). Pinned tabs always stay in front: the order applies within the pinned and the unpinned part. Answers with the updated layout.';

export const CLOSE_TABS_DESCRIPTION = [
  "Close tabs and/or whole groups. Any tab can be closed, Claude chats included (the conversation stays in Claude's history), but never close the chat you are running in (thisChat) unless the user asks.",
  'A group that holds thisChat (or the chat used last, when it is hidden behind another tab) is closed only when that chat is also listed in tabs.',
  'A path closes every tab of that file (copies in other groups, its diff); use tab ids to close one copy.',
  'Unsaved files make VS Code ask the user to save; tabs that stay open because closing was cancelled are reported. On your own initiative close only tabs you opened (openedByClaude) once they are no longer needed. Answers with the updated layout.',
].join(' ');

export const PIN_TABS_DESCRIPTION =
  'Pin or unpin tabs. A path pins every tab of that file (copies in other groups, its diff); use tab ids to pin one copy. Answers with the updated layout.';

export const OPEN_CHAT_DESCRIPTION = [
  "Open a Claude Code chat as an editor tab in the user's VS Code window: a new chat, optionally with a prompt pre-filled in its input box, or an earlier conversation again (session: its session id, or its title or a unique part of it, case-insensitive).",
  'The prompt is never sent: the user reviews it and presses Enter. A new chat cannot be named; Claude Code titles it after the first exchange. Always tell the user what you opened and with which prompt.',
  'Use it on request and on your own when it helps, e.g. to move a separate topic into its own chat or to prepare parallel sub-tasks, one chat each.',
  "Reopening: a title that matches several conversations opens nothing and lists them with their session ids; call again with the id. Only conversations of this window's workspace folders are found. A conversation that is already open is brought to the front where it is (another group, or the side bar), and a prompt is then not pre-filled.",
  'Placement (group) as for open_file: "beside" (default), "active", "new-left"/"new-right"/"new-above"/"new-below", or a group number from list_tabs. focus false (default) gives the keyboard focus back to the chat tab it was in; true leaves the cursor in the opened chat, which then counts as thisChat.',
  "Answers with a summary (with the chat's tab id) and the updated layout; close it later with close_tabs.",
].join(' ');

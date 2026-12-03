# vscode-control

Lets Claude Code open files (at a line, beside the chat), reveal them in the Explorer and list, move, reorder, pin
and close the editor tabs and groups of this window.
Each window serves a token-protected endpoint on 127.0.0.1 and advertises it in
`~/.vscode-control/windows/<pid>.json`; the MCP bridge in the same repository finds the window and calls it.
Logs: Output panel → "vscode-control". Full documentation: the repository README.

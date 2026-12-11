import * as path from 'node:path';
import type * as vscode from 'vscode';
import { outsideWorkspaceUncError } from '../../shared/paths';
import { formatZodError, TOOL_ARGS, type CallRequest, type CallResponse, type ToolName } from '../../shared/protocol';
import { openChat } from './chat/openChat';
import { openFile } from './openFile';
import { revealInExplorer } from './revealInExplorer';
import type { TabRegistry } from './tabs/tabRegistry';
import type { TabTools } from './tabs/tools';
import { workspaceFolderPaths } from './windowInfo';

export interface DispatchContext {
  log: vscode.OutputChannel;
  registry: TabRegistry;
  tabs: TabTools;
}

function invalid(error: Parameters<typeof formatZodError>[0]): CallResponse {
  return { ok: false, error: `Invalid arguments: ${formatZodError(error)}` };
}

/** `signal`: the caller stopped waiting; queued layout operations are then not started. */
async function run(req: CallRequest, ctx: DispatchContext, signal: AbortSignal | undefined): Promise<CallResponse> {
  switch (req.tool) {
    case 'open_file': {
      const args = TOOL_ARGS.open_file.safeParse(req.args);
      if (!args.success) return invalid(args.error);
      // path.resolve drops "." and ".." segments, so they never reach Uri.file.
      const resolved = path.resolve(args.data.path);
      // Before any stat or open: touching a UNC path outside the workspace sends the user's credentials to its host.
      const uncError = outsideWorkspaceUncError(resolved, workspaceFolderPaths());
      if (uncError !== undefined) return { ok: false, error: uncError };
      return { ok: true, text: await openFile({ ...args.data, path: resolved }, ctx.registry, signal) };
    }
    case 'reveal_in_explorer': {
      const args = TOOL_ARGS.reveal_in_explorer.safeParse(req.args);
      if (!args.success) return invalid(args.error);
      const resolved = path.resolve(args.data.path);
      const uncError = outsideWorkspaceUncError(resolved, workspaceFolderPaths());
      if (uncError !== undefined) return { ok: false, error: uncError };
      return { ok: true, text: await revealInExplorer({ ...args.data, path: resolved }) };
    }
    case 'list_tabs': {
      const args = TOOL_ARGS.list_tabs.safeParse(req.args ?? {});
      if (!args.success) return invalid(args.error);
      return { ok: true, text: ctx.tabs.list() };
    }
    case 'move_tabs': {
      const args = TOOL_ARGS.move_tabs.safeParse(req.args);
      if (!args.success) return invalid(args.error);
      return { ok: true, text: await ctx.tabs.move(args.data, signal) };
    }
    case 'reorder_tabs': {
      const args = TOOL_ARGS.reorder_tabs.safeParse(req.args);
      if (!args.success) return invalid(args.error);
      return { ok: true, text: await ctx.tabs.reorder(args.data, signal) };
    }
    case 'close_tabs': {
      const args = TOOL_ARGS.close_tabs.safeParse(req.args);
      if (!args.success) return invalid(args.error);
      return { ok: true, text: await ctx.tabs.close(args.data, signal) };
    }
    case 'pin_tabs': {
      const args = TOOL_ARGS.pin_tabs.safeParse(req.args);
      if (!args.success) return invalid(args.error);
      return { ok: true, text: await ctx.tabs.pin(args.data, signal) };
    }
    case 'open_chat': {
      const args = TOOL_ARGS.open_chat.safeParse(req.args ?? {});
      if (!args.success) return invalid(args.error);
      return { ok: true, text: await openChat(args.data, ctx.registry, ctx.tabs, signal) };
    }
    default: {
      const unhandled: never = req.tool;
      throw new Error(`Unknown tool: ${String(unhandled)}`);
    }
  }
}

/** What the log line names: the path, else the tab references, else the group; for open_chat the session or "new chat". */
function subjectOf(tool: ToolName, args: unknown): string {
  const a = (typeof args === 'object' && args !== null ? args : {}) as {
    path?: unknown;
    tabs?: unknown;
    order?: unknown;
    group?: unknown;
    groups?: unknown;
    session?: unknown;
  };
  if (tool === 'open_chat') return typeof a.session === 'string' ? `session ${JSON.stringify(a.session.slice(0, 100))}` : 'new chat';
  if (typeof args !== 'object' || args === null) return '(no arguments)';
  if (typeof a.path === 'string') return a.path;
  for (const list of [a.tabs, a.order, a.groups]) if (Array.isArray(list)) return list.map(String).join(',');
  if (typeof a.group === 'number') return `group ${a.group}`;
  return '(no path)';
}

/**
 * Runs one tool call. Every failure becomes { ok: false }; every call writes one log line (first line only).
 * `signal` fires when the caller stops waiting (see CallHandler).
 */
export async function dispatch(req: CallRequest, ctx: DispatchContext, signal?: AbortSignal): Promise<CallResponse> {
  let res: CallResponse;
  try {
    res = await run(req, ctx, signal);
  } catch (e) {
    res = { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  const outcome = res.ok ? 'ok' : `failed: ${res.error.split('\n')[0]}`;
  ctx.log.appendLine(`${new Date().toISOString()} ${req.tool} ${subjectOf(req.tool, req.args)} ${outcome}`);
  return res;
}

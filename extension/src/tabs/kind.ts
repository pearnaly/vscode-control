import { isClaudeChatViewType } from '../layout';
import type { TabInputInfo, TabKind } from './types';

export function tabKind(input: TabInputInfo): TabKind {
  switch (input.type) {
    case 'text':
      return 'file';
    case 'textDiff':
    case 'notebookDiff':
      return 'diff';
    case 'webview':
      return input.viewType !== undefined && isClaudeChatViewType(input.viewType) ? 'claude-chat' : 'webview';
    case 'notebook':
      return 'notebook';
    case 'terminal':
      return 'terminal';
    case 'custom':
      return 'custom';
    default:
      return 'other';
  }
}

/**
 * A tab's identity across moves and reloads: both uris of a diff, else its document uri, else view type and label,
 * else its label.
 */
export function tabKey(kind: TabKind, input: TabInputInfo, label: string): string {
  if (input.originalUri !== undefined && input.uri !== undefined) return `${kind}:${input.originalUri}|${input.uri}`;
  if (input.uri !== undefined) return `${kind}:${input.uri}`;
  if (input.viewType !== undefined) return `${kind}:${input.viewType}:${label}`;
  return `${kind}:${label}`;
}

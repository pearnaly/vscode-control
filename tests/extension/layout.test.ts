import { describe, expect, it } from 'vitest';
import { isClaudeChatViewType, resolveTarget, type GroupInfo } from '../../extension/src/layout';

const chat = { isActive: true, isClaudeChat: true };
const hiddenChat = { isActive: false, isClaudeChat: true };
const file = { isActive: true, isClaudeChat: false };
const g = (viewColumn: number, tabs: GroupInfo['tabs'], isActive = false): GroupInfo => ({ viewColumn, isActive, tabs });

describe('isClaudeChatViewType', () => {
  it('matches the Claude chat panel with or without the webview prefix', () => {
    expect(isClaudeChatViewType('claudeVSCodePanel')).toBe(true);
    expect(isClaudeChatViewType('mainThreadWebview-claudeVSCodePanel')).toBe(true);
  });

  it('ignores other webviews', () => {
    expect(isClaudeChatViewType('claudePlanPreview')).toBe(false);
    expect(isClaudeChatViewType('markdown.preview')).toBe(false);
  });
});

/** The chat's group comes from the caller (open_file passes list_tabs' thisChat group); null = no visible chat tab. */
describe('resolveTarget', () => {
  it('passes a group number through', () => {
    expect(resolveTarget(4, [], null)).toEqual({ kind: 'column', column: 4 });
  });

  it('maps "active"', () => {
    expect(resolveTarget('active', [g(1, [chat], true)], 1)).toEqual({ kind: 'active' });
  });

  it("falls back to VS Code's beside when there is no visible chat tab", () => {
    expect(resolveTarget('beside', [g(1, [file], true)], null)).toEqual({ kind: 'beside' });
  });

  it('uses the existing group right of the chat', () => {
    expect(resolveTarget('beside', [g(1, [chat], true), g(2, [file])], 1)).toEqual({ kind: 'column', column: 2 });
  });

  it('uses the existing group left of the chat when there is none to the right', () => {
    expect(resolveTarget('beside', [g(1, [file]), g(2, [chat], true)], 2)).toEqual({ kind: 'column', column: 1 });
  });

  it('creates a group right of the chat when the chat is alone', () => {
    expect(resolveTarget('beside', [g(1, [chat], true)], 1)).toEqual({ kind: 'new', direction: 'right', of: 1 });
  });

  it('creates a group right of the chat even when the chat is in group 9', () => {
    expect(resolveTarget('beside', [g(9, [chat], true)], 9)).toEqual({ kind: 'new', direction: 'right', of: 9 });
  });

  it('prefers the group after the chat over the one before it', () => {
    expect(resolveTarget('beside', [g(1, [file]), g(2, [chat], true), g(3, [file])], 2))
      .toEqual({ kind: 'column', column: 3 });
  });

  it('prefers the nearer group over a later one', () => {
    expect(resolveTarget('beside', [g(1, [file]), g(2, [chat], true), g(4, [file])], 2))
      .toEqual({ kind: 'column', column: 1 });
  });

  it('skips a neighbour that shows another chat', () => {
    expect(resolveTarget('beside', [g(1, [chat], true), g(2, [chat]), g(3, [file])], 1))
      .toEqual({ kind: 'column', column: 3 });
  });

  it('reuses a group showing another chat when every other group shows one', () => {
    expect(resolveTarget('beside', [g(1, [chat], true), g(2, [chat])], 1)).toEqual({ kind: 'column', column: 2 });
  });

  it('reuses group 9 showing a chat rather than creating a group', () => {
    expect(resolveTarget('beside', [g(8, [chat], true), g(9, [chat])], 8)).toEqual({ kind: 'column', column: 9 });
  });

  it('2026-11-22: another chat in the left group → that group, not a new one on the right', () => {
    expect(resolveTarget('beside', [g(1, [chat]), g(2, [chat], true)], 2)).toEqual({ kind: 'column', column: 1 });
  });

  it.each([
    ['new-left', 'left'],
    ['new-right', 'right'],
    ['new-above', 'above'],
    ['new-below', 'below'],
  ] as const)('%s creates a group on that side of the chat group', (placement, direction) => {
    expect(resolveTarget(placement, [g(1, [file]), g(2, [chat], true)], 2)).toEqual({ kind: 'new', direction, of: 2 });
  });

  it('new-right without a visible chat tab is relative to the active group', () => {
    expect(resolveTarget('new-right', [g(1, [file], true)], null)).toEqual({ kind: 'new', direction: 'right', of: undefined });
  });

  it('works from the chat group it is given, whichever chat that is', () => {
    const groups = [g(1, [file]), g(2, [chat], true), g(3, [chat]), g(4, [file])];
    expect(resolveTarget('beside', groups, 2)).toEqual({ kind: 'column', column: 1 });
    expect(resolveTarget('beside', groups, 3)).toEqual({ kind: 'column', column: 4 });
    expect(resolveTarget('new-left', groups, 3)).toEqual({ kind: 'new', direction: 'left', of: 3 });
  });

  it("null means there is no visible chat tab: beside is VS Code's own, new-* is relative to the active group", () => {
    const groups = [g(1, [chat], true), g(2, [file])];
    expect(resolveTarget('beside', groups, null)).toEqual({ kind: 'beside' });
    expect(resolveTarget('new-below', groups, null)).toEqual({ kind: 'new', direction: 'below', of: undefined });
  });

  it('a chat group that is not in the layout counts as no chat', () => {
    const groups = [g(1, [file]), g(2, [chat], true)];
    expect(resolveTarget('beside', groups, 7)).toEqual({ kind: 'beside' });
    expect(resolveTarget('new-left', groups, 7)).toEqual({ kind: 'new', direction: 'left', of: undefined });
  });

  it('picks the later group on a tie when every other group shows a chat', () => {
    expect(resolveTarget('beside', [g(1, [chat]), g(2, [chat], true), g(3, [chat])], 2))
      .toEqual({ kind: 'column', column: 3 });
  });

  it('counts a group whose chat is hidden behind another tab as free', () => {
    const groups = [g(1, [hiddenChat, file], true), g(2, [chat])];
    expect(resolveTarget('beside', groups, 2)).toEqual({ kind: 'column', column: 1 });
  });
});

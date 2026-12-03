import { describe, expect, it } from 'vitest';
import { tabKey, tabKind } from '../../../extension/src/tabs/kind';

describe('tabKind', () => {
  it('classifies inputs', () => {
    expect(tabKind({ type: 'text' })).toBe('file');
    expect(tabKind({ type: 'textDiff' })).toBe('diff');
    expect(tabKind({ type: 'notebookDiff' })).toBe('diff');
    expect(tabKind({ type: 'webview', viewType: 'mainThreadWebview-claudeVSCodePanel' })).toBe('claude-chat');
    expect(tabKind({ type: 'webview', viewType: 'markdown.preview' })).toBe('webview');
    expect(tabKind({ type: 'notebook' })).toBe('notebook');
    expect(tabKind({ type: 'terminal' })).toBe('terminal');
    expect(tabKind({ type: 'custom' })).toBe('custom');
    expect(tabKind({ type: 'unknown' })).toBe('other');
  });
});

describe('tabKey', () => {
  it('uses the uri when there is one', () => {
    expect(tabKey('file', { type: 'text', uri: 'file:///c%3A/x/a.ts' }, 'a.ts')).toBe('file:file:///c%3A/x/a.ts');
  });

  it('uses both sides for a diff, so a diff is not its file', () => {
    const diff = { type: 'textDiff', originalUri: 'file:///c%3A/x/a.ts', uri: 'file:///c%3A/x/b.ts' } as const;
    expect(tabKey('diff', diff, 'a.ts ↔ b.ts')).toBe('diff:file:///c%3A/x/a.ts|file:///c%3A/x/b.ts');
    expect(tabKey('diff', diff, 'a.ts ↔ b.ts')).not.toBe(tabKey('file', { type: 'text', uri: diff.uri }, 'b.ts'));
    const nb = { type: 'notebookDiff', originalUri: 'file:///c%3A/x/n.ipynb', uri: 'file:///c%3A/x/n2.ipynb' } as const;
    expect(tabKey('diff', nb, 'n')).toBe('diff:file:///c%3A/x/n.ipynb|file:///c%3A/x/n2.ipynb');
  });

  it('uses the uri of a notebook', () => {
    expect(tabKey('notebook', { type: 'notebook', uri: 'file:///c%3A/x/n.ipynb' }, 'n.ipynb'))
      .toBe('notebook:file:///c%3A/x/n.ipynb');
  });

  it('uses the uri alone when a diff has no original side', () => {
    expect(tabKey('diff', { type: 'textDiff', uri: 'file:///c%3A/x/b.ts' }, 'b.ts')).toBe('diff:file:///c%3A/x/b.ts');
  });

  it('uses view type and label for webviews', () => {
    expect(tabKey('claude-chat', { type: 'webview', viewType: 'claudeVSCodePanel' }, 'Claude Code'))
      .toBe('claude-chat:claudeVSCodePanel:Claude Code');
  });

  it('uses the label otherwise', () => {
    expect(tabKey('terminal', { type: 'terminal' }, 'pwsh')).toBe('terminal:pwsh');
  });
});

import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveRefs } from '../../../extension/src/tabs/refs';
import type { GroupSnap, TabSnap } from '../../../extension/src/tabs/types';

const a = path.resolve(os.tmpdir(), 'a.ts');
const tab = (id: string, group: number, p?: string): TabSnap => ({
  id, key: id, kind: p ? 'file' : 'terminal', label: id, path: p, unsaved: false, pinned: false, preview: false,
  visible: false, index: 0, group,
});
const groups: GroupSnap[] = [
  { group: 1, active: true, tabs: [tab('t1', 1, a), tab('t2', 1)] },
  { group: 2, active: false, tabs: [tab('t3', 2, a)] },
];

describe('resolveRefs', () => {
  it('resolves ids, in order, without duplicates', () => {
    expect(resolveRefs(['t2', 't1', 't2'], groups, false)).toEqual({ ok: true, tabs: [groups[0]!.tabs[1], groups[0]!.tabs[0]] });
  });

  it('resolves a path to every tab of that file unless one tab is required', () => {
    const all = resolveRefs([a], groups, false);
    expect(all.ok && all.tabs.map((t) => t.id)).toEqual(['t1', 't3']);
    expect(resolveRefs([a], groups, true)).toEqual({
      ok: false, error: `${a} matches 2 tabs (file in group 1, file in group 2); use the tab id from list_tabs`,
    });
  });

  it('counts a file and its diff in the same group as two tabs', () => {
    const diff: TabSnap = { ...tab('t4', 1, a), kind: 'diff' };
    const g: GroupSnap[] = [{ group: 1, active: true, tabs: [tab('t1', 1, a), diff] }];
    expect(resolveRefs([a], g, true)).toEqual({
      ok: false, error: `${a} matches 2 tabs (file in group 1, diff in group 1); use the tab id from list_tabs`,
    });
    const all = resolveRefs([a], g, false);
    expect(all.ok && all.tabs.map((t) => t.id)).toEqual(['t1', 't4']);
  });

  it('limits a path to one group when given', () => {
    const second = resolveRefs([a], groups, true, 2);
    expect(second.ok && second.tabs.map((t) => t.id)).toEqual(['t3']);
    const first = resolveRefs([a], groups, false, 1);
    expect(first.ok && first.tabs.map((t) => t.id)).toEqual(['t1']);
    expect(resolveRefs([a], groups, false, 3)).toEqual({ ok: false, error: `no open tab shows ${a}` });
  });

  it('reports unknown ids and paths', () => {
    expect(resolveRefs(['t9'], groups, false)).toEqual({
      ok: false, error: 'unknown tab t9 (ids change when tabs move: call list_tabs again)',
    });
    const b = path.resolve(os.tmpdir(), 'b.ts');
    expect(resolveRefs([b], groups, false)).toEqual({ ok: false, error: `no open tab shows ${b}` });
  });
});

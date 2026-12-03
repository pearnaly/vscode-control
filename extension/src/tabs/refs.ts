import { samePath } from '../../../shared/paths';
import { TAB_ID } from '../../../shared/protocol';
import type { GroupSnap, TabSnap } from './types';

export type RefResult = { ok: true; tabs: TabSnap[] } | { ok: false; error: string };

/**
 * Resolves tab references (ids, or absolute paths of open files) against a layout snapshot, in order and without
 * duplicates. With `single`, a path must match exactly one tab (a file and its diff are two tabs). With `inGroup`,
 * a path only matches tabs of that group; ids always match.
 */
export function resolveRefs(
  refs: readonly string[],
  groups: readonly GroupSnap[],
  single: boolean,
  inGroup?: number,
): RefResult {
  const all = groups.flatMap((g) => g.tabs);
  const picked: TabSnap[] = [];
  const add = (t: TabSnap): void => {
    if (!picked.includes(t)) picked.push(t);
  };
  for (const ref of refs) {
    if (TAB_ID.test(ref)) {
      const t = all.find((x) => x.id === ref);
      if (t === undefined) return { ok: false, error: `unknown tab ${ref} (ids change when tabs move: call list_tabs again)` };
      add(t);
      continue;
    }
    const matches = all.filter(
      (x) => x.path !== undefined && (inGroup === undefined || x.group === inGroup) && samePath(x.path, ref),
    );
    if (matches.length === 0) return { ok: false, error: `no open tab shows ${ref}` };
    if (single && matches.length > 1) {
      const where = matches.map((m) => `${m.kind} in group ${m.group}`).join(', ');
      return { ok: false, error: `${ref} matches ${matches.length} tabs (${where}); use the tab id from list_tabs` };
    }
    matches.forEach(add);
  }
  return { ok: true, tabs: picked };
}

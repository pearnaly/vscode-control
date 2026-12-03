import { describe, expect, it } from 'vitest';
import { placeInPart, reorderPlan } from '../../../extension/src/tabs/reorderPlan';

type T = { id: string; pinned: boolean };
const tabs = (...ids: string[]): T[] => ids.map((id) => ({ id: id.replace('*', ''), pinned: id.endsWith('*') }));

/** Applies the moves like VS Code does and checks that none crosses the pinned boundary. */
function apply(current: T[], moves: Array<{ id: string; position: number }>): string[] {
  const order = current.map((t) => t.id);
  const pinned = new Set(current.filter((t) => t.pinned).map((t) => t.id));
  for (const m of moves) {
    order.splice(order.indexOf(m.id), 1);
    order.splice(m.position - 1, 0, m.id);
    const inPinnedRange = m.position <= pinned.size;
    expect(inPinnedRange, `${m.id} moved to ${m.position} across the pinned boundary`).toBe(pinned.has(m.id));
  }
  return order;
}

describe('reorderPlan', () => {
  it('puts the wanted tabs first, the rest keep their order', () => {
    const current = tabs('a', 'b', 'c', 'd');
    const moves = reorderPlan(current, ['d', 'b']);
    expect(apply(current, moves)).toEqual(['d', 'b', 'a', 'c']);
  });

  it('reverses a whole group', () => {
    const current = tabs('a', 'b', 'c', 'd');
    expect(apply(current, reorderPlan(current, ['d', 'c', 'b', 'a']))).toEqual(['d', 'c', 'b', 'a']);
  });

  it('makes no moves when the order is already right', () => {
    expect(reorderPlan(tabs('a', 'b', 'c'), ['a', 'b'])).toEqual([]);
  });

  it('keeps the pinned tabs in front and never crosses the boundary', () => {
    const current = tabs('P*', 'a', 'b');
    const moves = reorderPlan(current, ['b']);
    expect(moves).toEqual([{ id: 'b', position: 2 }]);
    expect(apply(current, moves)).toEqual(['P', 'b', 'a']);
  });

  it('orders wanted pinned tabs among the pinned and the rest among the unpinned', () => {
    const current = tabs('p1*', 'p2*', 'a', 'b', 'c');
    const moves = reorderPlan(current, ['c', 'p2', 'a']);
    expect(apply(current, moves)).toEqual(['p2', 'p1', 'c', 'a', 'b']);
  });

  it('refuses a tab that is not in the group', () => {
    expect(() => reorderPlan(tabs('a'), ['x'])).toThrow('x is not in this group');
  });

  it('refuses a tab listed twice', () => {
    expect(() => reorderPlan(tabs('a', 'b'), ['a', 'b', 'a'])).toThrow('a is listed twice');
  });
});

/**
 * Moves tabs into a group the way move_tabs does with an index: each tab lands where VS Code puts it (a pinned tab
 * at the end of the pinned part, an unpinned one at the end), then goes to the position placeInPart gives.
 */
function moveInto(target: T[], moving: T[], index: number): { order: string[]; clamped: string[] } {
  const group = [...target];
  const clamped: string[] = [];
  let next = index;
  for (const tab of moving) {
    const pinnedCount = group.filter((t) => t.pinned).length;
    group.splice(tab.pinned ? pinnedCount : group.length, 0, tab);
    const place = placeInPart(next, tab.pinned, pinnedCount + (tab.pinned ? 1 : 0), group.length);
    if (place.clamped) clamped.push(tab.id);
    group.splice(group.indexOf(tab), 1);
    group.splice(place.position - 1, 0, tab);
    expect(place.position <= group.filter((t) => t.pinned).length, `${tab.id} crossed the pinned boundary`).toBe(tab.pinned);
    next = place.next;
  }
  return { order: group.map((t) => t.id), clamped };
}

describe('placeInPart', () => {
  it('keeps the order of a multi-tab move that is clamped behind the pinned tabs', () => {
    expect(moveInto(tabs('P1*', 'P2*', 'P3*', 'U1'), tabs('A', 'B'), 1)).toEqual({
      order: ['P1', 'P2', 'P3', 'A', 'B', 'U1'],
      clamped: ['A'],
    });
  });

  it('places the tabs one after the other from the index on', () => {
    expect(moveInto(tabs('U1', 'U2', 'U3'), tabs('A', 'B'), 2)).toEqual({
      order: ['U1', 'A', 'B', 'U2', 'U3'],
      clamped: [],
    });
  });

  it('keeps the order when the index is beyond the end', () => {
    expect(moveInto(tabs('U1'), tabs('A', 'B'), 5)).toEqual({ order: ['U1', 'A', 'B'], clamped: ['A'] });
  });

  it('places pinned tabs among the pinned ones, in order', () => {
    expect(moveInto(tabs('P1*', 'U1'), tabs('PA*', 'PB*'), 1)).toEqual({
      order: ['PA', 'PB', 'P1', 'U1'],
      clamped: [],
    });
  });

  it('continues behind the pinned part after a pinned tab', () => {
    expect(moveInto(tabs('P1*', 'U1'), tabs('PA*', 'A'), 1)).toEqual({ order: ['PA', 'P1', 'A', 'U1'], clamped: ['A'] });
  });

  it('gives the position, whether it was clamped, and where the next tab goes', () => {
    expect(placeInPart(1, false, 3, 5)).toEqual({ position: 4, clamped: true, next: 5 });
    expect(placeInPart(5, false, 3, 5)).toEqual({ position: 5, clamped: false, next: 6 });
    expect(placeInPart(4, true, 2, 5)).toEqual({ position: 2, clamped: true, next: 3 });
    expect(placeInPart(1, true, 2, 5)).toEqual({ position: 1, clamped: false, next: 2 });
  });
});

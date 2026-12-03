/**
 * Where a tab that is now in the group goes when move_tabs wants it at 1-based position `wanted`: within its own
 * part (pinned tabs first), since VS Code pins a tab moved among the pinned ones and unpins a pinned tab moved after
 * them. `pinnedCount` and `length` count the tab itself. `next` is the wanted position of the following tab: right
 * after this one, so a multi-tab move keeps its order even when the first tab was clamped.
 */
export function placeInPart(
  wanted: number,
  pinned: boolean,
  pinnedCount: number,
  length: number,
): { position: number; clamped: boolean; next: number } {
  const [low, high] = pinned ? [1, pinnedCount] : [pinnedCount + 1, length];
  const position = Math.min(Math.max(wanted, low), high);
  return { position, clamped: position !== wanted, next: position + 1 };
}

/**
 * The moves (1-based target position per tab, in execution order) that give the group this order: the wanted
 * pinned tabs (in the wanted order), the other pinned tabs, the wanted unpinned tabs (in the wanted order), the
 * other unpinned tabs; the others keep their current order. Each move removes the tab and inserts it at `position`,
 * like VS Code's `moveActiveEditor { to: "position", by: "tab" }`.
 *
 * VS Code's moves carry the pinned boundary with the tab (a tab moved into the pinned range becomes pinned, one
 * moved out becomes unpinned), so a pinned tab is only ever placed among the pinned ones, an unpinned tab among the
 * unpinned ones: no move changes a tab's pinned state.
 *
 * Ids are unique (the registry gives every tab object its own).
 */
export function reorderPlan(
  current: ReadonlyArray<{ id: string; pinned: boolean }>,
  wanted: readonly string[],
): Array<{ id: string; position: number }> {
  const ids = current.map((t) => t.id);
  const pinnedOf = new Map(current.map((t) => [t.id, t.pinned]));
  const seen = new Set<string>();
  for (const id of wanted) {
    if (seen.has(id)) throw new Error(`${id} is listed twice`);
    if (!pinnedOf.has(id)) throw new Error(`${id} is not in this group`);
    seen.add(id);
  }
  const wantedPinned = wanted.filter((id) => pinnedOf.get(id) === true);
  const wantedUnpinned = wanted.filter((id) => pinnedOf.get(id) !== true);
  const otherPinned = current.filter((t) => t.pinned && !seen.has(t.id)).map((t) => t.id);
  const otherUnpinned = current.filter((t) => !t.pinned && !seen.has(t.id)).map((t) => t.id);
  const target = [...wantedPinned, ...otherPinned, ...wantedUnpinned, ...otherUnpinned];

  const order = [...ids];
  const moves: Array<{ id: string; position: number }> = [];
  target.forEach((id, i) => {
    if (order[i] === id) return;
    order.splice(order.indexOf(id), 1);
    order.splice(i, 0, id);
    moves.push({ id, position: i + 1 });
  });
  return moves;
}

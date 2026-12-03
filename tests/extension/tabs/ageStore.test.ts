import { describe, expect, it } from 'vitest';
import { AgeStore, MAX_ENTRIES, MOVE_WINDOW_MS, PRUNE_AFTER_MS } from '../../../extension/src/tabs/ageStore';

function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

describe('AgeStore', () => {
  it('records when a tab was opened and last used', () => {
    const c = clock();
    const s = new AgeStore(undefined, c.now);
    s.opened('k');
    c.advance(500);
    s.used('k');
    expect(s.get('k')).toEqual({ openedAt: 1_000_000, lastUsedAt: 1_000_500 });
  });

  it('does not know when a tab that was already open was opened', () => {
    const s = new AgeStore(undefined, clock().now);
    s.present('k');
    expect(s.get('k')).toEqual({});
  });

  it('keeps the times of a tab that is closed and opened again within the move window', () => {
    const c = clock();
    const s = new AgeStore(undefined, c.now);
    s.opened('k');
    s.openedByClaude('k');
    c.advance(10_000);
    s.closed('k');
    c.advance(MOVE_WINDOW_MS);
    s.opened('k');
    expect(s.get('k')).toEqual({ openedAt: 1_000_000, openedByClaude: true });
  });

  it('keeps the times when a move reports the open before the close (VS Code order)', () => {
    const c = clock();
    const s = new AgeStore(undefined, c.now);
    s.opened('k');
    s.openedByClaude('k');
    c.advance(10_000);
    s.opened('k');
    s.closed('k');
    expect(s.get('k')).toEqual({ openedAt: 1_000_000, openedByClaude: true });
    c.advance(PRUNE_AFTER_MS + 1);
    s.prune();
    expect(s.get('k')).toBeDefined();
  });

  it('keeps the times when a second copy of the tab is opened', () => {
    const c = clock();
    const s = new AgeStore(undefined, c.now);
    s.opened('k');
    c.advance(10_000);
    s.opened('k');
    expect(s.get('k')).toEqual({ openedAt: 1_000_000 });
  });

  it('is not closed while another copy of the tab is open', () => {
    const c = clock();
    const s = new AgeStore(undefined, c.now);
    s.opened('k');
    s.opened('k');
    s.closed('k');
    c.advance(PRUNE_AFTER_MS + 1);
    s.prune();
    expect(s.get('k')).toEqual({ openedAt: 1_000_000 });
    s.closed('k');
    c.advance(PRUNE_AFTER_MS + 1);
    s.prune();
    expect(s.get('k')).toBeUndefined();
  });

  it('keeps the openedAt of a stored entry that was not closed when the tab is opened', () => {
    const s = new AgeStore({ k: { openedAt: 42 } }, clock().now);
    s.opened('k');
    expect(s.get('k')).toEqual({ openedAt: 42 });
  });

  it('starts afresh when a closed tab is opened again later', () => {
    const c = clock();
    const s = new AgeStore(undefined, c.now);
    s.opened('k');
    s.openedByClaude('k');
    s.closed('k');
    c.advance(MOVE_WINDOW_MS + 1);
    s.opened('k');
    expect(s.get('k')).toEqual({ openedAt: 1_000_000 + MOVE_WINDOW_MS + 1 });
  });

  it('starts with the use time only when a tab long closed is used', () => {
    const c = clock();
    const s = new AgeStore(undefined, c.now);
    s.opened('k');
    s.openedByClaude('k');
    s.closed('k');
    c.advance(MOVE_WINDOW_MS + 1);
    s.used('k');
    expect(s.get('k')).toEqual({ lastUsedAt: 1_000_000 + MOVE_WINDOW_MS + 1 });
  });

  it('keeps the times when a tab closed a moment ago is used', () => {
    const c = clock();
    const s = new AgeStore(undefined, c.now);
    s.opened('k');
    s.closed('k');
    c.advance(MOVE_WINDOW_MS);
    s.used('k');
    expect(s.get('k')).toEqual({ openedAt: 1_000_000, lastUsedAt: 1_000_000 + MOVE_WINDOW_MS });
  });

  it('creates an entry for a tab that is used without having been seen', () => {
    const s = new AgeStore(undefined, clock().now);
    s.used('k');
    expect(s.get('k')).toEqual({ lastUsedAt: 1_000_000 });
  });

  describe('claudeClosed (the last tab of a key that Claude opened closed)', () => {
    /** The user has the file open; Claude opened a second copy and closes it again. */
    function userAndClaudeCopy() {
      const c = clock();
      const s = new AgeStore(undefined, c.now);
      s.opened('k');
      c.advance(100);
      s.opened('k');
      s.openedByClaude('k');
      s.closed('k');
      return { c, s };
    }

    it("hides the flag at once, so the user's remaining copy is not listed as opened by Claude", () => {
      const { s } = userAndClaudeCopy();
      s.claudeClosed('k');
      expect(s.get('k')).toEqual({ openedAt: 1_000_000 });
      expect(s.toJSON()).toEqual({ k: { openedAt: 1_000_000 } });
    });

    it('drops the flag for good when no copy opens within the move window', () => {
      const { c, s } = userAndClaudeCopy();
      s.claudeClosed('k');
      c.advance(MOVE_WINDOW_MS + 1);
      expect(s.get('k')).toEqual({ openedAt: 1_000_000 });
      s.opened('k');
      expect(s.get('k')).toEqual({ openedAt: 1_000_000 });
      expect(s.toJSON()).toEqual({ k: { openedAt: 1_000_000 } });
    });

    it('keeps the flag when a copy opens within the move window (a move reported close-first)', () => {
      const { c, s } = userAndClaudeCopy();
      s.claudeClosed('k');
      c.advance(MOVE_WINDOW_MS);
      s.opened('k');
      expect(s.get('k')).toEqual({ openedAt: 1_000_000, openedByClaude: true });
      c.advance(MOVE_WINDOW_MS + 1);
      expect(s.get('k')).toEqual({ openedAt: 1_000_000, openedByClaude: true });
      expect(s.toJSON()).toEqual({ k: { openedAt: 1_000_000, openedByClaude: true } });
    });

    it('shows the flag again when Claude opens the key again', () => {
      const { c, s } = userAndClaudeCopy();
      s.claudeClosed('k');
      c.advance(MOVE_WINDOW_MS + 1);
      s.opened('k');
      s.openedByClaude('k');
      expect(s.get('k')).toEqual({ openedAt: 1_000_000, openedByClaude: true });
      s.claudeClosed('k');
      s.openedByClaude('k');
      c.advance(MOVE_WINDOW_MS + 1);
      expect(s.get('k')).toEqual({ openedAt: 1_000_000, openedByClaude: true });
    });

    it('does nothing for a key without the flag', () => {
      const c = clock();
      const s = new AgeStore(undefined, c.now);
      s.opened('k');
      s.claudeClosed('k');
      s.openedByClaude('k');
      c.advance(MOVE_WINDOW_MS + 1);
      expect(s.get('k')).toEqual({ openedAt: 1_000_000, openedByClaude: true });
      s.claudeClosed('unknown');
      expect(s.get('unknown')).toBeUndefined();
    });
  });

  describe('stored openedByClaude flags at start-up', () => {
    it('lists the keys whose entry carries the flag', () => {
      const s = new AgeStore({ a: { openedByClaude: true }, b: { openedAt: 1 }, c: { openedAt: 2, openedByClaude: true } }, clock().now);
      expect(s.claudeKeys().sort()).toEqual(['a', 'c']);
    });

    it('drops a flag at once and for good, keeping the times (several copies are open: whose was it?)', () => {
      const c = clock();
      const s = new AgeStore({ k: { openedAt: 5, lastUsedAt: 6, openedByClaude: true } }, c.now);
      s.present('k');
      s.present('k');
      s.dropClaudeFlag('k');
      expect(s.get('k')).toEqual({ openedAt: 5, lastUsedAt: 6 });
      expect(s.claudeKeys()).toEqual([]);
      s.opened('k'); // a reopen does not bring it back, unlike after claudeClosed
      c.advance(MOVE_WINDOW_MS + 1);
      expect(s.get('k')).toEqual({ openedAt: 5, lastUsedAt: 6 });
      expect(s.toJSON()).toEqual({ k: { openedAt: 5, lastUsedAt: 6 } });
    });

    it('also ends a pending claudeClosed, and ignores keys without the flag or without an entry', () => {
      const c = clock();
      const s = new AgeStore(undefined, c.now);
      s.opened('k');
      s.openedByClaude('k');
      s.claudeClosed('k');
      s.dropClaudeFlag('k');
      s.opened('k');
      expect(s.get('k')).toEqual({ openedAt: 1_000_000 });
      s.dropClaudeFlag('k');
      s.dropClaudeFlag('unknown');
      expect(s.get('unknown')).toBeUndefined();
    });
  });

  it('settles the tabs that are not open after start-up', () => {
    const c = clock();
    const s = new AgeStore({ gone: { openedAt: 1 }, here: { openedAt: 2 } }, c.now);
    s.present('here');
    s.settle();
    c.advance(PRUNE_AFTER_MS + 1);
    s.prune();
    expect(s.get('gone')).toBeUndefined();
    expect(s.get('here')).toEqual({ openedAt: 2 });
  });

  describe('resync', () => {
    it('rebuilds the open counts: a key listed twice stays open until both copies are closed', () => {
      const c = clock();
      const s = new AgeStore(undefined, c.now);
      s.opened('k');
      s.opened('k');
      s.opened('k');
      s.resync(['k', 'k']);
      s.closed('k');
      c.advance(PRUNE_AFTER_MS + 1);
      s.prune();
      expect(s.get('k')).toEqual({ openedAt: 1_000_000 });
      s.closed('k');
      c.advance(PRUNE_AFTER_MS + 1);
      s.prune();
      expect(s.get('k')).toBeUndefined();
    });

    it('marks entries that are no longer open as closed', () => {
      const c = clock();
      const s = new AgeStore(undefined, c.now);
      s.opened('gone');
      s.opened('here');
      s.resync(['here']);
      c.advance(PRUNE_AFTER_MS + 1);
      s.prune();
      expect(s.get('gone')).toBeUndefined();
      expect(s.get('here')).toEqual({ openedAt: 1_000_000 });
    });

    it('keeps the close time of an entry that is still closed', () => {
      const c = clock();
      const s = new AgeStore(undefined, c.now);
      s.opened('old');
      s.closed('old');
      c.advance(PRUNE_AFTER_MS);
      s.resync([]);
      c.advance(1);
      s.prune();
      expect(s.get('old')).toBeUndefined();
    });

    it('reopens entries that are open again', () => {
      const c = clock();
      const s = new AgeStore(undefined, c.now);
      s.opened('k');
      s.closed('k');
      c.advance(PRUNE_AFTER_MS + 1);
      s.resync(['k']);
      s.prune();
      expect(s.get('k')).toEqual({ openedAt: 1_000_000 });
    });

    it('creates an entry for an open key it has never seen', () => {
      const s = new AgeStore(undefined, clock().now);
      s.resync(['new']);
      expect(s.get('new')).toEqual({});
    });

    it('drops the counts of tabs that are not listed', () => {
      const c = clock();
      const s = new AgeStore(undefined, c.now);
      s.opened('k');
      s.opened('k');
      s.resync([]);
      s.opened('k');
      s.closed('k');
      c.advance(PRUNE_AFTER_MS + 1);
      s.prune();
      expect(s.get('k')).toBeUndefined();
    });
  });

  it('prunes tabs closed longer than the prune age', () => {
    const c = clock();
    const s = new AgeStore(undefined, c.now);
    s.opened('old');
    s.closed('old');
    s.opened('open');
    c.advance(PRUNE_AFTER_MS + 1);
    s.prune();
    expect(s.get('old')).toBeUndefined();
    expect(s.get('open')).toBeDefined();
  });

  it('caps the number of entries by dropping the closed ones with the oldest activity, never an open one', () => {
    const c = clock();
    const s = new AgeStore(undefined, c.now);
    s.opened('open');
    for (let i = 0; i < MAX_ENTRIES + 5; i++) {
      c.advance(10);
      s.opened(`k${i}`);
      s.closed(`k${i}`);
    }
    s.prune();
    expect(Object.keys(s.toJSON())).toHaveLength(MAX_ENTRIES);
    expect(s.get('open')).toBeDefined();
    expect(s.get('k0')).toBeUndefined();
    expect(s.get('k5')).toBeUndefined();
    expect(s.get('k6')).toBeDefined();
    expect(s.get(`k${MAX_ENTRIES + 4}`)).toBeDefined();
  });

  it('never drops open tabs to meet the cap', () => {
    const c = clock();
    const s = new AgeStore(undefined, c.now);
    for (let i = 0; i < MAX_ENTRIES + 5; i++) {
      c.advance(10);
      s.opened(`k${i}`);
    }
    s.prune();
    expect(Object.keys(s.toJSON())).toHaveLength(MAX_ENTRIES + 5);
  });

  it('round-trips through JSON and ignores malformed stored data', () => {
    const c = clock();
    const s = new AgeStore(undefined, c.now);
    s.opened('k');
    s.openedByClaude('k');
    const restored = new AgeStore(JSON.parse(JSON.stringify(s.toJSON())), c.now);
    expect(restored.get('k')).toEqual({ openedAt: 1_000_000, openedByClaude: true });
    const bad = new AgeStore({ a: 'x', b: { openedAt: 'yesterday' }, c: { openedAt: 5 } }, c.now);
    expect(bad.get('a')).toBeUndefined();
    expect(bad.get('b')).toEqual({});
    expect(bad.get('c')).toEqual({ openedAt: 5 });
    expect(new AgeStore(null, c.now).toJSON()).toEqual({});
  });

  it('drops stored times that are out of range or not whole numbers', () => {
    const s = new AgeStore(
      { k: { openedAt: 1e300, lastUsedAt: -5, closedAt: 1.5 }, j: { openedAt: 8.64e15 + 1 }, ok: { openedAt: 8.64e15 } },
      clock().now,
    );
    expect(s.get('k')).toEqual({});
    expect(s.get('j')).toEqual({});
    expect(s.get('ok')).toEqual({ openedAt: 8.64e15 });
  });

  it('treats a key like __proto__ as any other', () => {
    const s = new AgeStore(JSON.parse('{"__proto__":{"openedAt":7}}'), clock().now);
    expect(s.get('__proto__')).toEqual({ openedAt: 7 });
    expect(s.get('toString')).toBeUndefined();
    expect(({} as { openedAt?: number }).openedAt).toBeUndefined();
  });
});

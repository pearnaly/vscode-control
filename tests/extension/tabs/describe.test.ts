import { describe, expect, it } from 'vitest';
import type { AgeView } from '../../../extension/src/tabs/ageStore';
import { describeLayout, lastUsedChatTab, thisChatTab } from '../../../extension/src/tabs/describe';
import type { GroupSnap, TabSnap } from '../../../extension/src/tabs/types';

const tab = (over: Partial<TabSnap>): TabSnap => ({
  id: 't1', key: 'k1', kind: 'file', label: 'a.ts', unsaved: false, pinned: false, preview: false, visible: false,
  index: 0, group: 1, ...over,
});

const groups: GroupSnap[] = [
  { group: 1, active: false, tabs: [tab({ id: 't1', key: 'chat-old', kind: 'claude-chat', label: 'Old', visible: true })] },
  {
    group: 2,
    active: true,
    tabs: [
      tab({ id: 't2', key: 'chat-me', kind: 'claude-chat', label: 'Me', visible: true, group: 2 }),
      tab({ id: 't3', key: 'file-a', path: 'C:\\x\\a.ts', pinned: true, unsaved: true, index: 1, group: 2 }),
    ],
  },
];

describe('thisChatTab', () => {
  it('without usage times, is the visible chat of the active group', () => {
    expect(thisChatTab(groups)?.id).toBe('t2');
  });

  it('is the visible chat that was used last', () => {
    const ages = (t: TabSnap): AgeView | undefined =>
      t.id === 't1' ? { lastUsedAt: 2000 } : t.id === 't2' ? { lastUsedAt: 1000 } : undefined;
    expect(thisChatTab(groups, ages)?.id).toBe('t1');
  });

  it('prefers a chat with a known use time over one without', () => {
    const ages = (t: TabSnap): AgeView | undefined => (t.id === 't1' ? { lastUsedAt: 5 } : undefined);
    expect(thisChatTab(groups, ages)?.id).toBe('t1');
  });

  it('on a tie falls back to the visible chat of the active group', () => {
    const ages = (): AgeView => ({ lastUsedAt: 1000 });
    expect(thisChatTab(groups, ages)?.id).toBe('t2');
  });

  it('on a tie without an active chat group takes the first visible chat', () => {
    const inactive: GroupSnap[] = groups.map((g) => ({ ...g, active: false }));
    expect(thisChatTab(inactive)?.id).toBe('t1');
  });

  it('is undefined when the only chat is hidden', () => {
    const hidden: GroupSnap[] = [
      {
        group: 1,
        active: true,
        tabs: [tab({ id: 't1', kind: 'claude-chat' }), tab({ id: 't2', index: 1, visible: true })],
      },
    ];
    expect(thisChatTab(hidden)).toBeUndefined();
  });

  it('is undefined without chats', () => {
    expect(thisChatTab([{ group: 1, active: true, tabs: [tab({})] }])).toBeUndefined();
  });
});

describe('lastUsedChatTab', () => {
  /** The user clicked a file in the chat's group: the chat t1 is hidden; t3 is another chat, in front in group 2. */
  const hiddenChat: GroupSnap[] = [
    {
      group: 1,
      active: true,
      tabs: [
        tab({ id: 't1', key: 'chat-me', kind: 'claude-chat', label: 'Me' }),
        tab({ id: 't2', key: 'file-a', index: 1, visible: true }),
      ],
    },
    { group: 2, active: false, tabs: [tab({ id: 't3', key: 'chat-old', kind: 'claude-chat', label: 'Old', visible: true, group: 2 })] },
  ];

  it('is the chat used last, also when it is hidden behind another tab', () => {
    const ages = (t: TabSnap): AgeView | undefined =>
      t.id === 't1' ? { lastUsedAt: 2000 } : t.id === 't3' ? { lastUsedAt: 1000 } : { lastUsedAt: 3000 };
    expect(lastUsedChatTab(hiddenChat, ages)?.id).toBe('t1');
    expect(thisChatTab(hiddenChat, ages)?.id).toBe('t3'); // thisChat only knows visible chats
  });

  it('is a visible chat when that one was used last', () => {
    const ages = (t: TabSnap): AgeView | undefined => (t.id === 't3' ? { lastUsedAt: 5 } : t.id === 't1' ? { lastUsedAt: 4 } : undefined);
    expect(lastUsedChatTab(hiddenChat, ages)?.id).toBe('t3');
  });

  it('ignores chats without a known use time', () => {
    const ages = (t: TabSnap): AgeView | undefined => (t.id === 't3' ? { lastUsedAt: 5 } : undefined);
    expect(lastUsedChatTab(hiddenChat, ages)?.id).toBe('t3');
  });

  it('is undefined when no chat has a known use time: it does not guess', () => {
    expect(lastUsedChatTab(hiddenChat)).toBeUndefined();
    expect(lastUsedChatTab(hiddenChat, () => ({ openedAt: 1 }))).toBeUndefined();
  });

  it('on a tie prefers the chat in the active group, else the first', () => {
    const same = (): AgeView => ({ lastUsedAt: 1000 });
    expect(lastUsedChatTab(hiddenChat, same)?.id).toBe('t1');
    const inactive: GroupSnap[] = [hiddenChat[1]!, { ...hiddenChat[0]!, group: 3, active: false }];
    expect(lastUsedChatTab(inactive, same)?.id).toBe('t3');
  });

  it('is undefined without chats', () => {
    expect(lastUsedChatTab([{ group: 1, active: true, tabs: [tab({})] }], () => ({ lastUsedAt: 1 }))).toBeUndefined();
  });
});

describe('describeLayout', () => {
  it('lists groups and tabs with only the flags that are true and the known times', () => {
    const ages = (t: TabSnap): AgeView | undefined =>
      t.key === 'file-a' ? { openedAt: Date.UTC(2026, 10, 22, 10, 1), openedByClaude: true } : undefined;
    const json = JSON.parse(describeLayout({ windowName: 'W', groups, ages, thisChatId: 't2' }));
    expect(json).toEqual({
      window: 'W',
      groups: [
        { group: 1, active: false, tabs: [{ id: 't1', kind: 'claude-chat', label: 'Old', visible: true }] },
        {
          group: 2,
          active: true,
          tabs: [
            { id: 't2', kind: 'claude-chat', label: 'Me', visible: true, thisChat: true },
            {
              id: 't3', kind: 'file', label: 'a.ts', path: 'C:\\x\\a.ts', unsaved: true, pinned: true,
              openedAt: '2026-11-22T10:01:00Z', openedByClaude: true,
            },
          ],
        },
      ],
    });
  });

  it('lists the groups in grid order whatever order they arrive in (VS Code reports them in creation order)', () => {
    const [first, second] = groups as [GroupSnap, GroupSnap];
    const third: GroupSnap = { group: 3, active: false, tabs: [tab({ id: 't4', key: 'file-b', group: 3 })] };
    const arrived = [first, third, second];
    const json = JSON.parse(describeLayout({ windowName: 'W', groups: arrived, ages: () => undefined, thisChatId: undefined }));
    expect(json.groups.map((g: { group: number }) => g.group)).toEqual([1, 2, 3]);
    expect(arrived.map((g) => g.group)).toEqual([1, 3, 2]); // the caller's array is left alone
  });

  it('writes times without milliseconds and never throws on a bad time', () => {
    const ages = (t: TabSnap): AgeView | undefined =>
      t.id === 't2'
        ? { openedAt: Date.UTC(2026, 10, 22, 10, 1, 2, 345), lastUsedAt: 1e300 }
        : t.id === 't3'
          ? { openedAt: Number.NaN, lastUsedAt: 8.64e15 + 1 }
          : undefined;
    const text = describeLayout({ windowName: 'W', groups, ages, thisChatId: undefined });
    const tabs = JSON.parse(text).groups[1].tabs;
    expect(tabs[0].openedAt).toBe('2026-11-22T10:01:02Z');
    expect(tabs[0].lastUsedAt).toBeUndefined();
    expect(tabs[1].openedAt).toBeUndefined();
    expect(tabs[1].lastUsedAt).toBeUndefined();
  });

  describe('size budget', () => {
    const many = (n: number): GroupSnap[] => [
      { group: 1, active: false, tabs: [tab({ id: 't0', key: 'c', kind: 'claude-chat', label: 'Chat', visible: true })] },
      {
        group: 2,
        active: true,
        tabs: Array.from({ length: n }, (_, i) =>
          tab({
            id: `t${i + 1}`, key: `f${i}`, label: `file-with-a-longish-name-${i}.ts`, group: 2, index: i,
            path: `C:\\Users\\someone\\projects\\a-deeply\\nested\\folder\\file-with-a-longish-name-${i}.ts`,
            visible: i === 0,
          }),
        ),
      },
    ];
    const withTimes = (): AgeView => ({ openedAt: Date.UTC(2026, 10, 22, 10, 1), lastUsedAt: Date.UTC(2026, 10, 22, 10, 2) });

    it('drops the times first, keeping every tab', () => {
      const g = many(40);
      const full = describeLayout({ windowName: 'W', groups: g, ages: withTimes, thisChatId: 't0', maxChars: 1e9 });
      const max = full.length - 100;
      const text = describeLayout({ windowName: 'W', groups: g, ages: withTimes, thisChatId: 't0', maxChars: max });
      expect(text.length).toBeLessThanOrEqual(max);
      expect(text).not.toContain('openedAt');
      expect(text).not.toContain('omitted');
      expect(JSON.parse(text).groups[1].tabs).toHaveLength(40);
    });

    it('drops tabs from the largest group when that is not enough, and stays valid JSON', () => {
      const g = many(150);
      const text = describeLayout({ windowName: 'W', groups: g, ages: withTimes, thisChatId: 't0' });
      expect(text.length).toBeLessThanOrEqual(19_000);
      const json = JSON.parse(text);
      expect(json.groups[1].omitted).toBeGreaterThan(0);
      expect(json.groups[1].tabs.length + json.groups[1].omitted).toBe(150);
      expect(json.groups[0].omitted).toBeUndefined();
      expect(json.groups[0].tabs).toHaveLength(1);
      // from the end: what is left is a prefix, and the visible tab is still there
      expect(json.groups[1].tabs[0].id).toBe('t1');
      expect(json.groups[1].tabs[0].visible).toBe(true);
    });

    it('never drops the visible tab or the this-chat tab', () => {
      const g = many(150);
      g[1]!.tabs[149]!.visible = true;
      g[1]!.tabs[0]!.visible = false;
      const text = describeLayout({ windowName: 'W', groups: g, ages: () => undefined, thisChatId: 't148', maxChars: 3000 });
      const ids = (JSON.parse(text).groups[1].tabs as Array<{ id: string }>).map((t) => t.id);
      expect(ids).toContain('t150');
      expect(ids).toContain('t148');
    });

    describe('long labels', () => {
      const long = (i: number): string => `${i}-${'x'.repeat(1998)}`;
      /** 4 groups of 5 tabs with 2 000-character labels; the first tab of each group is in front. */
      const wide = (): GroupSnap[] =>
        [1, 2, 3, 4].map((group) => ({
          group,
          active: group === 1,
          tabs: Array.from({ length: 5 }, (_, i) =>
            tab({ id: `t${group * 10 + i}`, key: `k${group}-${i}`, label: long(i), group, index: i, visible: i === 0 }),
          ),
        }));

      it('shortens labels over 80 characters as a last resort, after dropping the other tabs', () => {
        const text = describeLayout({ windowName: 'W', groups: wide(), ages: () => undefined, thisChatId: undefined, maxChars: 5000 });
        expect(text.length).toBeLessThanOrEqual(5000);
        const json = JSON.parse(text);
        for (const g of json.groups) {
          expect(g.omitted).toBe(4);
          expect(g.tabs).toHaveLength(1);
          expect(g.tabs[0].label).toHaveLength(80);
          expect(g.tabs[0].label.endsWith('…')).toBe(true);
          expect(g.tabs[0].label.startsWith('0-xxx')).toBe(true);
        }
      });

      it('leaves labels of 80 characters or fewer alone', () => {
        const g = wide();
        g[0]!.tabs[0]!.label = 'y'.repeat(80);
        const text = describeLayout({ windowName: 'W', groups: g, ages: () => undefined, thisChatId: undefined, maxChars: 5000 });
        expect(JSON.parse(text).groups[0].tabs[0].label).toBe('y'.repeat(80));
      });

      it('does not cut a character in two', () => {
        const g = wide();
        g[0]!.tabs[0]!.label = `${'y'.repeat(78)}😀${'z'.repeat(50)}`;
        const text = describeLayout({ windowName: 'W', groups: g, ages: () => undefined, thisChatId: undefined, maxChars: 5000 });
        expect(JSON.parse(text).groups[0].tabs[0].label).toBe(`${'y'.repeat(78)}…`);
      });

      it('is still valid JSON when even that cannot fit', () => {
        const text = describeLayout({ windowName: 'W', groups: wide(), ages: () => undefined, thisChatId: undefined, maxChars: 100 });
        expect(text.length).toBeGreaterThan(100);
        expect(JSON.parse(text).groups).toHaveLength(4);
      });
    });

    it('stays within the budget with the 6- and 7-digit ids of a random base', () => {
      for (const base of [100_000, 899_999, 9_999_000]) {
        const g = many(300);
        for (const t of g.flatMap((x) => x.tabs)) t.id = `t${base + Number(t.id.slice(1))}`;
        const text = describeLayout({ windowName: 'W', groups: g, ages: withTimes, thisChatId: `t${base}` });
        expect(text.length).toBeLessThanOrEqual(19_000);
        const json = JSON.parse(text);
        expect(json.groups[0].tabs[0]).toMatchObject({ id: `t${base}`, thisChat: true });
        expect(json.groups[1].tabs.length + json.groups[1].omitted).toBe(300);
      }
    });

    it('honours a custom maxChars', () => {
      const text = describeLayout({ windowName: 'W', groups: many(150), ages: () => undefined, thisChatId: undefined, maxChars: 5000 });
      expect(text.length).toBeLessThanOrEqual(5000);
      expect(JSON.parse(text).groups[1].omitted).toBeGreaterThan(0);
    });
  });
});

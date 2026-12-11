import { describe, expect, it } from 'vitest';
import {
  ambiguityMessage,
  formatLocalTime,
  matchTitle,
  projectSlug,
  titleFromTail,
  type SessionInfo,
} from '../../../extension/src/chat/sessions';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const D = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const E = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

const custom = (title: string, id = A): string => JSON.stringify({ type: 'custom-title', sessionId: id, customTitle: title });
const ai = (title: string, id = A): string => JSON.stringify({ type: 'ai-title', sessionId: id, aiTitle: title });
const session = (id: string, title: string | undefined, lastActiveAt: number): SessionInfo => ({ id, title, lastActiveAt });

describe('projectSlug', () => {
  it.each([
    ['d:\\Data', 'd--Data'],
    ['C:\\Users\\me\\my.project', 'C--Users-me-my-project'],
    ['/home/me/src/app_1', '-home-me-src-app-1'],
    ['D:\\Données\\x', 'D--Donn-es-x'],
  ])('%s → %s', (input, slug) => {
    expect(projectSlug(input)).toBe(slug);
  });
});

describe('titleFromTail', () => {
  it('skips the first line of a cut tail', () => {
    const tail = `${custom('Half a line')}\n${ai('Whole line')}\n`;
    expect(titleFromTail(tail, true, A)).toBe('Whole line');
    expect(titleFromTail(tail, false, A)).toBe('Half a line');
  });

  it('skips lines that are not JSON', () => {
    expect(titleFromTail(`{"type":"ai-title" broken\n${ai('Good')}\nnot json -title"`, false, A)).toBe('Good');
  });

  it('prefers the newest custom title over any AI title', () => {
    expect(titleFromTail([ai('A1'), custom('C1'), ai('A2'), custom('C2'), ai('A3')].join('\n'), false, A)).toBe('C2');
  });

  it('uses the newest AI title when there is no custom title', () => {
    expect(titleFromTail([ai('A1'), ai('A2')].join('\n'), false, A)).toBe('A2');
  });

  it('returns undefined without a title entry', () => {
    // passes the cheap pre-filter (it contains -title") and parses, but is no title entry
    const line = JSON.stringify({ type: 'user', sessionId: A, customTitle: 'x', kind: 'sub-title' });
    expect(titleFromTail(line, false, A)).toBeUndefined();
  });

  it('accepts a title entry that has no sessionId', () => {
    expect(titleFromTail(JSON.stringify({ type: 'custom-title', customTitle: 'Anonymous' }), false, A)).toBe('Anonymous');
  });

  it('ignores entries of another session and empty titles; compares ids case-insensitively', () => {
    expect(titleFromTail([ai('Mine'), custom('Theirs', B), custom('   ')].join('\n'), false, A.toUpperCase())).toBe('Mine');
  });

  it('trims titles', () => {
    expect(titleFromTail(custom('  Spaced  '), false, A)).toBe('Spaced');
  });
});

describe('matchTitle', () => {
  const sessions = [
    session(A, 'Parser', 1000),
    session(B, 'Parser rewrite', 3000),
    session(C, 'Release notes', 2000),
    session(D, undefined, 4000),
    session(E, 'Release checklist', 5000),
  ];

  it('prefers an exact title (case-insensitive, trimmed) over titles containing it', () => {
    expect(matchTitle('  PARSER ', sessions)).toEqual({ kind: 'one', session: sessions[0] });
  });

  it('takes a unique part of a title', () => {
    expect(matchTitle('rewrite', sessions)).toEqual({ kind: 'one', session: sessions[1] });
  });

  it('returns all candidates of an ambiguous query, most recently active first', () => {
    expect(matchTitle('release', sessions)).toEqual({ kind: 'ambiguous', candidates: [sessions[4], sessions[2]] });
  });

  it('treats two equal titles as ambiguous', () => {
    const twins = [session(A, 'Same', 1), session(B, 'same', 2)];
    expect(matchTitle('same', twins)).toEqual({ kind: 'ambiguous', candidates: [twins[1], twins[0]] });
  });

  it('never matches an untitled conversation, and reports no match', () => {
    expect(matchTitle('undefined', sessions)).toEqual({ kind: 'none' });
  });

  it('counts runs of whitespace as one space', () => {
    expect(matchTitle('  parser \t  rewrite ', sessions)).toEqual({ kind: 'one', session: sessions[1] });
    expect(matchTitle('release notes', [session(A, 'Release   notes', 1)])).toEqual({
      kind: 'one',
      session: session(A, 'Release   notes', 1),
    });
  });

  it('takes a title pasted with its quotes, as the ambiguity list shows it', () => {
    expect(matchTitle('"Parser rewrite"', sessions)).toEqual({ kind: 'one', session: sessions[1] });
    expect(matchTitle(' "parser" ', sessions)).toEqual({ kind: 'one', session: sessions[0] });
  });

  it('matches whatever the Unicode normalization form of title and query', () => {
    const nfd = session(A, 'Donne\u0301es', 1); // "Données" with a combining accent
    expect(matchTitle('Donn\u00e9es', [nfd])).toEqual({ kind: 'one', session: nfd });
    expect(matchTitle('Donne\u0301es', [session(B, 'Donn\u00e9es', 1)]).kind).toBe('one');
  });

  it('reports no match for an empty query, also one that is only a pair of quotes', () => {
    expect(matchTitle('', sessions)).toEqual({ kind: 'none' });
    expect(matchTitle('  ', sessions)).toEqual({ kind: 'none' });
    expect(matchTitle('""', sessions)).toEqual({ kind: 'none' });
  });
});

describe('formatLocalTime', () => {
  it('formats local time as YYYY-MM-DD HH:MM', () => {
    expect(formatLocalTime(new Date(2026, 0, 2, 3, 4, 59).getTime())).toBe('2026-01-02 03:04');
  });
});

describe('ambiguityMessage', () => {
  it('lists up to 10 candidates and counts the rest', () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      session(`0000000${i.toString(16)}-0000-4000-8000-000000000000`, `Chat ${i}`, new Date(2026, 11, 1, 10, i).getTime()),
    );
    const lines = ambiguityMessage(' chat ', many).split('\n');
    expect(lines[0]).toBe(
      '12 conversations match "chat"; nothing was opened. Call open_chat again with session set to one of these ids ' +
        '(ask the user if it is not clear which one):',
    );
    expect(lines).toHaveLength(12);
    expect(lines[1]).toBe('"Chat 0" (last active 2026-12-01 10:00, id 00000000-0000-4000-8000-000000000000)');
    expect(lines[11]).toBe('… and 2 more (use a longer part of the title).');
  });

  it('shortens very long titles', () => {
    const lines = ambiguityMessage('x', [session(A, 'x'.repeat(150), 0), session(B, 'x', 0)]).split('\n');
    expect(lines[1]).toBe(`"${'x'.repeat(99)}…" (last active ${formatLocalTime(0)}, id ${A})`);
  });

  it('shortens by code points, so an emoji is never split', () => {
    const lines = ambiguityMessage('x', [session(A, '\u{1F600}'.repeat(150), 0), session(B, 'x', 0)]).split('\n');
    expect(lines[1]).toBe(`"${'\u{1F600}'.repeat(99)}…" (last active ${formatLocalTime(0)}, id ${A})`);
  });
});

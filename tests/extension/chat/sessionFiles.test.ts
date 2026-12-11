import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  claudeConfigDir,
  findSessionById,
  listSessions,
  resolveSession,
  TAIL_BYTES,
  transcriptDirs,
} from '../../../extension/src/chat/sessionFiles';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const D = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

const message = (id: string, text: string): string => JSON.stringify({ type: 'user', sessionId: id, message: { content: text } });
const custom = (id: string, title: string): string => JSON.stringify({ type: 'custom-title', sessionId: id, customTitle: title });
const ai = (id: string, title: string): string => JSON.stringify({ type: 'ai-title', sessionId: id, aiTitle: title });

let root: string;
let dir: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'vsc-sessions-'));
  dir = path.join(root, 'projects', 'p');
  await mkdir(dir, { recursive: true });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function transcript(id: string, lines: string[], at: Date, folder = dir): Promise<void> {
  const file = path.join(folder, `${id}.jsonl`);
  await writeFile(file, `${lines.join('\n')}\n`);
  await utimes(file, at, at);
}

describe('claudeConfigDir', () => {
  it('uses CLAUDE_CONFIG_DIR when set', () => {
    expect(claudeConfigDir({ CLAUDE_CONFIG_DIR: path.join('x', 'cfg') }, path.join('h', 'u'))).toBe(path.join('x', 'cfg'));
  });

  it('falls back to ~/.claude when it is unset or blank', () => {
    expect(claudeConfigDir({}, path.join('h', 'u'))).toBe(path.join('h', 'u', '.claude'));
    expect(claudeConfigDir({ CLAUDE_CONFIG_DIR: '  ' }, path.join('h', 'u'))).toBe(path.join('h', 'u', '.claude'));
  });
});

describe('transcriptDirs', () => {
  it('maps each workspace folder to its transcript folder, without duplicates', () => {
    const cfg = path.join('c', 'cfg');
    expect(transcriptDirs(['d:\\Data', '/home/u/app', 'd:\\Data'], cfg)).toEqual([
      path.join(cfg, 'projects', 'd--Data'),
      path.join(cfg, 'projects', '-home-u-app'),
    ]);
  });
});

describe('listSessions', () => {
  it('reads id, title and last activity of every transcript; skips other files and missing folders', async () => {
    await transcript(A, [message(A, 'hi'), ai(A, 'Old'), custom(A, 'Parser rewrite')], new Date(2026, 11, 1, 10, 0));
    await transcript(B, [message(B, 'hi'), ai(B, 'Release notes')], new Date(2026, 11, 2, 10, 0));
    await transcript(C, [message(C, 'no title yet')], new Date(2026, 11, 3, 10, 0));
    await writeFile(path.join(dir, 'notes.jsonl'), custom(D, 'not a transcript'));
    await mkdir(path.join(dir, D)); // a session's subagent folder
    await mkdir(path.join(dir, `${D}.jsonl`)); // a folder named like a transcript
    await writeFile(path.join(dir, `${'EEEEEEEE-EEEE-4EEE-8EEE-EEEEEEEEEEEE'}.jsonl`), custom(D, 'Uppercase name')); // Claude Code writes lowercase
    const sessions = await listSessions([dir, path.join(root, 'projects', 'missing')]);
    expect(sessions.sort((x, y) => x.id.localeCompare(y.id))).toEqual([
      { id: A, title: 'Parser rewrite', lastActiveAt: new Date(2026, 11, 1, 10, 0).getTime() },
      { id: B, title: 'Release notes', lastActiveAt: new Date(2026, 11, 2, 10, 0).getTime() },
      { id: C, title: undefined, lastActiveAt: new Date(2026, 11, 3, 10, 0).getTime() },
    ]);
  });

  it('reads only the tail of a long transcript', async () => {
    const filler = message(A, 'x'.repeat(TAIL_BYTES)); // longer than the tail on its own
    await transcript(A, [custom(A, 'Too early'), filler, ai(A, 'In the tail')], new Date(2026, 11, 1));
    await transcript(B, [custom(B, 'Only early'), filler], new Date(2026, 11, 1));
    const titles = new Map((await listSessions([dir])).map((s) => [s.id, s.title]));
    expect(titles.get(A)).toBe('In the tail');
    expect(titles.get(B)).toBeUndefined();
  });
});

describe('findSessionById', () => {
  it('finds a transcript by file name in any of the folders, whatever the case of the id', async () => {
    const other = path.join(root, 'projects', 'q');
    await mkdir(other);
    await transcript(B, [message(B, 'hi')], new Date(2026, 11, 2), other);
    expect(await findSessionById([dir, other], B.toUpperCase())).toEqual({
      id: B,
      title: undefined,
      lastActiveAt: new Date(2026, 11, 2).getTime(),
    });
    expect(await findSessionById([dir, other], A)).toBeUndefined();
  });
});

describe('resolveSession', () => {
  beforeEach(async () => {
    await transcript(A, [custom(A, 'Parser rewrite')], new Date(2026, 11, 1, 9, 0));
    await transcript(B, [ai(B, 'Release notes (draft)')], new Date(2026, 11, 2, 9, 0));
    await transcript(C, [ai(C, 'Release notes (final)')], new Date(2026, 11, 3, 9, 0));
    await transcript(D, [message(D, 'untitled')], new Date(2026, 11, 4, 9, 0));
  });

  it('takes a UUID as a session id, also for an untitled conversation', async () => {
    expect(await resolveSession(` ${D} `, [dir])).toEqual({
      ok: true,
      session: { id: D, title: undefined, lastActiveAt: new Date(2026, 11, 4, 9, 0).getTime() },
    });
  });

  it('reports an unknown session id with the folders searched', async () => {
    const unknown = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    expect(await resolveSession(unknown, [dir])).toEqual({
      ok: false,
      error: `No conversation with session id ${unknown} in this window's workspace folders. Searched: ${dir}.`,
    });
  });

  it('finds a unique title, ignoring case and surrounding spaces', async () => {
    const r = await resolveSession('  parser REWRITE ', [dir]);
    expect(r.ok && r.session.id).toBe(A);
  });

  it('lists the candidates of an ambiguous title, newest first', async () => {
    expect(await resolveSession('release notes', [dir])).toEqual({
      ok: false,
      error: [
        '2 conversations match "release notes"; nothing was opened. Call open_chat again with session set to one of ' +
          'these ids (ask the user if it is not clear which one):',
        `"Release notes (final)" (last active 2026-12-03 09:00, id ${C})`,
        `"Release notes (draft)" (last active 2026-12-02 09:00, id ${B})`,
      ].join('\n'),
    });
  });

  it('reports a title that matches nothing', async () => {
    expect(await resolveSession('Changelog', [dir])).toEqual({
      ok: false,
      error: `No conversation titled like "Changelog" in this window's workspace folders. Searched: ${dir}. A conversation without a title can be reopened only by its session id.`,
    });
  });

  it('rejects an empty query before anything else', async () => {
    const error = 'session must not be empty: give a session id or a title.';
    expect(await resolveSession('   ', [dir])).toEqual({ ok: false, error });
    expect(await resolveSession('', [])).toEqual({ ok: false, error });
  });

  it('finds a title pasted with the quotes of the ambiguity list', async () => {
    const r = await resolveSession('"Release notes (final)"', [dir]);
    expect(r.ok && r.session.id).toBe(C);
  });

  it('explains that a window without a local folder has no conversations', async () => {
    expect(await resolveSession('Parser', [])).toEqual({
      ok: false,
      error: 'This window has no local workspace folder, so it has no conversations to reopen. Call open_chat without session for a new chat.',
    });
  });
});

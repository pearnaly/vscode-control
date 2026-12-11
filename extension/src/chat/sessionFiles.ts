import type { Stats } from 'node:fs';
import { open, readdir, stat } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { SESSION_ID } from '../../../shared/protocol';
import { ambiguityMessage, matchTitle, projectSlug, titleFromTail, type SessionInfo } from './sessions';

/** How much of the end of a transcript is read for its title (measured: every titled transcript has one there). */
export const TAIL_BYTES = 256 * 1024;

/**
 * A transcript's file name: `<session id>.jsonl`. The folder also holds `<session id>/` folders (subagents). This is
 * SESSION_ID's pattern, lowercase only: Claude Code writes lowercase names.
 */
const TRANSCRIPT_NAME = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/;

/** Claude Code's configuration folder: CLAUDE_CONFIG_DIR, else ~/.claude. */
export function claudeConfigDir(env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): string {
  const dir = env.CLAUDE_CONFIG_DIR?.trim();
  return dir !== undefined && dir !== '' ? dir : path.join(home, '.claude');
}

/** The transcript folders of the given workspace folders, without duplicates. */
export function transcriptDirs(folders: readonly string[], configDir: string): string[] {
  return [...new Set(folders.map((folder) => path.join(configDir, 'projects', projectSlug(folder))))];
}

/** The last TAIL_BYTES of a file of `size` bytes; `cut` when the file is longer (the tail then starts mid-line). */
async function readTail(file: string, size: number): Promise<{ text: string; cut: boolean }> {
  const handle = await open(file, 'r');
  try {
    const length = Math.min(size, TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, size - length);
    return { text: buffer.subarray(0, bytesRead).toString('utf8'), cut: size > length };
  } finally {
    await handle.close();
  }
}

/**
 * The conversation in `file`; undefined when there is no such file (gone meanwhile, a folder, no access to its
 * status). A transcript that exists but whose tail cannot be read is still a conversation, just without a title: it
 * must not look like "not found".
 */
async function readSession(file: string, id: string): Promise<SessionInfo | undefined> {
  let info: Stats;
  try {
    info = await stat(file);
  } catch {
    return undefined;
  }
  if (!info.isFile()) return undefined;
  const lastActiveAt = Math.floor(info.mtimeMs);
  try {
    const { text, cut } = await readTail(file, info.size);
    return { id: id.toLowerCase(), title: titleFromTail(text, cut, id), lastActiveAt };
  } catch {
    return { id: id.toLowerCase(), title: undefined, lastActiveAt };
  }
}

/**
 * Every conversation in `dirs`; a folder that does not exist or cannot be read is skipped. One file at a time: little
 * memory.
 */
export async function listSessions(dirs: readonly string[]): Promise<SessionInfo[]> {
  const sessions: SessionInfo[] = [];
  for (const dir of dirs) {
    let names: string[];
    try {
      names = await readdir(dir);
    } catch {
      continue;
    }
    for (const name of names) {
      const id = TRANSCRIPT_NAME.exec(name)?.[1];
      if (id === undefined) continue;
      const session = await readSession(path.join(dir, name), id);
      if (session !== undefined) sessions.push(session);
    }
  }
  return sessions;
}

/** The conversation with this id, from the first of `dirs` that holds its transcript. */
export async function findSessionById(dirs: readonly string[], id: string): Promise<SessionInfo | undefined> {
  for (const dir of dirs) {
    const session = await readSession(path.join(dir, `${id.toLowerCase()}.jsonl`), id);
    if (session !== undefined) return session;
  }
  return undefined;
}

export type SessionLookup = { ok: true; session: SessionInfo } | { ok: false; error: string };

/**
 * The conversation `query` names, searched in `dirs`: a session id (UUID), else a title or a unique part of one
 * (see matchTitle). On failure an error for Claude; nothing has been opened.
 */
export async function resolveSession(query: string, dirs: readonly string[]): Promise<SessionLookup> {
  const q = query.trim();
  if (q === '') return { ok: false, error: 'session must not be empty: give a session id or a title.' };
  if (dirs.length === 0) {
    return {
      ok: false,
      error: 'This window has no local workspace folder, so it has no conversations to reopen. Call open_chat without session for a new chat.',
    };
  }
  const searched = `Searched: ${dirs.join(', ')}.`;
  if (SESSION_ID.test(q)) {
    const session = await findSessionById(dirs, q);
    if (session !== undefined) return { ok: true, session };
    return {
      ok: false,
      error: `No conversation with session id ${q.toLowerCase()} in this window's workspace folders. ${searched}`,
    };
  }
  const match = matchTitle(q, await listSessions(dirs));
  if (match.kind === 'one') return { ok: true, session: match.session };
  if (match.kind === 'ambiguous') return { ok: false, error: ambiguityMessage(q, match.candidates) };
  return {
    ok: false,
    error: `No conversation titled like ${JSON.stringify(q)} in this window's workspace folders. ${searched} A conversation without a title can be reopened only by its session id.`,
  };
}

/**
 * Claude Code conversations as their transcripts describe them. Pure: no file access, no VS Code. A transcript is
 * `<config>/projects/<slug>/<session id>.jsonl`, one JSON object per line.
 */

/** A conversation found in a transcript folder. */
export interface SessionInfo {
  /** The session id (a lowercase UUID), from the file name. */
  id: string;
  /** The newest custom title (set by the user), else the newest AI title; undefined when the tail has none. */
  title: string | undefined;
  /** Epoch ms of the transcript's last change (its modification time). */
  lastActiveAt: number;
}

/**
 * The folder name Claude Code gives a project's transcripts: the path with every character other than an ASCII
 * letter or digit replaced by "-" (d:\Data → d--Data). Claude Code shortens names over 200 characters with a hash;
 * those folders are not found.
 */
export function projectSlug(folderPath: string): string {
  return folderPath.replace(/[^a-zA-Z0-9]/g, '-');
}

/**
 * The title in the tail of a transcript. Claude Code appends its title entries again and again
 * ({"type":"custom-title","sessionId":…,"customTitle":…} and
 * {"type":"ai-title","sessionId":…,"aiTitle":…}), so the tail of a titled transcript holds one. `cut`: the tail
 * starts in the middle of a line, which is skipped. Lines that are not JSON, entries naming another session (one
 * without a sessionId counts as this session's) and empty titles are skipped.
 */
export function titleFromTail(tail: string, cut: boolean, sessionId: string): string | undefined {
  const lines = tail.split('\n');
  if (cut) lines.shift();
  const id = sessionId.toLowerCase();
  let custom: string | undefined;
  let ai: string | undefined;
  for (const line of lines) {
    if (!line.includes('-title"')) continue; // most lines are messages; only title entries are worth parsing
    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof entry !== 'object' || entry === null) continue;
    const e = entry as { type?: unknown; sessionId?: unknown; customTitle?: unknown; aiTitle?: unknown };
    if (typeof e.sessionId === 'string' && e.sessionId.toLowerCase() !== id) continue;
    if (e.type === 'custom-title' && typeof e.customTitle === 'string' && e.customTitle.trim() !== '') {
      custom = e.customTitle.trim();
    }
    if (e.type === 'ai-title' && typeof e.aiTitle === 'string' && e.aiTitle.trim() !== '') ai = e.aiTitle.trim();
  }
  return custom ?? ai;
}

export type TitleMatch =
  | { kind: 'one'; session: SessionInfo }
  | { kind: 'ambiguous'; candidates: SessionInfo[] }
  | { kind: 'none' };

const fold = (s: string): string => s.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * The conversations whose title equals `query` (case-insensitive, runs of whitespace count as one space, surrounding
 * spaces and one pair of surrounding double quotes ignored: a title pasted from an ambiguity list still matches); if
 * there are none, those whose title contains it. Exactly one → that one; several → all of them, the most recently
 * active first. Conversations without a title never match; neither does an empty query.
 */
export function matchTitle(query: string, sessions: readonly SessionInfo[]): TitleMatch {
  const q = fold(query.trim().replace(/^"(.*)"$/s, '$1'));
  if (q === '') return { kind: 'none' };
  const titled = sessions.filter((s): s is SessionInfo & { title: string } => s.title !== undefined);
  const equal = titled.filter((s) => fold(s.title) === q);
  const found = equal.length > 0 ? equal : titled.filter((s) => fold(s.title).includes(q));
  if (found.length === 0) return { kind: 'none' };
  if (found.length === 1) return { kind: 'one', session: found[0]! };
  return { kind: 'ambiguous', candidates: [...found].sort((a, b) => b.lastActiveAt - a.lastActiveAt) };
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** "YYYY-MM-DD HH:MM" in local time. */
export function formatLocalTime(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const MAX_CANDIDATES = 10;
const MAX_TITLE_CHARS = 100;

/** A title as answers show it: quoted (JSON), at most 100 characters (code points: an emoji is never split). */
export function quotedTitle(title: string): string {
  const chars = [...title];
  return JSON.stringify(chars.length > MAX_TITLE_CHARS ? `${chars.slice(0, MAX_TITLE_CHARS - 1).join('')}…` : title);
}

/** The error for a title that matches several conversations; `candidates` in the order to show, at most 10 shown. */
export function ambiguityMessage(query: string, candidates: readonly SessionInfo[]): string {
  const lines = candidates
    .slice(0, MAX_CANDIDATES)
    .map((s) => `${quotedTitle(s.title ?? '')} (last active ${formatLocalTime(s.lastActiveAt)}, id ${s.id})`);
  const rest = candidates.length - MAX_CANDIDATES;
  return [
    `${candidates.length} conversations match ${JSON.stringify(query.trim())}; nothing was opened. Call open_chat again with session set to one of these ids (ask the user if it is not clear which one):`,
    ...lines,
    ...(rest > 0 ? [`… and ${rest} more (use a longer part of the title).`] : []),
  ].join('\n');
}

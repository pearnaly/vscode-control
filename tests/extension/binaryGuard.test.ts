import { describe, expect, it } from 'vitest';
import { binaryReason, binaryRefusal, hasBinaryExtension } from '../../extension/src/binaryGuard';

const bytes = (...b: number[]): Uint8Array => new Uint8Array(b);
const text = (s: string): Uint8Array => new TextEncoder().encode(s);

describe('hasBinaryExtension', () => {
  it.each(['x.pdf', 'X.PDF', 'a.png', 'b.docx', 'c.zip', 'd.exe', 'e.sqlite', 'f.woff2', 'g.mp4'])('%s', (p) => {
    expect(hasBinaryExtension(p)).toBe(true);
  });

  it.each([
    'a.torrent', 'a.lnk', 'a.vsix', 'a.dotx', 'a.dotm', 'a.xlt', 'a.xltx', 'a.pot', 'a.potx', 'a.pps', 'a.ppsx',
    'a.whl', 'a.nupkg', 'a.xpi', 'a.crx', 'a.deb', 'a.rpm', 'a.svgz', 'a.jfif', 'a.jxl', 'a.emf', 'a.wmf', 'a.mpg',
    'a.mpeg', 'a.3gp', 'a.flv', 'a.mid', 'a.parquet', 'a.npy', 'a.npz', 'a.pkl', 'a.h5', 'a.mo',
  ])('%s (added in 0.3.0)', (p) => {
    expect(hasBinaryExtension(p)).toBe(true);
  });

  it.each(['a.ts', 'b.md', 'Makefile', 'c.json', 'd.csv', 'e.rtf', 'f.svg'])('%s is not', (p) => {
    expect(hasBinaryExtension(p)).toBe(false);
  });

  it.each(['a.key', 'a.obj', 'a.pdb', 'a.msg', 'config.sys', 'graph.dot'])('%s is often text, so the content decides', (p) => {
    expect(hasBinaryExtension(p)).toBe(false);
  });
});

/** True when the head is not text a UTF-8 editor can round-trip (binary or not UTF-8). */
const flagged = (head: Uint8Array, truncated?: boolean): boolean => binaryReason(head, truncated) !== undefined;

describe('binaryReason flags what a UTF-8 text editor cannot round-trip', () => {
  it('flags a real PDF header', () => {
    expect(flagged(new Uint8Array([...text('%PDF-1.7\n%'), 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]))).toBe(true);
  });

  it('flags a PNG signature', () => {
    expect(flagged(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe(true);
  });

  it('flags a NUL byte', () => {
    expect(flagged(new Uint8Array([...text('abc'), 0, ...text('def')]))).toBe(true);
  });

  it('flags text that is not UTF-8 (Latin-1), which a UTF-8 editor would damage on save', () => {
    // "café ok": 0xE9 followed by a space is an invalid sequence (at the very end it would only be "incomplete").
    expect(flagged(bytes(0x63, 0x61, 0x66, 0xe9, 0x20, 0x6f, 0x6b))).toBe(true);
  });

  it('accepts UTF-8 text, also cut in the middle of a character', () => {
    expect(flagged(text('héllo € ✓'))).toBe(false);
    expect(flagged(text('ab€').slice(0, 3))).toBe(false);
  });

  it('accepts UTF-16 text with a byte-order mark', () => {
    expect(flagged(bytes(0xff, 0xfe, 0x61, 0x00, 0x62, 0x00))).toBe(false);
    expect(flagged(bytes(0xfe, 0xff, 0x00, 0x61))).toBe(false);
  });

  it('accepts an empty file', () => {
    expect(flagged(new Uint8Array())).toBe(false);
  });

  it('flags an all-ASCII PDF by its signature at offset 0', () => {
    expect(flagged(text('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n%%EOF\n'))).toBe(true);
  });

  it('looks for the PDF signature at offset 0 only', () => {
    expect(flagged(text('see %PDF-1.4 in the docs'))).toBe(false);
    expect(flagged(text('\n%PDF-1.4'))).toBe(false);
  });

  it('accepts UTF-8 with a byte-order mark', () => {
    expect(flagged(new Uint8Array([0xef, 0xbb, 0xbf, ...text('héllo')]))).toBe(false);
  });

  it('an invalid sequence at the very end counts only when the head is the whole file', () => {
    const cafe = bytes(0x63, 0x61, 0x66, 0xe9); // "café" in Latin-1
    expect(flagged(cafe)).toBe(false); // truncated (default): could be a cut-off character
    expect(flagged(cafe, true)).toBe(false);
    expect(flagged(cafe, false)).toBe(true);
  });
});

describe('binaryReason', () => {
  it('"binary" for the PDF signature and for a NUL byte', () => {
    expect(binaryReason(text('%PDF-1.4'))).toBe('binary');
    expect(binaryReason(new Uint8Array([...text('abc'), 0, ...text('def')]))).toBe('binary');
  });

  it('"not-utf8" for invalid UTF-8 without a NUL byte', () => {
    expect(binaryReason(bytes(0x63, 0x61, 0x66, 0xe9, 0x20, 0x6f, 0x6b))).toBe('not-utf8');
  });

  it('undefined for text, UTF-16 with a byte-order mark and an empty file', () => {
    expect(binaryReason(text('héllo'))).toBeUndefined();
    expect(binaryReason(bytes(0xff, 0xfe, 0x61, 0x00))).toBeUndefined();
    expect(binaryReason(new Uint8Array())).toBeUndefined();
  });

  it('honours the truncated flag', () => {
    const cafe = bytes(0x63, 0x61, 0x66, 0xe9);
    expect(binaryReason(cafe)).toBeUndefined();
    expect(binaryReason(cafe, true)).toBeUndefined();
    expect(binaryReason(cafe, false)).toBe('not-utf8');
  });
});

describe('binaryRefusal', () => {
  const BINARY = (p: string): string =>
    `${p} looks like a binary file (PDF, image, archive, Office document, …): open_file shows text files only, because saving a binary file from a text editor destroys it. Open it with its own application instead.`;
  const NOT_UTF8 = (p: string): string =>
    `${p} is not UTF-8 text (probably Latin-1/Windows-1252): open_file shows UTF-8 text only, because VS Code would save it re-encoded and change it. Open it with an editor that keeps its encoding.`;

  it('explains the refusal', () => {
    expect(binaryRefusal('C:\\x\\a.pdf', text('%PDF-'))).toBe(
      'C:\\x\\a.pdf looks like a binary file (PDF, image, archive, Office document, …): open_file shows text files only, because saving a binary file from a text editor destroys it. Open it with its own application instead.',
    );
  });

  it('lets text through', () => {
    expect(binaryRefusal('C:\\x\\a.ts', text('export {}'))).toBeUndefined();
  });

  it('refuses an all-ASCII PDF without an extension', () => {
    expect(binaryRefusal('C:\\x\\invoice', text('%PDF-1.4\n1 0 obj\n<< >>\nendobj\n'))).toBe(BINARY('C:\\x\\invoice'));
  });

  it('refuses a known binary extension whatever the content', () => {
    expect(binaryRefusal('C:\\x\\a.png', text('looks like text'))).toBe(BINARY('C:\\x\\a.png'));
  });

  it('refuses a .txt with a NUL byte by its content', () => {
    expect(binaryRefusal('C:\\x\\a.txt', new Uint8Array([...text('abc'), 0, ...text('def')]))).toBe(BINARY('C:\\x\\a.txt'));
  });

  it('says "not UTF-8" for a Windows-1252 CSV', () => {
    // "Name;Café;Straße\n" in Windows-1252
    const csv = bytes(0x4e, 0x61, 0x6d, 0x65, 0x3b, 0x43, 0x61, 0x66, 0xe9, 0x3b, 0x53, 0x74, 0x72, 0x61, 0xdf, 0x65, 0x0a);
    expect(binaryRefusal('C:\\x\\a.csv', csv)).toBe(NOT_UTF8('C:\\x\\a.csv'));
  });

  it('refuses "café" ending in 0xE9 only when the head is the whole file', () => {
    const cafe = bytes(0x63, 0x61, 0x66, 0xe9);
    expect(binaryRefusal('C:\\x\\a.txt', cafe)).toBeUndefined();
    expect(binaryRefusal('C:\\x\\a.txt', cafe, true)).toBeUndefined();
    expect(binaryRefusal('C:\\x\\a.txt', cafe, false)).toBe(NOT_UTF8('C:\\x\\a.txt'));
  });

  it('.dot: Graphviz text is accepted, a Word template is refused by its content', () => {
    expect(binaryRefusal('C:\\x\\g.dot', text('digraph G { a -> b }\n'))).toBeUndefined();
    const ole = bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0, 0, 0, 0, 0);
    expect(binaryRefusal('C:\\x\\t.dot', ole)).toBe(BINARY('C:\\x\\t.dot'));
  });

  it('accepts UTF-8 with a byte-order mark', () => {
    expect(binaryRefusal('C:\\x\\a.csv', new Uint8Array([0xef, 0xbb, 0xbf, ...text('a;b\n')]))).toBeUndefined();
  });
});

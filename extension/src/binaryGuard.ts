import * as path from 'node:path';

/** How much of a file is sniffed. */
export const SNIFF_BYTES = 8192;

// Only extensions that are binary in practice. Formats that are often plain text (key: PEM keys, obj: Wavefront
// models, pdb: protein files, msg: ROS messages, sys: config.sys, dot: Graphviz) are left to the content sniff.
const BINARY_EXTENSIONS = new Set([
  // documents
  'pdf', 'doc', 'docx', 'docm', 'dotx', 'dotm', 'xls', 'xlsx', 'xlsm', 'xlsb', 'xlt', 'xltx', 'ppt', 'pptx',
  'pot', 'potx', 'pps', 'ppsx', 'odt', 'ods', 'odp', 'odg', 'pages', 'numbers', 'vsd', 'vsdx', 'one', 'pst', 'epub',
  'mobi', 'xps', 'oxps',
  // images
  'png', 'jpg', 'jpeg', 'jfif', 'jxl', 'gif', 'bmp', 'ico', 'webp', 'tif', 'tiff', 'heic', 'heif', 'avif', 'psd', 'ai',
  'eps', 'raw', 'cr2', 'nef', 'arw', 'dng', 'emf', 'wmf', 'svgz',
  // archives, packages and disk images
  'zip', '7z', 'rar', 'gz', 'tgz', 'bz2', 'xz', 'zst', 'tar', 'jar', 'war', 'apk', 'cab', 'iso', 'img', 'dmg', 'vhd',
  'vhdx', 'vmdk', 'vsix', 'whl', 'nupkg', 'xpi', 'crx', 'deb', 'rpm', 'torrent',
  // executables and objects
  'exe', 'dll', 'so', 'dylib', 'bin', 'msi', 'o', 'a', 'lib', 'class', 'pyc', 'wasm', 'node', 'lnk', 'mo',
  // audio and video
  'mp3', 'mp4', 'm4a', 'm4v', 'mov', 'avi', 'mkv', 'wav', 'flac', 'ogg', 'opus', 'wma', 'wmv', 'webm', 'aac', 'mpg',
  'mpeg', '3gp', 'flv', 'mid',
  // fonts
  'woff', 'woff2', 'ttf', 'otf', 'eot',
  // databases, data files and key stores
  'sqlite', 'sqlite3', 'db', 'mdb', 'accdb', 'kdbx', 'p12', 'pfx', 'der', 'jks', 'keystore', 'parquet', 'npy', 'npz',
  'pkl', 'h5',
]);

export function hasBinaryExtension(p: string): boolean {
  return BINARY_EXTENSIONS.has(path.extname(p).slice(1).toLowerCase());
}

/** "%PDF-" */
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d];

/**
 * Why the first bytes of a file are not safe to open in a text editor, or undefined for text.
 * - 'binary': a PDF signature at offset 0 (a PDF can be pure ASCII and is still destroyed by a text save), or a NUL
 *   byte (except in UTF-16 with a byte-order mark).
 * - 'not-utf8': invalid UTF-8, typically Latin-1/Windows-1252 text.
 * `truncated` says whether `head` is only the start of a longer file: then a multi-byte character cut off at the end
 * is not an error. Pass false when `head` is the whole file, so an invalid sequence at the very end counts.
 */
export function binaryReason(head: Uint8Array, truncated = true): 'binary' | 'not-utf8' | undefined {
  if (PDF_MAGIC.every((b, i) => head[i] === b)) return 'binary';
  if (head.length >= 2 && ((head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff))) {
    return undefined;
  }
  if (head.includes(0)) return 'binary';
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: truncated });
    return undefined;
  } catch {
    return 'not-utf8';
  }
}

/**
 * The refusal message for a binary or non-UTF-8 file, or undefined for UTF-8 text. Latin-1 text is refused on
 * purpose: VS Code would decode and save it as UTF-8 and change it. A PDF opened as text and saved back was destroyed
 * that way on 2026-11-20.
 */
export function binaryRefusal(p: string, head: Uint8Array, truncated = true): string | undefined {
  const reason = binaryReason(head, truncated);
  if (hasBinaryExtension(p) || reason === 'binary') {
    return `${p} looks like a binary file (PDF, image, archive, Office document, …): open_file shows text files only, because saving a binary file from a text editor destroys it. Open it with its own application instead.`;
  }
  if (reason === 'not-utf8') {
    return `${p} is not UTF-8 text (probably Latin-1/Windows-1252): open_file shows UTF-8 text only, because VS Code would save it re-encoded and change it. Open it with an editor that keeps its encoding.`;
  }
  return undefined;
}

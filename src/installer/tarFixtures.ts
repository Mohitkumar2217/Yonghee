/**
 * Builds a minimal, valid USTAR-format tarball as a Buffer, entirely by
 * hand (no compression, no gzip — `tar.t`/`tar.x` handle plain
 * uncompressed tar just fine).
 *
 * This exists ONLY for tests. `tar.create()` derives entry names from
 * real files on disk, so there's no straightforward way to make it
 * produce an archive containing a deliberately malicious entry path
 * like "../../evil.txt" (or a symlink pointing outside the extraction
 * root) — hand-rolling the archive format is what lets tests construct
 * exactly the adversarial input the path-traversal defense needs to be
 * proven against.
 *
 * Verified against the real `tar` package during development (both
 * `tar.t` listing and `tar.x` extraction) before being trusted here —
 * this is a real, spec-correct (if minimal) USTAR archive, not a
 * simplified stand-in.
 */
export interface TarFixtureEntry {
  path: string;
  /** File content. Ignored for directory/symlink entries. */
  content?: string;
  /** Defaults to 'file'. */
  type?: 'file' | 'directory' | 'symlink';
  /** Symlink target — only meaningful when type is 'symlink'. */
  linkpath?: string;
}

export function buildUstarTarball(entries: readonly TarFixtureEntry[]): Buffer {
  const blocks: Buffer[] = [];

  for (const entry of entries) {
    const type = entry.type ?? 'file';
    const contentBuf = type === 'file' ? Buffer.from(entry.content ?? '', 'utf8') : Buffer.alloc(0);
    const header = Buffer.alloc(512, 0);

    header.write(entry.path, 0, 100, 'ascii');
    writeOctal(header, 0o644, 100, 8); // mode
    writeOctal(header, 0, 108, 8); // uid
    writeOctal(header, 0, 116, 8); // gid
    writeOctal(header, contentBuf.length, 124, 12); // size
    writeOctal(header, Math.floor(Date.now() / 1000), 136, 12); // mtime
    header.write('        ', 148, 8, 'ascii'); // chksum placeholder (8 spaces) for the calculation below
    const typeFlag = type === 'directory' ? '5' : type === 'symlink' ? '2' : '0';
    header.write(typeFlag, 156, 1, 'ascii');
    if (entry.linkpath) header.write(entry.linkpath, 157, 100, 'ascii');
    header.write('ustar\0', 257, 6, 'ascii'); // magic
    header.write('00', 263, 2, 'ascii'); // version

    let checksum = 0;
    for (let i = 0; i < 512; i += 1) checksum += header[i] ?? 0;
    header.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');

    blocks.push(header);

    if (contentBuf.length > 0) {
      const paddedContentLength = Math.ceil(contentBuf.length / 512) * 512;
      const contentBlock = Buffer.alloc(paddedContentLength, 0);
      contentBuf.copy(contentBlock, 0);
      blocks.push(contentBlock);
    }
  }

  blocks.push(Buffer.alloc(1024, 0)); // two zero blocks mark end-of-archive
  return Buffer.concat(blocks);
}

function writeOctal(buf: Buffer, value: number, offset: number, length: number): void {
  const octalStr = value.toString(8).padStart(length - 1, '0');
  buf.write(octalStr, offset, length - 1, 'ascii');
  buf[offset + length - 1] = 0;
}

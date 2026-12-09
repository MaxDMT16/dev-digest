import { open, readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, resolve, sep } from 'node:path';

/** Upper bound for a single file read off a checkout (sources, configs, docs). */
export const MAX_CHECKOUT_FILE_BYTES = 2 * 1024 * 1024;

/**
 * Read a repository-relative file from a clone, or `null` when it can't be
 * read safely. A cloned repo is untrusted input — it can commit a symlink such
 * as `src/config.ts -> ../../../.env` that a plain `readFile(join(clone, rel))`
 * follows straight out of the checkout and into prompts, traces and the index.
 * Here the path must resolve (after symlinks) inside the clone, be a regular
 * file, and be at most `maxBytes`.
 *
 * Returns `null` for every refusal (escape, missing, directory, too big,
 * unreadable) — callers treat "no content" as "skip this file".
 */
export async function readContainedFile(
  cloneRoot: string,
  rel: string,
  opts: { maxBytes?: number } = {},
): Promise<string | null> {
  const maxBytes = opts.maxBytes ?? MAX_CHECKOUT_FILE_BYTES;
  if (!rel || isAbsolute(rel) || rel.includes('\0')) return null;
  try {
    const realRoot = await realpath(cloneRoot);
    const real = await realpath(resolve(realRoot, rel));
    if (real === realRoot || !real.startsWith(realRoot.endsWith(sep) ? realRoot : realRoot + sep)) {
      return null;
    }
    const info = await stat(real);
    if (!info.isFile() || info.size > maxBytes) return null;
    return await readFile(real, 'utf8');
  } catch {
    return null;
  }
}

export type ContainedReadResult =
  | { status: 'ok'; content: string; bytes: number; partial: boolean }
  | { status: 'missing' }
  | { status: 'escape' }
  | { status: 'not_file' }
  | { status: 'too_large'; bytes: number };

/**
 * Like `readContainedFile`, but says why a read was refused. With `headBytes`
 * at most that many bytes are read from an open handle (never the whole file),
 * cut on a UTF-8 boundary, and `partial` tells whether the file was longer.
 * `maxBytes` (default 2 MB) applies only to full reads.
 */
export async function readContainedFileResult(
  cloneRoot: string,
  rel: string,
  opts: { maxBytes?: number; headBytes?: number } = {},
): Promise<ContainedReadResult> {
  const maxBytes = opts.maxBytes ?? MAX_CHECKOUT_FILE_BYTES;
  if (!rel || isAbsolute(rel) || rel.includes('\0')) return { status: 'escape' };
  let real: string;
  try {
    const realRoot = await realpath(cloneRoot);
    real = await realpath(resolve(realRoot, rel));
    if (real !== realRoot && !real.startsWith(realRoot.endsWith(sep) ? realRoot : realRoot + sep)) {
      return { status: 'escape' };
    }
  } catch {
    return { status: 'missing' };
  }
  try {
    const info = await stat(real);
    if (!info.isFile()) return { status: 'not_file' };
    if (opts.headBytes === undefined) {
      if (info.size > maxBytes) return { status: 'too_large', bytes: info.size };
      return { status: 'ok', content: await readFile(real, 'utf8'), bytes: info.size, partial: false };
    }
    const want = Math.min(info.size, Math.max(0, opts.headBytes));
    const fh = await open(real, 'r');
    try {
      const buf = Buffer.alloc(want);
      const { bytesRead } = await fh.read(buf, 0, want, 0);
      const partial = info.size > opts.headBytes;
      let end = bytesRead;
      if (partial) {
        // Drop a trailing incomplete multi-byte character.
        let i = end - 1;
        while (i >= 0 && (buf[i]! & 0xc0) === 0x80) i--;
        if (i >= 0) {
          const lead = buf[i]!;
          const need = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
          if (end - i < need) end = i;
        }
      }
      return { status: 'ok', content: buf.subarray(0, end).toString('utf8'), bytes: info.size, partial };
    } finally {
      await fh.close();
    }
  } catch {
    return { status: 'missing' };
  }
}

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { CiMemoryEntry, CI_MEMORY_PATH } from '@devdigest/shared';
import { RunnerError } from './errors.js';

/** `CI_MEMORY_PATH` (`.devdigest/memory.jsonl`) relative to the `.devdigest` dir. */
const MEMORY_REL = CI_MEMORY_PATH.slice('.devdigest/'.length);

/**
 * Reads the shared `.devdigest/memory.jsonl` (one `CiMemoryEntry` per line).
 * A missing file means "no memory". Any unreadable or invalid line is a hard
 * failure; the message names the line number only, never the content.
 * Returns plain strings for `reviewPullRequest({ memory })`, which fences them
 * as untrusted data.
 */
export function loadMemory(
  devdigestDir: string,
  readFile: typeof readFileSync = readFileSync,
): string[] {
  const file = path.join(devdigestDir, MEMORY_REL);
  let raw: string;
  try {
    raw = readFile(file, 'utf8') as unknown as string;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new RunnerError(`Cannot read memory file ${file}: ${(err as Error).message}`);
  }

  const out: string[] = [];
  raw.split(/\r?\n/).forEach((line, i) => {
    if (line.trim() === '') return;
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch {
      throw new RunnerError(`Memory file ${file} line ${i + 1} is not valid JSON`);
    }
    const parsed = CiMemoryEntry.safeParse(json);
    if (!parsed.success) {
      const fields = parsed.error.issues.map((x) => x.path.join('.') || '(root)').join(', ');
      throw new RunnerError(`Memory file ${file} line ${i + 1} is invalid (fields: ${fields})`);
    }
    out.push(`[${parsed.data.kind}] ${parsed.data.content}`);
  });
  return out;
}

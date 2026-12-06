import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

export interface WalkedMarkdown {
  path: string;
  size: number;
}

/**
 * List markdown files under `root` (clone-relative posix paths, sorted).
 * Never follows symlinks (a clone is untrusted), skips `excludeDirs` by name at
 * any depth, and stops after examining `maxEntries` directory entries
 * (`truncated: true`). Unreadable directories are skipped.
 */
export async function walkMarkdownFiles(
  root: string,
  opts: { excludeDirs: readonly string[]; maxEntries: number },
): Promise<{ files: WalkedMarkdown[]; truncated: boolean }> {
  const exclude = new Set(opts.excludeDirs);
  const files: WalkedMarkdown[] = [];
  let seen = 0;
  let truncated = false;

  async function walk(dir: string, rel: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      if (truncated) return;
      if (++seen > opts.maxEntries) {
        truncated = true;
        return;
      }
      if (e.isSymbolicLink()) continue;
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (exclude.has(e.name)) continue;
        await walk(join(dir, e.name), childRel);
      } else if (e.isFile() && e.name.toLowerCase().endsWith('.md')) {
        try {
          files.push({ path: childRel, size: (await stat(join(dir, e.name))).size });
        } catch {
          // vanished between readdir and stat
        }
      }
    }
  }

  await walk(root, '');
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { files, truncated };
}

export async function directoryExists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

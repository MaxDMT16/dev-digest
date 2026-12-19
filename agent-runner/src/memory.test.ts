import { describe, it, expect, afterEach } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { loadMemory } from './memory.js';
import { RunnerError } from './errors.js';
import { makeWorkspace, type Workspace } from './testing.js';

describe('loadMemory (shared .devdigest/memory.jsonl)', () => {
  let ws: Workspace;
  afterEach(() => ws.cleanup());

  it('a missing file means no memory', () => {
    ws = makeWorkspace();
    expect(loadMemory(ws.dir)).toEqual([]);
  });

  it('reads one CiMemoryEntry per line and skips blank lines', () => {
    ws = makeWorkspace();
    writeFileSync(
      path.join(ws.dir, 'memory.jsonl'),
      '{"kind":"convention","content":"use zod","confidence":0.9}\n\n{"kind":"learning","content":"no raw SQL","confidence":0.5}\n',
    );
    const out = loadMemory(ws.dir);
    expect(out).toHaveLength(2);
    expect(out[0]).toContain('use zod');
  });

  it('a non-JSON line is a hard failure naming the line, not its content', () => {
    ws = makeWorkspace();
    writeFileSync(path.join(ws.dir, 'memory.jsonl'), '{"kind":"convention","content":"ok","confidence":1}\nSECRETLINE{');
    expect(() => loadMemory(ws.dir)).toThrow(RunnerError);
    expect(() => loadMemory(ws.dir)).toThrow(/line 2/);
    expect(() => loadMemory(ws.dir)).not.toThrow(/SECRETLINE/);
  });

  it('a line with an unknown key or bad field is a hard failure', () => {
    ws = makeWorkspace();
    writeFileSync(path.join(ws.dir, 'memory.jsonl'), '{"kind":"convention","content":"x","confidence":1,"extra":1}\n');
    expect(() => loadMemory(ws.dir)).toThrow(/line 1/);
  });

  it('an unreadable path other than ENOENT is a hard failure', () => {
    ws = makeWorkspace();
    mkdirSync(path.join(ws.dir, 'memory.jsonl')); // a directory: EISDIR
    expect(() => loadMemory(ws.dir)).toThrow(RunnerError);
  });
});

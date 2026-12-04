#!/usr/bin/env node
/**
 * Onion boundary check for mcp/src (spec: "npm run check:boundaries"). Plain text scan:
 *  1. `@modelcontextprotocol` only in src/mcp/server.ts and src/index.ts
 *  2. `fetch(` only in src/adapters/
 *  3. `process.env` only in src/config.ts
 *  4. src/tools, src/domain, src/app never import adapters/ or mcp/
 * Exits 1 and prints file:line for every violation.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const src = join(root, 'src');

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (p.endsWith('.ts')) out.push(p);
  }
  return out;
}

const rel = (p) => relative(src, p).split(sep).join('/');
const inDir = (r, dir) => r.startsWith(`${dir}/`);

const rules = [
  {
    name: 'rule 1: @modelcontextprotocol only in src/mcp/server.ts and src/index.ts',
    test: /@modelcontextprotocol/,
    allowed: (r) => r === 'mcp/server.ts' || r === 'index.ts',
  },
  { name: 'rule 2: fetch( only in src/adapters/', test: /(^|[^\w.])fetch\s*\(/, allowed: (r) => inDir(r, 'adapters') },
  { name: 'rule 3: process.env only in src/config.ts', test: /process\.env/, allowed: (r) => r === 'config.ts' },
  {
    name: 'rule 4: tools/domain/app must not import adapters/ or mcp/',
    test: /(from\s+|import\s*\(\s*|import\s+)['"][^'"]*\/(adapters|mcp)\/[^'"]*['"]/,
    allowed: (r) => !(inDir(r, 'tools') || inDir(r, 'domain') || inDir(r, 'app')),
  },
];

const violations = [];
for (const file of walk(src)) {
  const r = rel(file);
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    const code = line.trimStart();
    if (code.startsWith('//') || code.startsWith('*') || code.startsWith('/*')) return; // comments
    for (const rule of rules) {
      if (rule.test.test(line) && !rule.allowed(r)) {
        violations.push(`src/${r}:${i + 1}: ${rule.name}\n    ${line.trim()}`);
      }
    }
  });
}

if (violations.length > 0) {
  console.error(`Boundary violations (${violations.length}):\n${violations.join('\n')}`);
  process.exit(1);
}
console.error('check:boundaries OK');

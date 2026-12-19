// Post-build step for `pnpm build` (after `ncc build src/cli.ts -o dist`).
//
// 1. Makes the output a truly single file. ncc emits one lazy chunk (`<id>.index.js`) for
//    openai's deprecated `fileFromPath` (file uploads), which the runner never calls. The
//    studio ships only `index.js` + `package.json`, so the lazy `import()` is replaced by a
//    rejecting stub and the chunk is deleted. The build fails if anything else was split off.
// 2. Writes `dist/package.json` = { "type": <format ncc emitted>, "version": <package version> }.
//    The `type` pin makes `node index.js` pick the right module system in an exported repo
//    whose own package.json says something else; the server reads `version` for `runner_version`.
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const bundlePath = path.join(dist, 'index.js');
let bundle = readFileSync(bundlePath, 'utf8');

const chunks = readdirSync(dist).filter((f) => f.endsWith('.js') && f !== 'index.js');
const lazy = [...bundle.matchAll(/__nccwpck_require__\.e\(\/\* import\(\) \*\/ (\d+)\)\.then\(__nccwpck_require__\.bind\(__nccwpck_require__, \d+\)\)/g)];
const allowedHost = 'node_runtime_fileFromPath'; // the only function allowed to lazy-load a chunk
for (const m of lazy) {
  const before = bundle.slice(0, m.index);
  const owner = before.slice(before.lastIndexOf('async function') );
  if (!owner.startsWith(`async function ${allowedHost}(`)) {
    throw new Error(`Unexpected lazy chunk ${m[1]}: only openai's fileFromPath may be split off. Review the ncc output.`);
  }
  bundle = bundle.replace(m[0], "Promise.reject(new Error('fileFromPath is not bundled in the CI runner'))");
}
if (lazy.length !== chunks.length) {
  throw new Error(`ncc emitted ${chunks.length} chunk file(s) but ${lazy.length} lazy import(s) were stubbed: ${chunks.join(', ')}`);
}
for (const c of chunks) rmSync(path.join(dist, c));
writeFileSync(bundlePath, bundle);

// ESM output has top-level `import`/`export`; CJS output has neither (only `module.exports`).
const type = /^(import|export)\s/m.test(bundle) ? 'module' : 'commonjs';
const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
writeFileSync(path.join(dist, 'package.json'), `${JSON.stringify({ type, version }, null, 2)}\n`);
console.log(`[agent-runner build] dist/index.js (${type}), version ${version}, stubbed ${lazy.length} lazy chunk(s)`);

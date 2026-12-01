// Bundles the tests (resolving the @/ alias) and runs them with Node's built-in test runner. Needs no extra packages:
// esbuild comes with Vite.
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(tmpdir(), 'svd-tests-'));
const entries = readdirSync(join(root, 'tests')).filter((f) => f.endsWith('.test.ts')).map((f) => join(root, 'tests', f));
await build({
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  entryPoints: entries, outdir: out, bundle: true, platform: 'node', format: 'esm', jsx: 'automatic', logLevel: 'error',
  alias: { '@': join(root, 'src') },
  outExtension: { '.js': '.mjs' },
});
const r = spawnSync(process.execPath, ['--test', ...readdirSync(out).map((f) => join(out, f))], { stdio: 'inherit' });
process.exit(r.status ?? 1);

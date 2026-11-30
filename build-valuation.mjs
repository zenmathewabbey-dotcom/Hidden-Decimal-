import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const cwd = fileURLToPath(new URL('../', import.meta.url));
const env = { ...process.env, NODE_ENV: 'production', PORT: process.env.PORT || '3000', BASE_PATH: process.env.BASE_PATH || '/' };
for (const args of [['run', 'typecheck'], ['--filter', '@workspace/stock-valuation-dashboard', 'build'], ['--filter', '@workspace/api-server', 'build']]) {
  const r = spawnSync(process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', args, { cwd, env, stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.error) throw r.error;
  if (r.status !== 0) process.exit(r.status ?? 1);
}

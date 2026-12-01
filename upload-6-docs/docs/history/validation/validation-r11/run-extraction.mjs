import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const require=createRequire(new URL('../artifacts/api-server/package.json',import.meta.url));
const {buildSync}=require('esbuild');
const root=fileURLToPath(new URL('../',import.meta.url));
buildSync({entryPoints:[fileURLToPath(new URL('./extract-production.ts',import.meta.url))],bundle:true,platform:'node',format:'esm',outfile:fileURLToPath(new URL('./extract-production.mjs',import.meta.url))});
const r=spawnSync(process.execPath,['validation-r11/extract-production.mjs'],{cwd:root,stdio:'inherit'});process.exit(r.status??1);

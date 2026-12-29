import { cp, mkdir, rm, copyFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(root, 'www');

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

for (const item of ['index.html', 'preview-frame.html', 'manifest.json', 'sw.js', 'css', 'js', 'fonts', 'icons', 'vendor']) {
  await cp(resolve(root, item), resolve(out, item), { recursive: true });
}

await build({
  entryPoints: [resolve(root, 'js/app.js')],
  outfile: resolve(out, 'js/app.js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['es2022'],
  sourcemap: false,
  legalComments: 'none'
});

console.log('Nexus native web bundle generated in www/.');

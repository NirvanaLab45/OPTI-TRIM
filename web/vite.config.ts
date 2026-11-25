import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Writes dist/sw.js after the build: the service worker template with the list
 * of every file actually written (so workers and the .wasm engine are included)
 * and a version hash of their contents.
 */
function serviceWorker(): Plugin {
  let outDir = 'dist';
  let root = '.';
  return {
    name: 'opti-trim-service-worker',
    apply: 'build',
    configResolved(config) {
      root = config.root;
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const files: string[] = [];
      const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
          const full = join(dir, name);
          if (statSync(full).isDirectory()) walk(full);
          else files.push(relative(outDir, full).replace(/\\/g, '/'));
        }
      };
      walk(outDir);
      const list = files.filter((f) => f !== 'sw.js' && !f.endsWith('.map')).sort();
      const template = readFileSync(resolve(root, 'sw-template.js'), 'utf8');
      const hash = createHash('sha256').update(template);
      for (const f of list) hash.update(f).update(readFileSync(join(outDir, f)));
      const version = hash.digest('hex').slice(0, 12);
      const sw = template.replace('__VERSION__', JSON.stringify(version)).replace('__FILES__', JSON.stringify(['./', ...list], null, 2));
      writeFileSync(join(outDir, 'sw.js'), sw);
      console.log(`service worker: ${list.length} files, cache version ${version}`);
    },
  };
}

export default defineConfig({
  // Relative asset paths, so the build works from any folder or sub-path.
  base: './',
  plugins: [react(), serviceWorker()],
  // ES-module workers so the worker can import the WebAssembly engine.
  worker: { format: 'es' },
  server: { port: 5173, strictPort: true },
});

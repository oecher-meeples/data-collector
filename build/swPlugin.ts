import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import type { Plugin } from 'vite';

function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? listFiles(join(dir, entry.name)) : [join(dir, entry.name)],
  );
}

/** Schreibt sw.js mit der vollständigen Dateiliste des Builds. */
export function serviceWorker(): Plugin {
  let outDir = '';
  return {
    name: 'service-worker',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const files = listFiles(outDir)
        .map((file) => relative(outDir, file).replaceAll('\\', '/'))
        .filter((file) => file !== 'sw.js')
        .sort();
      const template = readFileSync(resolve('src/sw.template.js'), 'utf8');
      const hash = createHash('sha256').update(template);
      for (const file of files) hash.update(file).update(readFileSync(join(outDir, file)));
      const source = template
        .replace('__SW_VERSION__', JSON.stringify(hash.digest('hex').slice(0, 12)))
        .replace('__SW_ASSETS__', JSON.stringify(files.map((file) => `./${file}`)));
      writeFileSync(join(outDir, 'sw.js'), source);
    },
  };
}

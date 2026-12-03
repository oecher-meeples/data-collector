import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import { serviceWorker } from './build/swPlugin.ts';

const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };

function commit(): string {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return 'lokal';
  }
}

const built = new Date().toISOString().slice(0, 16).replace('T', ' ');

export default defineConfig({
  // Relative Pfade: läuft unter jedem GitHub-Pages-Unterverzeichnis.
  base: './',
  define: { __APP_VERSION__: JSON.stringify(`${version} (${commit()}, ${built} UTC)`) },
  plugins: [serviceWorker()],
});

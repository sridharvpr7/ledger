
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// Include lazy chunks in the offline shell before a screen is first opened.
function offlineShell() {
  return {
    name: 'expensa-offline-shell',
    apply: 'build' as const,
    async writeBundle(options: { dir?: string }, bundle: Record<string, unknown>) {
      const directory = resolve(options.dir ?? 'dist');
      const assets = Object.keys(bundle).filter(name => name.startsWith('assets/')).sort();
      const version = createHash('sha256').update(assets.join('\n')).digest('hex').slice(0, 16);
      const workerPath = resolve(directory, 'sw.js');
      const worker = await readFile(workerPath, 'utf8');
      await writeFile(workerPath, worker
        .replace('expensa-shell-v2', `expensa-shell-${version}`)
        .replace("'/brand/expensa-logo.webp']", `'/brand/expensa-logo.webp', ...${JSON.stringify(assets.map(name => '/' + name))}]`));
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), offlineShell()],

  // Keep frequently changing application code separate from shared libraries.
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/@supabase/')) return 'supabase';
          if (/\/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react';
        },
      },
    },
  },

  preview: {
    host: '0.0.0.0',
    port: 4173,
    allowedHosts: ['ledger-c88p.onrender.com'],
  },

  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    testTimeout: 30000,
  },
});

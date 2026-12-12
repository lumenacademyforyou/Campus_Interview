import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { resolve } from 'node:path';
import { preloadFirstScreen } from './firstScreen.ts';

const root = resolve(import.meta.dirname);
// Each app is its own SPA: send deep links to the app's index.html in dev.
const spaFallback = (): Plugin => ({
  name: 'spa-fallback',
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      const url = req.url ?? '';
      const app = ['campus', 'console'].find((a) => url === `/${a}` || url.startsWith(`/${a}/`));
      if (app && !url.includes('.') && req.headers.accept?.includes('text/html')) req.url = `/${app}/index.html`;
      next();
    });
  },
});

export default defineConfig({
  root,
  plugins: [react(), tailwindcss(), spaFallback(), preloadFirstScreen(root)],
  server: { port: 3005, proxy: { '/api': { target: 'http://localhost:4000', changeOrigin: false } }, fs: { allow: [resolve(root, '..')] } },
  build: {
    outDir: resolve(root, '../dist/web'),
    emptyOutDir: true,
    rollupOptions: {
      input: { index: resolve(root, 'index.html'), campus: resolve(root, 'campus/index.html'), console: resolve(root, 'console/index.html') },
      output: {
        // React, its DOM renderer and the router change only on an upgrade: in a chunk of their own they stay cached
        // across releases, and an edit to the app's own code (shared/validate.ts) no longer re-downloads them.
        manualChunks(id) {
          if (/node_modules\/(react|react-dom|react-router|react-router-dom|scheduler)\//.test(id)) return 'react';
        },
      },
    },
  },
});

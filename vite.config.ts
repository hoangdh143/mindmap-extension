import path from 'path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/**
 * Builds the local MindMap app into extension/app, where the extension's
 * server (server/src/http.ts) serves it on 127.0.0.1. Everything it needs,
 * fonts included, is bundled: the app makes no requests off this machine.
 *
 * `npm run dev` proxies the folder API to a running extension server
 * (MINDMAP_PORT, default 47123), so the app can be developed against real maps.
 */
const port = Number(process.env.MINDMAP_PORT) || 47123

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  server: {
    proxy: {
      // The built viewer that HTML exports are made from (vite.viewer.config.ts).
      '/export-viewer.html': `http://127.0.0.1:${port}`,
      '/api/local': { target: `http://127.0.0.1:${port}`, headers: { Host: `127.0.0.1:${port}` } },
    },
  },
  build: {
    outDir: 'extension/app',
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        // Split long-lived vendor code into its own chunks. Only name packages
        // already in the eager graph: naming a lazy-only package (milkdown,
        // jszip) would pull it into the initial load.
        codeSplitting: {
          groups: [
            {
              name: 'react-vendor',
              test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/,
            },
            { name: 'katex', test: /[\\/]node_modules[\\/]katex[\\/]/ },
          ],
        },
      },
    },
  },
})

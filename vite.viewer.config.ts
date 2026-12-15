import path from 'path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/**
 * Builds the viewer for interactive HTML exports (src/viewer) into the single
 * file extension/app/export-viewer.html. The app and the extension server fill
 * a map into it (src/lib/htmlExport.ts). Runs after the app build, which
 * empties extension/app.
 */

/** Keep only KaTeX's woff2 fonts: every browser that runs the viewer reads them. */
const woff2Only: Plugin = {
  name: 'woff2-only',
  enforce: 'pre',
  transform(code, id) {
    if (!/katex(\.min)?\.css/.test(id)) return null
    return code.replace(/,\s*url\([^)]+\.(?:woff|ttf)\)\s*format\(["'](?:woff|truetype)["']\)/g, '')
  },
}

/** Move the built script and stylesheet into the page itself. */
const singleFile: Plugin = {
  name: 'single-file',
  enforce: 'post',
  generateBundle(_options, bundle) {
    const page = Object.values(bundle).find((f) => f.fileName.endsWith('.html'))
    if (page?.type !== 'asset') throw new Error('The viewer build has no page.')
    let html = String(page.source)
    for (const [name, file] of Object.entries(bundle)) {
      if (file === page) continue
      const url = `/${file.fileName}`
      const tag =
        file.type === 'chunk'
          ? new RegExp(`<script[^>]*src="${url}"[^>]*></script>`)
          : new RegExp(`<link[^>]*href="${url}"[^>]*>`)
      if (!tag.test(html)) throw new Error(`${file.fileName} cannot be put inside the viewer page.`)
      const inline =
        file.type === 'chunk'
          ? // Neither sequence may appear as is inside a script element.
            `<script type="module">${file.code.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '\\x3c!--')}</script>`
          : `<style>${String(file.source)}</style>`
      html = html.replace(tag, () => inline)
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- how a plugin drops an output file
      delete bundle[name]
    }
    page.source = html
  },
}

export default defineConfig({
  plugins: [woff2Only, react(), tailwindcss(), singleFile],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  publicDir: false,
  build: {
    outDir: 'extension/app',
    emptyOutDir: false,
    assetsInlineLimit: () => true,
    cssCodeSplit: false,
    modulePreload: false,
    chunkSizeWarningLimit: 2000,
    rolldownOptions: { input: 'export-viewer.html', output: { codeSplitting: false } },
  },
})

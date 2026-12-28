#!/usr/bin/env node
/**
 * MindMap for Claude Desktop.
 *
 * One process does two jobs:
 *   - an MCP server (stdio) giving Claude tools over the mind maps in one local
 *     folder (MINDMAP_DIR): list, read, search, create and edit cards, plus the
 *     app's spaced-repetition review;
 *   - a web server on 127.0.0.1:MINDMAP_PORT serving the bundled MindMap app,
 *     which reads and saves the same folder, so both sides see each other's
 *     changes. It starts with the server unless auto-start is off, and the
 *     tools can turn it on and off.
 *
 * Folder, port and auto-start come from the extension's settings or MindMap's
 * settings file (settings.ts), which the mindmap_settings tool changes.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { appendFile, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { VIEWER_FILE } from '../../src/lib/htmlExport.js'
import { startAppServer } from './http.js'
import { createAppControl } from './appControl.js'
import { createSettingsControl, loadSettings, resolveSettings, settingsFile } from './settings.js'
import { MapStore } from './store.js'
import { createMcpServer } from './mcp.js'

const VERSION = '0.6.0'

// The extension's settings arrive as MINDMAP_* variables; anything they leave
// out comes from MindMap's settings file (see settings.ts), then the defaults.
const SETTINGS_FILE = settingsFile()
const saved = await loadSettings(SETTINGS_FILE).catch((e: unknown) => {
  console.error('[mindmap] ignoring the settings file:', e instanceof Error ? e.message : e)
  return {}
})
const initial = resolveSettings(process.env, saved)
const store = new MapStore(initial.mapsFolder.value)

// The built app sits next to the server: <bundle>/app beside <bundle>/server/index.js.
const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'app')

function requireAppFiles(): void {
  if (!existsSync(path.join(APP_DIR, 'index.html'))) {
    throw new Error(
      'The MindMap app is missing from this install. Reinstall it from a full build (npm run pack or npm run pack:plugin).'
    )
  }
}

// The port is read on every start, so a port change applies when the app restarts.
const port = () => settings.current().appPort.value
const app = createAppControl(
  () => `http://127.0.0.1:${port()}`,
  async () => {
    requireAppFiles()
    return startAppServer(store, APP_DIR, port())
  }
)
const settings = createSettingsControl({
  file: SETTINGS_FILE,
  env: process.env,
  saved,
  store,
  app,
})

/**
 * Open a URL in the default browser. With MINDMAP_OPEN_LOG set, add it to that
 * file instead: Windows has no opener command that a test can stand in for.
 */
function launch(url: string): Promise<void> {
  const log = process.env['MINDMAP_OPEN_LOG']
  if (log) return appendFile(log, `${url}\n`)
  const [cmd, args]: [string, string[]] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
        : ['xdg-open', [url]]
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' })
    child.once('error', (e) =>
      reject(new Error(`Could not open the browser (${cmd}): ${e.message}`))
    )
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}

const server = createMcpServer({
  store,
  version: VERSION,
  app,
  settings,
  launch,
  viewerTemplate: () => {
    requireAppFiles()
    return readFile(path.join(APP_DIR, VIEWER_FILE), 'utf8')
  },
})

await store.ensureDir().catch((e: unknown) => {
  console.error('[mindmap] could not create the maps folder:', e)
})
await server.connect(new StdioServerTransport())
console.error(`mindmap MCP server ${VERSION} ready; maps folder: ${store.dir}`)
// Unless turned off in the settings, serve the app for as long as Claude runs
// the server, so an open tab or a bookmark keeps working. A failure here only
// affects the app; the tools can turn it on or off later.
if (initial.appAutostart.value) {
  app.start().then(
    (a) =>
      console.error(`MindMap app at ${a.url}${a.shared ? ' (served by another instance)' : ''}`),
    (e: unknown) =>
      console.error(`MindMap app not started: ${e instanceof Error ? e.message : String(e)}`)
  )
} else {
  console.error('MindMap app is off until a tool turns it on (auto-start is off).')
}

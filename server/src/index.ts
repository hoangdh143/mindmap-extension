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
 *     changes.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import os from 'node:os'
import path from 'node:path'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { type AppServer, startAppServer } from './http.js'
import { MapStore } from './store.js'
import { createMcpServer } from './mcp.js'

const VERSION = '0.3.0'

function resolveDir(): string {
  const raw = process.env['MINDMAP_DIR']?.trim()
  // An unfilled ${user_config...} placeholder means the user left the setting empty.
  if (!raw || raw.startsWith('${')) return path.join(os.homedir(), 'Documents', 'MindMaps')
  return path.resolve(raw.replace(/^~(?=$|[\\/])/, os.homedir()))
}

const store = new MapStore(resolveDir())

const DEFAULT_PORT = 47123

function resolvePort(): number {
  const raw = process.env['MINDMAP_PORT']?.trim()
  const port = !raw || raw.startsWith('${') ? DEFAULT_PORT : Number(raw)
  return Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : DEFAULT_PORT
}

// The built app sits next to the server: <bundle>/app beside <bundle>/server/index.js.
const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'app')

let appServer: AppServer | null = null
let appServerError: string | null = null

async function ensureAppServer(): Promise<AppServer> {
  if (appServer) return appServer
  if (!existsSync(path.join(APP_DIR, 'index.html'))) {
    throw new Error(
      'The MindMap app is missing from this extension. Reinstall it from a full build (npm run pack).'
    )
  }
  try {
    appServer = await startAppServer(store, APP_DIR, resolvePort())
    appServerError = null
    return appServer
  } catch (e) {
    appServerError = e instanceof Error ? e.message : String(e)
    throw new Error(appServerError, { cause: e })
  }
}

/** Open a URL in the default browser. */
function launch(url: string): Promise<void> {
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

const server = createMcpServer({ store, version: VERSION, ensureApp: ensureAppServer, launch })

await store.ensureDir().catch((e: unknown) => {
  console.error('[mindmap] could not create the maps folder:', e)
})
await server.connect(new StdioServerTransport())
console.error(`mindmap MCP server ${VERSION} ready; maps folder: ${store.dir}`)
// Serve the app for as long as Claude Desktop runs the extension, so an open
// tab or a bookmark keeps working. A failure here only affects the app.
ensureAppServer().then(
  (app) =>
    console.error(`MindMap app at ${app.url}${app.shared ? ' (served by another instance)' : ''}`),
  () => console.error(`MindMap app not started: ${appServerError}`)
)

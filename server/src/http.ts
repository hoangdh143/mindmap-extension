/**
 * Serves the bundled MindMap app on 127.0.0.1 and gives it the maps folder
 * through a small API under /api/local. Only this machine can connect, and
 * only pages served from here can call the API:
 *   - the server listens on the loopback address only;
 *   - the Host header must name the loopback address (blocks DNS rebinding);
 *   - API calls must carry X-MindMap-Local, a custom header that makes other
 *     sites' browser requests need a CORS preflight, which is never granted.
 */
import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { MapStore } from './store.js'
import { searchMaps } from './search.js'

const API = '/api/local'
const MAX_UPLOAD_BYTES = 200 * 1024 * 1024

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
}

export interface AppServer {
  /** Base URL of the app, e.g. http://127.0.0.1:47123 */
  url: string
  /** True when another copy of this extension already serves the port. */
  shared: boolean
  close(): Promise<void>
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message)
  }
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(JSON.stringify(body))
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > MAX_UPLOAD_BYTES)
      throw new HttpError(413, 'This map is too large to save (over 200 MB).')
    chunks.push(chunk as Buffer)
  }
  return Buffer.concat(chunks)
}

async function handleApi(
  store: MapStore,
  req: IncomingMessage,
  res: ServerResponse,
  route: string
): Promise<void> {
  const method = req.method ?? 'GET'
  if (route === '/ping' && method === 'GET') {
    json(res, 200, { app: 'mindmap', dir: store.dir })
    return
  }
  if (route === '/maps' && method === 'GET') {
    const maps = await store.list()
    json(res, 200, {
      maps: maps.map(({ id, file, title, nodeCount, modified, version, topics, dueCount }) => ({
        id,
        file,
        title,
        nodeCount,
        modified,
        version,
        topics,
        dueCount,
      })),
    })
    return
  }

  if (route === '/search' && method === 'GET') {
    const params = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams
    const q = params.get('q') ?? ''
    const limit = Math.min(200, Math.max(1, Number(params.get('limit')) || 20))
    const { hits } = await searchMaps(store, q, { limit })
    json(res, 200, {
      results: hits.map(({ mapId, mapTitle, nodeId, title, path, snippet }) => ({
        mapId,
        mapTitle,
        nodeId,
        title,
        path,
        snippet,
      })),
    })
    return
  }

  const m = /^\/maps\/([^/]+)(\/version|\/title)?$/.exec(route)
  if (!m?.[1]) throw new HttpError(404, 'Unknown API route.')
  const id = decodeURIComponent(m[1])
  const sub = m[2] ?? ''

  if (sub === '/version' && method === 'GET') {
    const found = await store.findById(id)
    if (!found) throw new HttpError(404, 'No map with this id in the folder.')
    json(res, 200, { version: found.version })
    return
  }

  if (sub === '' && method === 'GET') {
    const found = await store.findById(id)
    if (!found) throw new HttpError(404, 'No map with this id in the folder.')
    const { bytes, version } = await store.withLock(found.file, async () => ({
      bytes: await store.readAsZip(found.file),
      version: await store.versionOf(found.file),
    }))
    res.writeHead(200, {
      'Content-Type': 'application/zip',
      'Cache-Control': 'no-store',
      'X-Map-Version': version,
      'X-Map-File': encodeURIComponent(found.file),
    })
    res.end(bytes)
    return
  }

  if (sub === '' && method === 'PUT') {
    const body = await readBody(req)
    const base = req.headers['x-base-version']
    const found = await store.findById(id)
    let file: string
    if (found) {
      file = found.file
    } else {
      // A new map: name the file after its title.
      const JSZip = (await import('jszip')).default
      const raw: unknown = JSON.parse(
        (await (await JSZip.loadAsync(body)).file('mindmap.json')?.async('string')) ?? '{}'
      )
      const title = typeof raw === 'object' && raw !== null && 'title' in raw ? raw.title : ''
      file = await store.freeName(typeof title === 'string' ? title : '')
    }
    const result = await store.withLock(file, async () => {
      if (found) {
        // Refuse to overwrite changes the app has not seen (Claude edited the file).
        const current = await store.versionOf(file)
        if (base !== current) return null
      }
      await store.writeFromZip(file, body, id)
      return { version: await store.versionOf(file), file }
    })
    if (!result) {
      json(res, 409, { error: 'The map changed in the folder since it was loaded.' })
      return
    }
    json(res, 200, result)
    return
  }

  if (sub === '/title' && method === 'PUT') {
    const { title } = JSON.parse((await readBody(req)).toString('utf8')) as { title?: unknown }
    if (typeof title !== 'string' || !title.trim()) throw new HttpError(400, 'A title is required.')
    const found = await store.findById(id)
    if (!found) throw new HttpError(404, 'No map with this id in the folder.')
    await store.edit(found.file, (map) => {
      map.root.title = title.trim()
    })
    json(res, 200, { ok: true })
    return
  }

  if (sub === '' && method === 'DELETE') {
    const found = await store.findById(id)
    if (!found) throw new HttpError(404, 'No map with this id in the folder.')
    const moved = await store.withLock(found.file, () => store.trash(found.file))
    json(res, 200, { trashed: moved })
    return
  }

  throw new HttpError(405, 'Method not allowed.')
}

async function serveStatic(appDir: string, urlPath: string, res: ServerResponse): Promise<void> {
  let rel: string
  try {
    rel = decodeURIComponent(urlPath)
  } catch {
    throw new HttpError(400, 'Bad path.')
  }
  const abs = path.resolve(appDir, `.${rel}`)
  const inside = abs === appDir || abs.startsWith(appDir + path.sep)
  let file = inside ? abs : null
  if (file) {
    const stat = await fs.stat(file).catch(() => null)
    if (!stat?.isFile()) file = null
  }
  // Client-side routes (/maps, /dashboard) get the app shell; missing assets get a 404.
  if (!file) {
    if (path.extname(rel)) throw new HttpError(404, 'Not found.')
    file = path.join(appDir, 'index.html')
  }
  const body = await fs.readFile(file)
  const hashed = file.includes(`${path.sep}assets${path.sep}`)
  res.writeHead(200, {
    'Content-Type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
    'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(body)
}

export function createAppServer(store: MapStore, appDir: string, port: number): Server {
  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`])
  return createServer((req, res) => void handle(req, res))

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      if (!allowedHosts.has(req.headers.host ?? '')) throw new HttpError(403, 'Forbidden host.')
      const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`)
      if (url.pathname === API || url.pathname.startsWith(`${API}/`)) {
        if (req.headers['x-mindmap-local'] !== '1') throw new HttpError(403, 'Forbidden.')
        await handleApi(store, req, res, url.pathname.slice(API.length) || '/')
        return
      }
      if (req.method !== 'GET' && req.method !== 'HEAD')
        throw new HttpError(405, 'Method not allowed.')
      await serveStatic(appDir, url.pathname, res)
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500
      if (status === 500) console.error('[mindmap http]', e)
      if (!res.headersSent) json(res, status, { error: e instanceof Error ? e.message : String(e) })
      else res.end()
    }
  }
}

/**
 * Start serving on 127.0.0.1:<port>. When the port is already taken by
 * another copy of this extension (a second Claude Desktop window, say),
 * reuse it instead of failing.
 */
export async function startAppServer(
  store: MapStore,
  appDir: string,
  port: number
): Promise<AppServer> {
  const url = `http://127.0.0.1:${port}`
  const server = createAppServer(store, appDir, port)
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, '127.0.0.1', () => {
        server.off('error', reject)
        resolve()
      })
    })
    return {
      url,
      shared: false,
      close: () =>
        new Promise((r) => {
          server.close(() => r())
          // Drop idle keep-alive connections from open tabs, or close() waits on them.
          server.closeAllConnections()
        }),
    }
  } catch (e) {
    if (!(e instanceof Error) || !('code' in e) || e.code !== 'EADDRINUSE') throw e
    const ping = await fetch(`${url}${API}/ping`, { headers: { 'X-MindMap-Local': '1' } })
      .then((r) => (r.ok ? (r.json() as Promise<{ app?: string }>) : null))
      .catch(() => null)
    if (ping?.app === 'mindmap') return { url, shared: true, close: () => Promise.resolve() }
    throw new Error(
      `Port ${port} is in use by another program. Pick a different "App port" in the MindMap extension settings.`,
      { cause: e }
    )
  }
}

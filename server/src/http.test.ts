import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import JSZip from 'jszip'
import { createAppServer, startAppServer } from './http.js'
import { MapStore } from './store.js'
import { createNode, type MapNode } from './tree.js'

let root: string
let mapsDir: string
let appDir: string
let store: MapStore
let server: Server
let port: number

/** A free port: listen on 0, read it, close. */
async function freePort(): Promise<number> {
  const s = createServer()
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r))
  const p = (s.address() as AddressInfo).port
  await new Promise((r) => s.close(r))
  return p
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'mindmap-http-'))
  mapsDir = path.join(root, 'maps')
  appDir = path.join(root, 'app')
  await fs.mkdir(path.join(appDir, 'assets'), { recursive: true })
  await fs.writeFile(path.join(appDir, 'index.html'), '<!doctype html><title>app</title>')
  await fs.writeFile(path.join(appDir, 'assets', 'main-abc.js'), 'console.log(1)')
  await fs.writeFile(path.join(appDir, 'robots.weird'), 'x')
  await fs.writeFile(path.join(root, 'secret.txt'), 'secret')
  store = new MapStore(mapsDir)
  port = await freePort()
  server = createAppServer(store, appDir, port)
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', r))
})

afterEach(async () => {
  await new Promise((r) => server.close(r))
  await fs.rm(root, { recursive: true, force: true })
})

interface Reply {
  status: number
  headers: Record<string, string | string[] | undefined>
  body: Buffer
  json: () => unknown
}

/** Raw HTTP, so the Host header and odd paths go out exactly as written. */
function send(
  method: string,
  urlPath: string,
  opts: { headers?: Record<string, string>; body?: Buffer | string; host?: string } = {}
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        method,
        path: urlPath,
        headers: { Host: opts.host ?? `127.0.0.1:${port}`, ...opts.headers },
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => {
          const body = Buffer.concat(chunks)
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body,
            json: () => JSON.parse(body.toString('utf8')) as unknown,
          })
        })
      }
    )
    req.on('error', reject)
    req.end(opts.body)
  })
}

const LOCAL = { 'X-MindMap-Local': '1' }
const api = (method: string, route: string, opts: Parameters<typeof send>[2] = {}) =>
  send(method, `/api/local${route}`, { ...opts, headers: { ...LOCAL, ...opts.headers } })

async function zipOf(node: MapNode | Record<string, unknown> | null): Promise<Buffer> {
  const zip = new JSZip()
  if (node) zip.file('mindmap.json', JSON.stringify(node))
  return zip.generateAsync({ type: 'nodebuffer' })
}

async function seed(title = 'Biology', file = 'Bio.json'): Promise<MapNode> {
  const node = createNode({ title, children: [{ title: 'Cells', note: 'unit of life' }] })
  await store.save({ file, format: MapStore.formatOf(file), root: node })
  return node
}

describe('request guards', () => {
  it('refuses foreign Host headers (DNS rebinding)', async () => {
    const r = await send('GET', '/', { host: `evil.example:${port}` })
    expect(r.status).toBe(403)
    expect(r.json()).toEqual({ error: 'Forbidden host.' })
  })

  it('accepts localhost as a host name', async () => {
    expect((await send('GET', '/', { host: `localhost:${port}` })).status).toBe(200)
  })

  it('refuses API calls without X-MindMap-Local', async () => {
    expect((await send('GET', '/api/local/ping')).status).toBe(403)
    expect(
      (await send('GET', '/api/local/ping', { headers: { 'X-MindMap-Local': '0' } })).status
    ).toBe(403)
  })
})

describe('API', () => {
  it('answers /ping with the folder', async () => {
    const r = await api('GET', '/ping')
    expect(r.status).toBe(200)
    expect(r.headers['cache-control']).toBe('no-store')
    expect(r.json()).toEqual({ app: 'mindmap', dir: mapsDir })
  })

  it('lists maps without internal fields', async () => {
    const node = await seed()
    const body = (await api('GET', '/maps')).json() as { maps: Record<string, unknown>[] }
    expect(body.maps).toHaveLength(1)
    expect(body.maps[0]).toMatchObject({
      id: node.id,
      file: 'Bio.json',
      title: 'Biology',
      nodeCount: 1,
      topics: ['Cells'],
      dueCount: 0,
    })
    expect(body.maps[0]).not.toHaveProperty('sizeBytes')
  })

  it('serves a map as zip with its version and file name', async () => {
    const node = await seed('Bio', 'sub/My Bio.json')
    const r = await api('GET', `/maps/${node.id}`)
    expect(r.status).toBe(200)
    expect(r.headers['content-type']).toBe('application/zip')
    expect(r.headers['x-map-version']).toBe(await store.versionOf('sub/My Bio.json'))
    expect(r.headers['x-map-file']).toBe(encodeURIComponent('sub/My Bio.json'))
    const zip = await JSZip.loadAsync(r.body)
    expect(
      (JSON.parse((await zip.file('mindmap.json')?.async('string')) ?? '') as MapNode).id
    ).toBe(node.id)

    const v = await api('GET', `/maps/${node.id}/version`)
    expect(v.json()).toEqual({ version: r.headers['x-map-version'] })
  })

  it('answers 404 for unknown maps and routes, and 405 for wrong methods', async () => {
    for (const [method, route] of [
      ['GET', '/maps/nope'],
      ['GET', '/maps/nope/version'],
      ['DELETE', '/maps/nope'],
      ['GET', '/nothing'],
      ['GET', '/maps/a/b/c'],
    ] as const) {
      expect((await api(method, route)).status, `${method} ${route}`).toBe(404)
    }
    await expect(api('PUT', '/maps/nope/title', { body: '{"title":"x"}' })).resolves.toMatchObject({
      status: 404,
    })
    expect((await api('POST', '/maps/x')).status).toBe(405)
    expect((await api('POST', '/ping')).status).toBe(404)
  })

  it('saves a new map under a free name made from its title', async () => {
    await seed('Bio', 'Bio.mindmap.zip')
    const node = createNode({ title: 'Bio' })
    const r = await api('PUT', `/maps/${node.id}`, { body: await zipOf(node) })
    expect(r.status).toBe(200)
    const body = r.json() as { file: string; version: string }
    expect(body.file).toBe('Bio (2).mindmap.zip')
    expect(body.version).toBe(await store.versionOf(body.file))
  })

  it('refuses uploads that are not maps, without writing a file', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const node = createNode({ title: 'x' })
    // Bad uploads surface as 500 (store errors are not HttpErrors) and are logged.
    for (const body of [await zipOf({ ...node, title: 7 }), await zipOf(null)]) {
      const r = await api('PUT', `/maps/${node.id}`, { body })
      expect(r.status).toBe(500)
    }
    expect(errors).toHaveBeenCalled()
    expect(await store.list()).toEqual([])
    errors.mockRestore()
  })

  it('overwrites a map only from the version the app loaded (409 otherwise)', async () => {
    const node = await seed()
    const v1 = await store.versionOf('Bio.json')
    node.title = 'Biology 2'
    const ok = await api('PUT', `/maps/${node.id}`, {
      body: await zipOf(node),
      headers: { 'X-Base-Version': v1 },
    })
    expect(ok.status).toBe(200)
    expect((await store.load('Bio.json')).root.title).toBe('Biology 2')

    node.title = 'stale'
    const stale = await api('PUT', `/maps/${node.id}`, {
      body: await zipOf(node),
      headers: { 'X-Base-Version': v1 },
    })
    expect(stale.status).toBe(409)
    expect((await store.load('Bio.json')).root.title).toBe('Biology 2')
  })

  it('renames a map and validates the title', async () => {
    const node = await seed()
    const r = await api('PUT', `/maps/${node.id}/title`, {
      body: JSON.stringify({ title: '  Cells 101 ' }),
    })
    expect(r.json()).toEqual({ ok: true })
    expect((await store.load('Bio.json')).root.title).toBe('Cells 101')
    const bad = await api('PUT', `/maps/${node.id}/title`, { body: JSON.stringify({ title: ' ' }) })
    expect(bad.status).toBe(400)
    expect(bad.json()).toEqual({ error: 'A title is required.' })
  })

  it('moves a deleted map to .trash', async () => {
    const node = await seed()
    const r = await api('DELETE', `/maps/${node.id}`)
    expect((r.json() as { trashed: string }).trashed).toMatch(/^\.trash\//)
    expect(await store.exists('Bio.json')).toBe(false)
  })

  it('searches cards, clamping the limit', async () => {
    await seed()
    const r = await api('GET', '/search?q=life&limit=0')
    const body = r.json() as { results: Record<string, unknown>[] }
    expect(body.results).toHaveLength(1)
    expect(body.results[0]).toMatchObject({
      mapTitle: 'Biology',
      title: 'Cells',
      path: ['Biology'],
      snippet: 'unit of life',
    })
    expect(body.results[0]).not.toHaveProperty('file')
    expect(((await api('GET', '/search')).json() as { results: unknown[] }).results).toEqual([])
  })

  it('refuses uploads over 200 MB with 413', async () => {
    const big = Buffer.alloc(201 * 1024 * 1024)
    const r = await api('PUT', '/maps/whatever', { body: big })
    expect(r.status).toBe(413)
  })
})

describe('static app', () => {
  it('serves files with types and caching by kind', async () => {
    const index = await send('GET', '/')
    expect(index.status).toBe(200)
    expect(index.headers['content-type']).toBe('text/html; charset=utf-8')
    expect(index.headers['cache-control']).toBe('no-cache')
    expect(index.headers['x-content-type-options']).toBe('nosniff')

    const asset = await send('GET', '/assets/main-abc.js')
    expect(asset.headers['content-type']).toBe('text/javascript; charset=utf-8')
    expect(asset.headers['cache-control']).toContain('immutable')

    expect((await send('GET', '/robots.weird')).headers['content-type']).toBe(
      'application/octet-stream'
    )
    expect((await send('HEAD', '/')).status).toBe(200)
  })

  it('gives client-side routes the app shell and missing files a 404', async () => {
    const r = await send('GET', '/dashboard?id=1')
    expect(r.status).toBe(200)
    expect(r.body.toString()).toContain('<title>app</title>')
    expect((await send('GET', '/assets')).body.toString()).toContain('<title>app</title>')
    expect((await send('GET', '/missing.js')).status).toBe(404)
  })

  it('never serves files outside the app folder', async () => {
    for (const p of ['/../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt']) {
      const r = await send('GET', p)
      expect(r.body.toString(), p).not.toContain('secret')
    }
  })

  it('refuses bad paths and other methods', async () => {
    expect((await send('GET', '/%E0%A4%A')).status).toBe(400)
    expect((await send('POST', '/')).status).toBe(405)
  })
})

describe('startAppServer', () => {
  it('listens on the port and closes again', async () => {
    const p = await freePort()
    const app = await startAppServer(store, appDir, p)
    expect(app).toMatchObject({ url: `http://127.0.0.1:${p}`, shared: false })
    await app.close()
  })

  it('closes at once even while a browser keeps a connection open', async () => {
    const p = await freePort()
    const app = await startAppServer(store, appDir, p)
    // fetch keeps the connection alive after the response, as a browser tab does.
    expect((await fetch(`http://127.0.0.1:${p}/`)).status).toBe(200)
    const t = Date.now()
    await app.close()
    expect(Date.now() - t).toBeLessThan(1000)
    await expect(fetch(`http://127.0.0.1:${p}/`)).rejects.toThrow()
  })

  it('shares a port already served by another copy of the app', async () => {
    const app = await startAppServer(store, appDir, port)
    expect(app).toMatchObject({ url: `http://127.0.0.1:${port}`, shared: true })
    await app.close()
  })

  it('explains when another program holds the port', async () => {
    const other = createServer((_req, res) => res.writeHead(404).end())
    const p = await freePort()
    await new Promise<void>((r) => other.listen(p, '127.0.0.1', r))
    try {
      await expect(startAppServer(store, appDir, p)).rejects.toThrow(/in use by another program/)
    } finally {
      await new Promise((r) => other.close(r))
    }
  })

  it('passes other listen errors through', async () => {
    await expect(startAppServer(store, appDir, 99999)).rejects.toThrow()
  })
})

// End-to-end: starts the bundled server over stdio, as Claude Desktop does, and
// drives every tool against a temp folder holding an app-style .mindmap.zip.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile, writeFile, chmod, readdir } from 'node:fs/promises'
import http from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import JSZip from 'jszip'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const here = path.dirname(fileURLToPath(import.meta.url))
let dir, binDir, client
const PORT = 40000 + Math.floor(Math.random() * 20000)
const BASE = `http://127.0.0.1:${PORT}`
const H = { 'X-MindMap-Local': '1' }

const node = (id, title, extra = {}) => ({
  id,
  title,
  note: '',
  children: [],
  lastReviewed: null,
  reviewCount: 0,
  easinessFactor: 2.5,
  interval: 0,
  feynmanExplanation: null,
  attachments: [],
  tags: [],
  ...extra,
})

async function call(name, args = {}) {
  const r = await client.callTool({ name, arguments: args })
  return { text: r.content.map((c) => c.text).join('\n'), isError: !!r.isError }
}
const idOf = (text, title) => text.match(new RegExp(`${title}[^\\n]*?\\[id: ([^\\]]+)\\]`))[1]

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'mindmap-ext-'))
  // Same shape exportFile() in the web app writes.
  const zip = new JSZip()
  zip.file('attachments/att1.png', Buffer.from('fakepng'), { compression: 'STORE' })
  zip.file('attachments/att2.png', Buffer.from('gone'), { compression: 'STORE' })
  const root = node('root', 'Biology', {
    children: [
      node('cells', 'Cells', {
        note: 'The basic unit of life.',
        tags: ['core'],
        attachments: [
          {
            id: 'att1',
            name: 'cell.png',
            mimeType: 'image/png',
            data: null,
            file: 'attachments/att1.png',
            size: 7,
          },
        ],
        children: [
          node('mito', 'Mitochondria', {
            lastReviewed: '2020-01-01T00:00:00.000Z',
            interval: 1,
            reviewCount: 1,
          }),
        ],
      }),
      node('gen', 'Genetics', {
        attachments: [
          {
            id: 'att2',
            name: 'dna.png',
            mimeType: 'image/png',
            data: null,
            file: 'attachments/att2.png',
            size: 4,
          },
        ],
      }),
    ],
  })
  zip.file('mindmap.json', JSON.stringify(root))
  await writeFile(
    path.join(dir, 'Biology.mindmap.zip'),
    await zip.generateAsync({ type: 'nodebuffer' })
  )
  await writeFile(path.join(dir, 'notes.json'), JSON.stringify({ unrelated: true }))

  // Stand-ins for the commands that open a browser, logging the URL instead.
  // Windows can't use them, so there the server writes the log itself.
  binDir = await mkdtemp(path.join(tmpdir(), 'mindmap-bin-'))
  for (const name of ['open', 'xdg-open']) {
    const fake = path.join(binDir, name)
    await writeFile(fake, `#!/bin/sh\necho "$@" >> "${binDir}/opened.log"\n`)
    await chmod(fake, 0o755)
  }

  client = new Client({ name: 'test', version: '0' })
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [path.join(here, '..', '..', 'extension', 'server', 'index.js')],
      env: {
        ...process.env,
        MINDMAP_DIR: dir,
        MINDMAP_PORT: String(PORT),
        // Keep the user's own MindMap settings out of the test.
        MINDMAP_SETTINGS: path.join(binDir, 'settings.json'),
        ...(process.platform === 'win32'
          ? { MINDMAP_OPEN_LOG: path.join(binDir, 'opened.log') }
          : { PATH: `${binDir}:${process.env.PATH}` }),
      },
      stderr: 'ignore',
    })
  )
})

after(async () => {
  await client?.close()
  await rm(dir, { recursive: true, force: true })
  await rm(binDir, { recursive: true, force: true })
})

async function waitForApp() {
  for (let i = 0; i < 50; i++) {
    const ok = await fetch(`${BASE}/api/local/ping`, { headers: H })
      .then((r) => r.ok)
      .catch(() => false)
    if (ok) return
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error('app server did not start')
}

test('lists every tool', async () => {
  const { tools } = await client.listTools()
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    'add_nodes',
    'create_mindmap',
    'delete_node',
    'export_mindmap',
    'get_node',
    'list_due_reviews',
    'list_mindmaps',
    'mindmap_app_status',
    'mindmap_settings',
    'move_node',
    'open_mindmap_app',
    'read_mindmap',
    'record_review',
    'search_mindmaps',
    'start_mindmap_app',
    'stop_mindmap_app',
    'update_node',
  ])
})

test('lists maps and skips non-map files', async () => {
  const { text } = await call('list_mindmaps')
  assert.match(text, /Biology\.mindmap\.zip — "Biology", 3 cards/)
  assert.doesNotMatch(text, /notes\.json/)
})

test('exports a map as one self-contained page', async () => {
  const r = await call('export_mindmap', { file: 'Biology.mindmap.zip', output: 'Shared' })
  assert.equal(r.isError, false, r.text)
  const html = await readFile(path.join(dir, 'Shared.html'), 'utf8')
  assert.match(html, /<title>Biology<\/title>/)
  assert.match(html, /The basic unit of life\./)
  // The attached picture is inside, the review history is not.
  assert.ok(html.includes(`data:image/png;base64,${Buffer.from('fakepng').toString('base64')}`))
  assert.doesNotMatch(html, /2020-01-01T00:00/)
  // Nothing is loaded from other files.
  assert.doesNotMatch(html, /<script[^>]+src=|<link[^>]+stylesheet/)
})

test('reads, searches and shows cards', async () => {
  const r = await call('read_mindmap', { file: 'Biology.mindmap.zip' })
  assert.match(r.text, /- Cells #core \[id: cells\] \(1 attachment\(s\)\)/)
  assert.match(r.text, /> The basic unit of life\./)
  assert.match(r.text, /Mitochondria \[id: mito\] \(review due\)/)
  assert.match(
    (await call('search_mindmaps', { query: 'unit of life' })).text,
    /Biology › Cells \[id: cells\]/
  )
  assert.match((await call('search_mindmaps', { query: '#core' })).text, /1 card/)
  const g = await call('get_node', { file: 'Biology.mindmap.zip', node_id: 'cells' })
  assert.match(g.text, /path: Biology › Cells/)
  assert.match(g.text, /cell\.png \(image\/png, 7 bytes\)/)
})

test('folder API lists topics and due counts, and searches', async () => {
  await waitForApp()
  const list = (await (await fetch(`${BASE}/api/local/maps`, { headers: H })).json()).maps
  const bio = list.find((m) => m.file === 'Biology.mindmap.zip')
  assert.deepEqual(bio.topics, ['Cells', 'Genetics'])
  assert.equal(bio.dueCount, 1, 'Mitochondria is due')

  const search = (q) =>
    fetch(`${BASE}/api/local/search?q=${encodeURIComponent(q)}`, { headers: H }).then((r) =>
      r.json()
    )
  const { results } = await search('unit of life')
  assert.equal(results.length, 1)
  assert.deepEqual(results[0], {
    mapId: 'root',
    mapTitle: 'Biology',
    nodeId: 'cells',
    title: 'Cells',
    path: ['Biology'],
    snippet: 'The basic unit of life.',
  })
  assert.deepEqual(
    (await search('mito')).results.map((r) => r.path),
    [['Biology', 'Cells']]
  )
  assert.equal((await search('#core')).results[0].nodeId, 'cells')
  assert.deepEqual((await search('')).results, [])
  assert.equal((await fetch(`${BASE}/api/local/search?q=x`)).status, 403, 'needs the custom header')
})

test('edits a zip map, keeping and pruning attachments', async () => {
  const file = 'Biology.mindmap.zip'
  const add = await call('add_nodes', {
    file,
    parent_id: 'cells',
    nodes: [{ title: 'Ribosome', note: 'Makes proteins.', tags: ['#Organelle'] }],
    outline: '- Nucleus #organelle\n  - DNA\n- Membrane',
  })
  assert.match(add.text, /Added 4 card/)
  const nucleus = idOf(add.text, 'Nucleus')
  assert.equal(
    (
      await call('update_node', {
        file,
        node_id: nucleus,
        append_note: 'Holds DNA.',
        add_tags: ['core'],
      })
    ).isError,
    false
  )
  assert.equal(
    (await call('move_node', { file, node_id: nucleus, new_parent_id: 'root', index: 0 })).isError,
    false
  )
  assert.equal((await call('delete_node', { file, node_id: 'gen' })).isError, false)
  assert.equal((await call('record_review', { file, node_id: 'mito', quality: 5 })).isError, false)

  const zip = await JSZip.loadAsync(await readFile(path.join(dir, file)))
  const root = JSON.parse(await zip.file('mindmap.json').async('string'))
  assert.deepEqual(
    root.children.map((c) => c.title),
    ['Nucleus', 'Cells']
  )
  assert.equal(root.children[0].note, 'Holds DNA.')
  assert.deepEqual(root.children[0].tags, ['organelle', 'core'])
  assert.equal(root.children[0].children[0].title, 'DNA')
  const cells = root.children[1]
  assert.deepEqual(
    cells.children.map((c) => c.title),
    ['Mitochondria', 'Ribosome', 'Membrane']
  )
  assert.deepEqual(cells.children[1].tags, ['organelle'])
  assert.equal(cells.children[0].reviewCount, 2)
  assert.equal(cells.children[0].interval, 6)
  assert.ok(zip.file('attachments/att1.png'), 'kept attachment of surviving card')
  assert.equal(await zip.file('attachments/att1.png').async('string'), 'fakepng')
  assert.equal(zip.file('attachments/att2.png'), null, 'pruned attachment of deleted card')
  // Every new card has the fields the web app's Node type expects.
  for (const k of [
    'id',
    'note',
    'children',
    'lastReviewed',
    'reviewCount',
    'easinessFactor',
    'interval',
    'feynmanExplanation',
    'attachments',
    'tags',
  ]) {
    assert.ok(k in cells.children[1], `missing ${k}`)
  }
})

test('creates maps in both formats', async () => {
  const z = await call('create_mindmap', {
    file: 'Physics',
    title: 'Physics',
    outline: '- Mechanics\n  - Newton\n- Optics',
  })
  assert.match(z.text, /Created Physics\.mindmap\.zip with 3 cards/)
  const j = await call('create_mindmap', {
    file: 'chem.json',
    title: 'Chemistry',
    nodes: [{ title: 'Atoms' }],
  })
  assert.match(j.text, /Created chem\.json with 1 cards/)
  const raw = JSON.parse(await readFile(path.join(dir, 'chem.json'), 'utf8'))
  assert.equal(raw.title, 'Chemistry')
  assert.equal(raw.children[0].title, 'Atoms')
  assert.equal((await call('create_mindmap', { file: 'chem.json', title: 'x' })).isError, true)
})

test('rejects unsafe or invalid requests', async () => {
  assert.equal((await call('read_mindmap', { file: '../outside.json' })).isError, true)
  assert.equal((await call('read_mindmap', { file: '/etc/passwd.json' })).isError, true)
  assert.equal(
    (await call('delete_node', { file: 'Biology.mindmap.zip', node_id: 'root' })).isError,
    true
  )
  assert.equal(
    (
      await call('move_node', {
        file: 'Biology.mindmap.zip',
        node_id: 'cells',
        new_parent_id: 'mito',
      })
    ).isError,
    true
  )
  const missing = await call('get_node', { file: 'Biology.mindmap.zip', node_id: 'nope' })
  assert.match(missing.text, /No node with id "nope"/)
})

test('parallel edits to one file are not lost', async () => {
  const file = 'Physics.mindmap.zip'
  await Promise.all(
    Array.from({ length: 8 }, (_, i) => call('add_nodes', { file, nodes: [{ title: `P${i}` }] }))
  )
  const { text } = await call('read_mindmap', { file, max_depth: 1 })
  for (let i = 0; i < 8; i++) assert.match(text, new RegExp(`- P${i} `))
})

test('serves the bundled app', async () => {
  await waitForApp()
  for (const route of ['/', '/maps', '/dashboard?id=x']) {
    const res = await fetch(`${BASE}${route}`)
    assert.equal(res.status, 200)
    assert.match(await res.text(), /<div id="root">/)
  }
  assert.equal((await fetch(`${BASE}/assets/missing.js`)).status, 404)
  // Paths escaping the app folder never reach the file system: they get the app shell.
  const escaped = await (await fetch(`${BASE}/..%2f..%2f..%2f..%2fetc%2fpasswd`)).text()
  assert.doesNotMatch(escaped, /root:/)
  assert.match(escaped, /<div id="root">/)
})

test('folder API refuses foreign pages and hosts', async () => {
  await waitForApp()
  assert.equal((await fetch(`${BASE}/api/local/maps`)).status, 403, 'needs the custom header')
  const status = await new Promise((resolve, reject) => {
    http
      .get(
        {
          host: '127.0.0.1',
          port: PORT,
          path: '/api/local/maps',
          headers: { ...H, Host: `evil.example:${PORT}` },
        },
        (r) => {
          r.resume()
          resolve(r.statusCode)
        }
      )
      .on('error', reject)
  })
  assert.equal(status, 403, 'DNS-rebinding host is refused')
})

test('app and Claude share the folder', async () => {
  await waitForApp()
  const list = (await (await fetch(`${BASE}/api/local/maps`, { headers: H })).json()).maps
  const bio = list.find((m) => m.file === 'Biology.mindmap.zip')
  assert.equal(bio.id, 'root')

  // App loads the map.
  const got = await fetch(`${BASE}/api/local/maps/root`, { headers: H })
  assert.equal(got.status, 200)
  const version = got.headers.get('x-map-version')
  const zip = await JSZip.loadAsync(Buffer.from(await got.arrayBuffer()))
  const root = JSON.parse(await zip.file('mindmap.json').async('string'))

  // Claude edits it; the app's version is now stale and its save is refused.
  await call('update_node', {
    file: 'Biology.mindmap.zip',
    node_id: 'cells',
    append_note: 'From Claude.',
  })
  const v2 = (await (await fetch(`${BASE}/api/local/maps/root/version`, { headers: H })).json())
    .version
  assert.notEqual(v2, version)
  root.title = 'Biology (app)'
  zip.file('mindmap.json', JSON.stringify(root))
  const body = await zip.generateAsync({ type: 'nodebuffer' })
  const put = (base) =>
    fetch(`${BASE}/api/local/maps/root`, {
      method: 'PUT',
      headers: { ...H, 'Content-Type': 'application/zip', 'X-Base-Version': base },
      body,
    })
  assert.equal((await put(version)).status, 409)
  const ok = await put(v2)
  assert.equal(ok.status, 200)
  assert.match(
    (await call('read_mindmap', { file: 'Biology.mindmap.zip', max_depth: 0 })).text,
    /Biology \(app\)/
  )

  // A map made in the app becomes a new file named after its title.
  const fresh = new JSZip()
  fresh.file('mindmap.json', JSON.stringify(node('new-map', 'Ideas / Plans')))
  const created = await fetch(`${BASE}/api/local/maps/new-map`, {
    method: 'PUT',
    headers: { ...H, 'Content-Type': 'application/zip' },
    body: await fresh.generateAsync({ type: 'nodebuffer' }),
  })
  assert.equal(created.status, 200)
  assert.equal((await created.json()).file, 'Ideas Plans.mindmap.zip')
  assert.match((await call('list_mindmaps')).text, /Ideas Plans\.mindmap\.zip/)

  // A JSON map is served as a zip and saved back as JSON.
  const chem = list.find((m) => m.file === 'chem.json')
  const chemRes = await fetch(`${BASE}/api/local/maps/${chem.id}`, { headers: H })
  const chemZip = await JSZip.loadAsync(Buffer.from(await chemRes.arrayBuffer()))
  const chemRoot = JSON.parse(await chemZip.file('mindmap.json').async('string'))
  chemRoot.children.push(node('mol', 'Molecules'))
  chemZip.file('mindmap.json', JSON.stringify(chemRoot))
  const chemPut = await fetch(`${BASE}/api/local/maps/${chem.id}`, {
    method: 'PUT',
    headers: { ...H, 'X-Base-Version': chemRes.headers.get('x-map-version') },
    body: await chemZip.generateAsync({ type: 'nodebuffer' }),
  })
  assert.equal(chemPut.status, 200)
  assert.equal(
    JSON.parse(await readFile(path.join(dir, 'chem.json'), 'utf8')).children[1].title,
    'Molecules'
  )

  // Rename and delete from the maps page; deleting moves the file to .trash.
  assert.equal(
    (
      await fetch(`${BASE}/api/local/maps/new-map/title`, {
        method: 'PUT',
        headers: { ...H, 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Renamed' }),
      })
    ).status,
    200
  )
  assert.match(
    (await call('read_mindmap', { file: 'Ideas Plans.mindmap.zip', max_depth: 0 })).text,
    /- Renamed/
  )
  assert.equal(
    (await fetch(`${BASE}/api/local/maps/new-map`, { method: 'DELETE', headers: H })).status,
    200
  )
  assert.doesNotMatch((await call('list_mindmaps')).text, /Ideas Plans/)
  assert.equal((await readdir(path.join(dir, '.trash'))).length, 1)
})

test('open_mindmap_app opens the list or one map', async () => {
  await waitForApp()
  assert.equal((await call('open_mindmap_app')).isError, false)
  const one = await call('open_mindmap_app', { file: 'Biology.mindmap.zip', node_id: 'cells' })
  assert.equal(one.isError, false)
  assert.equal(
    (await call('open_mindmap_app', { file: 'Biology.mindmap.zip', node_id: 'nope' })).isError,
    true
  )
  // The opener runs detached; give it a moment to write.
  let log = []
  for (let i = 0; i < 40 && log.length < 2; i++) {
    log = (await readFile(path.join(binDir, 'opened.log'), 'utf8').catch(() => ''))
      .trim()
      .split('\n')
      .filter(Boolean)
    if (log.length < 2) await new Promise((r) => setTimeout(r, 50))
  }
  assert.deepEqual(log.sort(), [`${BASE}/dashboard?id=root&card=cells`, `${BASE}/maps`])
})

test('the tools turn the app off and on again', async () => {
  await waitForApp()
  assert.match((await call('mindmap_app_status')).text, /is on at/)
  assert.match((await call('stop_mindmap_app')).text, /Turned the MindMap app off/)
  await assert.rejects(fetch(`${BASE}/api/local/ping`, { headers: H }))
  assert.match((await call('mindmap_app_status')).text, /is off/)
  assert.match((await call('start_mindmap_app')).text, /Turned the MindMap app on/)
  await waitForApp()
})

test('mindmap_settings shows and saves settings in its own file', async () => {
  const shown = (await call('mindmap_settings')).text
  assert.match(shown, /Maps folder: .* \(from the extension's settings in Claude Desktop\)/)
  assert.match(shown, /Start the app automatically: on \(default\)/)
  assert.match(
    (await call('mindmap_settings', { app_autostart: false })).text,
    /automatically: off/
  )
  const saved = JSON.parse(await readFile(path.join(binDir, 'settings.json'), 'utf8'))
  assert.deepEqual(saved, { appAutostart: false })
})

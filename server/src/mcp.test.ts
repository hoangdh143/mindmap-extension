import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import JSZip from 'jszip'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createAppControl } from './appControl.js'
import type { AppServer } from './http.js'
import { createMcpServer } from './mcp.js'
import { createSettingsControl } from './settings.js'
import { MapStore } from './store.js'
import { createNode, findNode, type MapNode } from './tree.js'

const DAY = 86_400_000
const TEMPLATE =
  '<title>__MINDMAP_TITLE__</title><script type="application/json">__MINDMAP_DATA__</script>'
let dir: string
let store: MapStore
let client: Client
let launch: ReturnType<typeof vi.fn<(url: string) => Promise<void>>>
let openApp: ReturnType<typeof vi.fn<() => Promise<AppServer>>>
let closeApp: ReturnType<typeof vi.fn<() => Promise<void>>>
let settingsFile: string

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mindmap-mcp-'))
  store = new MapStore(dir)
  launch = vi.fn<(url: string) => Promise<void>>(() => Promise.resolve())
  closeApp = vi.fn<() => Promise<void>>(() => Promise.resolve())
  const url = () => `http://127.0.0.1:${settings.current().appPort.value}`
  openApp = vi.fn<() => Promise<AppServer>>(() =>
    Promise.resolve({ url: url(), shared: false, close: closeApp })
  )
  const app = createAppControl(url, openApp)
  settingsFile = path.join(`${dir}-settings`, 'settings.json')
  const settings = createSettingsControl({
    file: settingsFile,
    env: {},
    saved: { mapsFolder: dir, appPort: 1234 },
    store,
    app,
    home: dir,
  })
  const server = createMcpServer({
    store,
    version: '9.9.9',
    app,
    settings,
    launch,
    viewerTemplate: () => Promise.resolve(TEMPLATE),
  })
  const [a, b] = InMemoryTransport.createLinkedPair()
  client = new Client({ name: 'test', version: '1' })
  await Promise.all([server.connect(a), client.connect(b)])
})

afterEach(async () => {
  await client.close()
  await fs.rm(dir, { recursive: true, force: true })
  await fs.rm(`${dir}-settings`, { recursive: true, force: true })
})

/** Call a tool; returns its text and whether it reported an error. */
async function call(name: string, args: Record<string, unknown> = {}) {
  const r = await client.callTool({ name, arguments: args })
  const content = r.content as { type: string; text: string }[]
  return { text: content.map((c) => c.text).join('\n'), isError: r.isError === true }
}

async function ok(name: string, args: Record<string, unknown> = {}): Promise<string> {
  const r = await call(name, args)
  if (r.isError) throw new Error(`${name} failed: ${r.text}`)
  return r.text
}

async function seed(): Promise<MapNode> {
  const root = createNode({
    title: 'Biology',
    note: 'Root note',
    children: [
      {
        title: 'Cells',
        note: 'The unit of life',
        tags: ['core'],
        children: [{ title: 'Organelles' }],
      },
      { title: 'Genetics' },
    ],
  })
  await store.save({ file: 'Bio.json', format: 'json', root })
  return root
}

const reload = async () => (await store.load('Bio.json')).root
const child = (root: MapNode, title: string): MapNode => {
  let hit: MapNode | undefined
  const go = (n: MapNode) => {
    if (n.title === title) hit ??= n
    n.children.forEach(go)
  }
  go(root)
  if (!hit) throw new Error(`no card "${title}"`)
  return hit
}

describe('server metadata', () => {
  it('names itself and gives instructions mentioning the folder', () => {
    expect(client.getServerVersion()).toMatchObject({ name: 'mindmap', version: '9.9.9' })
    expect(client.getInstructions()).toContain(dir)
  })

  it('offers the seventeen tools with read-only hints where they apply', async () => {
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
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
      ].sort()
    )
    const readOnly = tools.filter((t) => t.annotations?.readOnlyHint).map((t) => t.name)
    expect(readOnly.sort()).toEqual(
      [
        'get_node',
        'list_due_reviews',
        'list_mindmaps',
        'mindmap_app_status',
        'open_mindmap_app',
        'read_mindmap',
        'search_mindmaps',
      ].sort()
    )
  })
})

describe('list_mindmaps', () => {
  it('says how to start when the folder is empty', async () => {
    expect(await ok('list_mindmaps')).toMatch(/^No mind maps in .+ yet\./)
  })

  it('lists files with title and card count', async () => {
    await seed()
    expect(await ok('list_mindmaps')).toMatch(
      /- Bio\.json — "Biology", 3 cards, modified \d{4}-\d\d-\d\d \d\d:\d\d/
    )
  })
})

describe('read_mindmap', () => {
  it('shows the whole map with ids', async () => {
    const root = await seed()
    const text = await ok('read_mindmap', { file: 'Bio.json' })
    expect(text.split('\n')[0]).toBe('Bio.json (3 cards)')
    expect(text).toContain(`- Biology [id: ${root.id}]`)
    expect(text).toContain('> The unit of life')
  })

  it('shows one branch, with depth and note options', async () => {
    const root = await seed()
    const cells = child(root, 'Cells')
    const text = await ok('read_mindmap', {
      file: 'Bio.json',
      node_id: cells.id,
      max_depth: 0,
      note_chars: 0,
    })
    expect(text.split('\n')[0]).toBe('Branch Biology › Cells in Bio.json')
    expect(text).toContain('… 1 child node(s) not shown')
    expect(text).not.toContain('unit of life')
  })

  it('reports missing files and unknown ids as tool errors', async () => {
    await seed()
    expect(await call('read_mindmap', { file: 'Nope.json' })).toMatchObject({ isError: true })
    const r = await call('read_mindmap', { file: 'Bio.json', node_id: 'x' })
    expect(r).toMatchObject({ isError: true })
    expect(r.text).toMatch(/No node with id "x"/)
  })
})

describe('get_node', () => {
  it('shows a card in full', async () => {
    const root = await seed()
    await store.edit('Bio.json', (m) => {
      const c = child(m.root, 'Cells')
      c.feynmanExplanation = 'Tiny rooms'
      c.attachments = [{ id: 'a', name: 'cell.png', mimeType: 'image/png', size: 12, data: null }]
      c.lastReviewed = new Date(Date.now() - 10 * DAY).toISOString()
      c.reviewCount = 2
      c.interval = 3
    })
    const text = await ok('get_node', { file: 'Bio.json', node_id: child(root, 'Cells').id })
    expect(text).toContain('# Cells')
    expect(text).toContain('path: Biology › Cells')
    expect(text).toContain('tags: #core')
    expect(text).toContain('## Feynman explanation\nTiny rooms')
    expect(text).toContain('- cell.png (image/png, 12 bytes)')
    expect(text).toMatch(/reviewed 2×, last \d{4}-\d\d-\d\d, interval 3 day\(s\), due now/)
    expect(text).toContain('## Children (1)\n- Organelles [id: ')
  })

  it('shows an empty, unscheduled card plainly', async () => {
    const root = await seed()
    const text = await ok('get_node', { file: 'Bio.json', node_id: child(root, 'Genetics').id })
    expect(text).toContain('## Note\n(empty)')
    expect(text).toContain('## Review\nnot scheduled')
    expect(text).not.toContain('tags:')
    expect(text).not.toContain('## Attachments')
  })

  it('says when a scheduled card is not due yet', async () => {
    const root = await seed()
    await store.edit('Bio.json', (m) => {
      const g = child(m.root, 'Genetics')
      g.lastReviewed = new Date().toISOString()
      g.reviewCount = 1
      g.interval = 6
    })
    const text = await ok('get_node', { file: 'Bio.json', node_id: child(root, 'Genetics').id })
    expect(text).toMatch(/interval 6 day\(s\)$/m)
  })
})

describe('search_mindmaps', () => {
  it('lists matches with their path, id and note excerpt', async () => {
    const root = await seed()
    const text = await ok('search_mindmaps', { query: 'unit' })
    expect(text).toBe(
      `1 card(s) match "unit":\n- Bio.json: Biology › Cells [id: ${child(root, 'Cells').id}] — The unit of life`
    )
  })

  it('says when nothing matches and when results were cut', async () => {
    await seed()
    expect(await ok('search_mindmaps', { query: 'zzz' })).toBe('No cards match "zzz".')
    const text = await ok('search_mindmaps', { query: 'e', file: 'Bio.json', limit: 1 })
    expect(text).toMatch(/^\d+ card\(s\) match "e":/)
    expect(text).toMatch(/\(\d+ more not shown; raise limit or narrow the query\)$/)
  })
})

describe('create_mindmap', () => {
  it('creates a zip map from cards and an outline', async () => {
    const text = await ok('create_mindmap', {
      file: 'Chem',
      title: 'Chemistry',
      note: 'All about atoms',
      nodes: [{ title: 'Atoms', children: [{ title: 'Electrons' }] }],
      outline: '- Bonds #core\n  - Ionic',
    })
    expect(text).toMatch(/^Created Chem\.mindmap\.zip with 4 cards \(root id: .+\)\.$/)
    const map = await store.load('Chem.mindmap.zip')
    expect(map.root.note).toBe('All about atoms')
    expect(map.root.children.map((c) => c.title)).toEqual(['Atoms', 'Bonds'])
    expect(child(map.root, 'Bonds').tags).toEqual(['core'])
  })

  it('keeps a .json name and refuses existing files and bad extensions', async () => {
    expect(await ok('create_mindmap', { file: 'Plain.json', title: 'P' })).toMatch(
      /^Created Plain\.json with 0 cards/
    )
    expect((await call('create_mindmap', { file: 'Plain.json', title: 'P' })).text).toMatch(
      /already exists/
    )
    expect((await call('create_mindmap', { file: '../out', title: 'P' })).isError).toBe(true)
  })

  it('validates its input', async () => {
    expect((await call('create_mindmap', { file: 'x', title: '' })).isError).toBe(true)
  })
})

describe('add_nodes', () => {
  it('adds cards under the root by default', async () => {
    await seed()
    const text = await ok('add_nodes', {
      file: 'Bio.json',
      nodes: [{ title: 'Ecology', note: 'n', tags: ['#Big'], children: [{ title: 'Biomes' }] }],
    })
    expect(text).toMatch(/^Added 2 card\(s\) under Biology:\n- Ecology \[id: .+\] \(\+1 below\)$/)
    const root = await reload()
    expect(root.children.map((c) => c.title)).toEqual(['Cells', 'Genetics', 'Ecology'])
    expect(child(root, 'Ecology').tags).toEqual(['big'])
  })

  it('inserts an outline under a parent at a position', async () => {
    const before = await seed()
    const text = await ok('add_nodes', {
      file: 'Bio.json',
      parent_id: child(before, 'Cells').id,
      outline: '- Membrane',
      index: 0,
    })
    expect(text).toMatch(/under Biology › Cells:\n- Membrane \[id: [^\]]+\]$/)
    expect(child(await reload(), 'Cells').children.map((c) => c.title)).toEqual([
      'Membrane',
      'Organelles',
    ])
  })

  it('clamps a large index to the end', async () => {
    await seed()
    await ok('add_nodes', { file: 'Bio.json', outline: '- Last', index: 99 })
    expect((await reload()).children.at(-1)?.title).toBe('Last')
  })

  it('refuses to add nothing, and leaves the file alone', async () => {
    await seed()
    const v = await store.versionOf('Bio.json')
    const r = await call('add_nodes', { file: 'Bio.json' })
    expect(r).toEqual({ isError: true, text: 'Nothing to add: give nodes or outline.' })
    expect(await store.versionOf('Bio.json')).toBe(v)
  })
})

describe('update_node', () => {
  it('changes the fields it is given', async () => {
    const root = await seed()
    const id = child(root, 'Cells').id
    const text = await ok('update_node', {
      file: 'Bio.json',
      node_id: id,
      title: 'Cell',
      note: 'New note',
      append_note: 'More',
      tags: ['A', 'b'],
      add_tags: ['c', 'a'],
      remove_tags: ['#B'],
      feynman_explanation: 'Simple',
    })
    expect(text).toBe(
      `Updated title, note, note (appended), tags, Feynman explanation of "Cell" [id: ${id}].`
    )
    const n = findNode(await reload(), id)?.node
    expect(n).toMatchObject({
      title: 'Cell',
      note: 'New note\n\nMore',
      tags: ['a', 'c'],
      feynmanExplanation: 'Simple',
    })
  })

  it('appends to an empty note without a blank line, adds tags and clears the explanation', async () => {
    const root = await seed()
    const id = child(root, 'Genetics').id
    await ok('update_node', {
      file: 'Bio.json',
      node_id: id,
      append_note: 'First',
      add_tags: ['dna'],
    })
    await ok('update_node', { file: 'Bio.json', node_id: id, feynman_explanation: 'x' })
    await ok('update_node', { file: 'Bio.json', node_id: id, feynman_explanation: '' })
    const n = findNode(await reload(), id)?.node
    expect(n).toMatchObject({ note: 'First', tags: ['dna'], feynmanExplanation: null })
  })

  it('refuses an update with no fields', async () => {
    const root = await seed()
    const r = await call('update_node', { file: 'Bio.json', node_id: root.id })
    expect(r).toEqual({ isError: true, text: 'Nothing to change: give at least one field.' })
  })
})

describe('delete_node', () => {
  it('deletes a card and its subtree', async () => {
    const root = await seed()
    expect(await ok('delete_node', { file: 'Bio.json', node_id: child(root, 'Cells').id })).toBe(
      'Deleted "Cells" and 1 card(s) below it.'
    )
    expect((await reload()).children.map((c) => c.title)).toEqual(['Genetics'])
  })

  it('refuses to delete the root', async () => {
    const root = await seed()
    expect((await call('delete_node', { file: 'Bio.json', node_id: root.id })).text).toBe(
      'The root card cannot be deleted.'
    )
  })
})

describe('move_node', () => {
  it('moves a card under another parent', async () => {
    const root = await seed()
    const text = await ok('move_node', {
      file: 'Bio.json',
      node_id: child(root, 'Organelles').id,
      new_parent_id: child(root, 'Genetics').id,
    })
    expect(text).toBe('Moved "Organelles" under "Genetics" at position 0.')
    const after = await reload()
    expect(child(after, 'Cells').children).toEqual([])
    expect(child(after, 'Genetics').children.map((c) => c.title)).toEqual(['Organelles'])
  })

  it('reorders among siblings when no parent is given', async () => {
    const root = await seed()
    expect(
      await ok('move_node', { file: 'Bio.json', node_id: child(root, 'Genetics').id, index: 0 })
    ).toBe('Moved "Genetics" under "Biology" at position 0.')
    expect((await reload()).children.map((c) => c.title)).toEqual(['Genetics', 'Cells'])
  })

  it('refuses to move the root or a card into itself', async () => {
    const root = await seed()
    expect((await call('move_node', { file: 'Bio.json', node_id: root.id })).text).toBe(
      'The root card cannot be moved.'
    )
    const cells = child(root, 'Cells')
    expect(
      (
        await call('move_node', {
          file: 'Bio.json',
          node_id: cells.id,
          new_parent_id: child(root, 'Organelles').id,
        })
      ).text
    ).toBe('A card cannot be moved inside itself.')
  })
})

describe('reviews', () => {
  it('records a review and then lists the card once it falls due', async () => {
    const root = await seed()
    const id = child(root, 'Cells').id
    expect(await ok('list_due_reviews')).toBe('No cards are due for review.')
    expect(await ok('record_review', { file: 'Bio.json', node_id: id, quality: 4 })).toBe(
      'Recorded review of "Cells" (quality 4). Next review in 1 day(s).'
    )
    // Not due yet…
    expect(await ok('list_due_reviews', { file: 'Bio.json' })).toBe('No cards are due for review.')
    // …until a day has passed.
    await store.edit('Bio.json', (m) => {
      child(m.root, 'Cells').lastReviewed = new Date(Date.now() - 2 * DAY).toISOString()
    })
    expect(await ok('list_due_reviews')).toBe(
      `1 card(s) due:\n- Bio.json: Cells [id: ${id}] (interval 1 day(s))`
    )
  })

  it('rejects out-of-range quality', async () => {
    const root = await seed()
    expect(
      (await call('record_review', { file: 'Bio.json', node_id: root.id, quality: 6 })).isError
    ).toBe(true)
  })
})

describe('open_mindmap_app', () => {
  it('opens the list of maps', async () => {
    expect(await ok('open_mindmap_app')).toBe(
      'Opened the list of maps in the MindMap app: http://127.0.0.1:1234/maps'
    )
    expect(launch).toHaveBeenCalledWith('http://127.0.0.1:1234/maps')
  })

  it('opens a map, with a card selected', async () => {
    const root = await seed()
    const cells = child(root, 'Cells').id
    await ok('open_mindmap_app', { file: 'Bio.json', node_id: cells })
    expect(launch).toHaveBeenLastCalledWith(
      `http://127.0.0.1:1234/dashboard?id=${root.id}&card=${cells}`
    )
    // Selecting the root is the same as no card.
    expect(await ok('open_mindmap_app', { file: 'Bio.json', node_id: root.id })).toBe(
      `Opened "Bio.json" in the MindMap app: http://127.0.0.1:1234/dashboard?id=${root.id}`
    )
  })

  it('checks the card before launching, and reports app and browser failures', async () => {
    await seed()
    expect((await call('open_mindmap_app', { file: 'Bio.json', node_id: 'nope' })).isError).toBe(
      true
    )
    expect(launch).not.toHaveBeenCalled()

    launch.mockRejectedValueOnce(new Error('Could not open the browser (open): ENOENT'))
    expect(await call('open_mindmap_app')).toEqual({
      isError: true,
      text: 'Could not open the browser (open): ENOENT',
    })

    await ok('stop_mindmap_app')
    openApp.mockRejectedValueOnce('port trouble')
    expect(await call('open_mindmap_app')).toEqual({ isError: true, text: 'port trouble' })
  })
})

describe('turning the app on and off', () => {
  it('starts, reports and stops the app', async () => {
    expect(await ok('mindmap_app_status')).toBe(
      'The MindMap app is off. Its address when on: http://127.0.0.1:1234.'
    )
    expect(await ok('start_mindmap_app')).toBe(
      'Turned the MindMap app on at http://127.0.0.1:1234.'
    )
    expect(await ok('start_mindmap_app')).toBe(
      'The MindMap app was already on at http://127.0.0.1:1234.'
    )
    expect(openApp).toHaveBeenCalledTimes(1)
    expect(await ok('mindmap_app_status')).toBe('The MindMap app is on at http://127.0.0.1:1234.')

    expect(await ok('stop_mindmap_app')).toBe(
      'Turned the MindMap app off (it was at http://127.0.0.1:1234).'
    )
    expect(closeApp).toHaveBeenCalledTimes(1)
    expect(await ok('stop_mindmap_app')).toBe('The MindMap app was already off.')

    // Opening the app turns it back on.
    await ok('open_mindmap_app')
    expect(openApp).toHaveBeenCalledTimes(2)
    expect(await ok('mindmap_app_status')).toBe('The MindMap app is on at http://127.0.0.1:1234.')
  })

  it('reports a failed start, and an app served by another copy', async () => {
    openApp.mockRejectedValueOnce(new Error('Port 1234 is in use by another program.'))
    expect(await call('start_mindmap_app')).toEqual({
      isError: true,
      text: 'Port 1234 is in use by another program.',
    })
    expect(await ok('mindmap_app_status')).toBe(
      'The MindMap app is off. The last start failed: Port 1234 is in use by another program. Its address when on: http://127.0.0.1:1234.'
    )

    openApp.mockResolvedValueOnce({ url: 'http://127.0.0.1:1234', shared: true, close: closeApp })
    expect(await ok('start_mindmap_app')).toBe(
      'The MindMap app is on at http://127.0.0.1:1234, served by another running copy.'
    )
    expect(await ok('mindmap_app_status')).toBe(
      'The MindMap app is on at http://127.0.0.1:1234, served by another running copy.'
    )
    expect(await ok('stop_mindmap_app')).toMatch(/another running copy of MindMap serves it/)
  })
})

describe('export_mindmap', () => {
  const page = (name: string) => fs.readFile(path.join(dir, name), 'utf8')
  const dataIn = (html: string) =>
    JSON.parse(/json">(.*)<\/script>/s.exec(html)?.[1] ?? '') as { root: MapNode }

  it('writes a page next to the map, never over an existing one unless told', async () => {
    await seed()
    const text = await ok('export_mindmap', { file: 'Bio.json' })
    expect(text).toContain('Exported "Biology" (3 cards')
    expect(text).toContain(path.join(dir, 'Bio.html'))
    expect(await page('Bio.html')).toContain('<title>Biology</title>')
    expect(dataIn(await page('Bio.html')).root.children[0]?.note).toBe('The unit of life')
    expect(launch).not.toHaveBeenCalled()

    await ok('export_mindmap', { file: 'Bio.json' })
    expect(await store.exists('Bio (2).html')).toBe(true)
    await fs.writeFile(path.join(dir, 'Bio.html'), 'old')
    await ok('export_mindmap', { file: 'Bio.json', overwrite: true })
    expect(await page('Bio.html')).toContain('Biology')
    expect(await store.exists('Bio (3).html')).toBe(false)
    expect((await store.list()).map((m) => m.file)).toEqual(['Bio.json'])
  })

  it('exports one branch, keeps to the subfolder of the map, and opens the page', async () => {
    const root = createNode({
      title: 'Deep',
      children: [{ title: 'A/B', children: [{ title: 'C' }] }],
    })
    await store.save({ file: 'sub/Deep.mindmap.zip', format: 'zip', root })
    await ok('export_mindmap', {
      file: 'sub/Deep.mindmap.zip',
      node_id: child(root, 'A/B').id,
      open: true,
    })
    const { root: exported } = dataIn(await page('sub/A B.html'))
    expect(exported.title).toBe('A/B')
    expect(exported.children.map((c) => c.title)).toEqual(['C'])
    expect(launch).toHaveBeenCalledWith(expect.stringMatching(/^file:.*\/sub\/A%20B\.html$/))
  })

  it('puts the attachments of a zip map inside the page', async () => {
    const root = createNode({ title: 'Pics' })
    root.attachments = [
      {
        id: 'a',
        name: 'a.txt',
        mimeType: 'text/plain',
        size: 2,
        data: null,
        file: 'attachments/a.txt',
      },
    ]
    const zip = new JSZip()
    zip.file('mindmap.json', JSON.stringify(root))
    zip.file('attachments/a.txt', 'hi')
    await fs.writeFile(
      path.join(dir, 'Pics.mindmap.zip'),
      await zip.generateAsync({ type: 'nodebuffer' })
    )
    await ok('export_mindmap', { file: 'Pics.mindmap.zip' })
    expect(dataIn(await page('Pics.html')).root.attachments).toEqual([
      {
        id: 'a',
        name: 'a.txt',
        mimeType: 'text/plain',
        size: 2,
        data: 'data:text/plain;base64,aGk=',
      },
    ])
  })

  it('takes a file name, refusing taken names and places outside the folder', async () => {
    await seed()
    await ok('export_mindmap', { file: 'Bio.json', output: 'shared/For Ann' })
    expect(await store.exists('shared/For Ann.html')).toBe(true)
    const taken = await call('export_mindmap', { file: 'Bio.json', output: 'shared/For Ann.html' })
    expect(taken.isError).toBe(true)
    expect(taken.text).toContain('already exists')
    await ok('export_mindmap', { file: 'Bio.json', output: 'shared/For Ann.html', overwrite: true })
    const outside = await call('export_mindmap', { file: 'Bio.json', output: '../x.html' })
    expect(outside.text).toMatch(/outside the mind maps folder/)
    const map = await call('export_mindmap', { file: 'Bio.json', node_id: 'nope' })
    expect(map.isError).toBe(true)
  })
})

describe('mindmap_settings', () => {
  const saved = async () => JSON.parse(await fs.readFile(settingsFile, 'utf8')) as unknown

  it('shows the settings and where each comes from', async () => {
    const text = await ok('mindmap_settings')
    expect(text).toContain(`MindMap settings (saved in ${settingsFile}):`)
    expect(text).toContain(`- Maps folder: ${dir} (set with mindmap_settings)`)
    expect(text).toContain('- App port: 1234 (set with mindmap_settings)')
    expect(text).toContain('- Start the app automatically: on (default)')
  })

  it('switches the maps folder at once, creating it', async () => {
    await seed()
    const other = path.join(dir, 'nested', 'Other Maps')
    const text = await ok('mindmap_settings', { maps_folder: other })
    expect(text).toContain(`Maps folder: ${other}. The app and the tools use it now.`)
    expect(store.dir).toBe(other)
    expect((await fs.stat(other)).isDirectory()).toBe(true)
    expect(await ok('list_mindmaps')).not.toContain('Bio.json')
    expect(await saved()).toEqual({ mapsFolder: other, appPort: 1234 })

    // "" goes back to the default, under the home folder.
    await ok('mindmap_settings', { maps_folder: '' })
    expect(store.dir).toBe(path.join(dir, 'Documents', 'MindMaps'))
    expect(await saved()).toEqual({ appPort: 1234 })
  })

  it('refuses a relative folder and keeps the old one', async () => {
    const r = await call('mindmap_settings', { maps_folder: 'maps' })
    expect(r.isError).toBe(true)
    expect(r.text).toMatch(/full path/)
    expect(store.dir).toBe(dir)
  })

  it('moves a running app to a new port, and saves auto-start', async () => {
    await ok('start_mindmap_app')
    const text = await ok('mindmap_settings', { app_port: 2345, app_autostart: false })
    expect(text).toContain(
      'App port: 2345. The app moved to http://127.0.0.1:2345; reopen it there.'
    )
    expect(text).toContain('Start the app automatically: off.')
    expect(closeApp).toHaveBeenCalledTimes(1)
    expect(await ok('mindmap_app_status')).toBe('The MindMap app is on at http://127.0.0.1:2345.')
    expect(await saved()).toEqual({ mapsFolder: dir, appPort: 2345, appAutostart: false })
  })

  it('only saves a port while the app is off', async () => {
    const text = await ok('mindmap_settings', { app_port: 2345 })
    expect(text).toContain('App port: 2345. The app uses it the next time it is turned on.')
    expect(openApp).not.toHaveBeenCalled()
  })

  it('rejects ports outside 1024-65535', async () => {
    expect((await call('mindmap_settings', { app_port: 80 })).isError).toBe(true)
  })
})

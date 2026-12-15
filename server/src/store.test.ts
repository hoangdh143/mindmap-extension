import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import JSZip from 'jszip'
import { MapStore } from './store.js'
import { createNode, type MapNode } from './tree.js'

const DAY = 86_400_000
let dir: string

/** The nth child, failing the test if it is missing. */
function nth(n: MapNode, i: number): MapNode {
  const c = n.children[i]
  if (!c) throw new Error(`no child ${i}`)
  return c
}
let store: MapStore

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mindmap-store-'))
  store = new MapStore(dir)
})

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

function tree(title = 'Biology'): MapNode {
  return createNode({
    title,
    children: [
      { title: 'Cells', note: 'The unit of life', children: [{ title: 'Organelles' }] },
      { title: 'Genetics' },
    ],
  })
}

async function zipOf(root: unknown, extra: Record<string, string> = {}): Promise<Buffer> {
  const zip = new JSZip()
  zip.file('mindmap.json', JSON.stringify(root))
  for (const [name, content] of Object.entries(extra)) zip.file(name, content)
  return zip.generateAsync({ type: 'nodebuffer' })
}

/** Give a file an mtime that differs from any earlier write. */
async function bumpMtime(file: string, offsetMs: number) {
  const t = new Date(Date.now() + offsetMs)
  await fs.utimes(path.join(dir, file), t, t)
}

describe('resolve and formatOf', () => {
  it('keeps every path inside the maps folder', () => {
    expect(store.resolve('a/b.json')).toBe(path.join(dir, 'a', 'b.json'))
    expect(() => store.resolve('../escape.json')).toThrow(/outside the mind maps folder/)
    expect(() => store.resolve('/etc/passwd')).toThrow(/outside/)
    expect(() => store.resolve('.')).toThrow(/outside/)
    expect(() => store.resolve('')).toThrow(/file name is required/)
  })

  it('knows the two formats by extension', () => {
    expect(MapStore.formatOf('A.MINDMAP.ZIP')).toBe('zip')
    expect(MapStore.formatOf('a.json')).toBe('json')
    expect(() => MapStore.formatOf('a.txt')).toThrow(/not a mind map file/)
  })
})

describe('save and load', () => {
  it('round-trips a JSON map', async () => {
    const root = tree()
    await store.save({ file: 'Bio.json', format: 'json', root })
    const loaded = await store.load('Bio.json')
    expect(loaded.root).toEqual(root)
    expect(loaded.format).toBe('json')
  })

  it('round-trips a zip map and keeps attachments that are still used', async () => {
    const root = tree()
    root.attachments = [
      {
        id: 'a1',
        name: 'pic.png',
        mimeType: 'image/png',
        size: 3,
        data: null,
        file: 'attachments/a1.png',
      },
    ]
    await fs.writeFile(
      path.join(dir, 'Bio.mindmap.zip'),
      await zipOf(root, { 'attachments/a1.png': 'png', 'attachments/old.png': 'stale' })
    )
    const loaded = await store.load('Bio.mindmap.zip')
    expect(loaded.root.id).toBe(root.id)
    await store.save(loaded)
    const zip = await JSZip.loadAsync(await fs.readFile(path.join(dir, 'Bio.mindmap.zip')))
    expect(zip.file('attachments/a1.png')).not.toBeNull()
    // Attachments no card refers to any more are dropped.
    expect(zip.file('attachments/old.png')).toBeNull()
  })

  it('creates zip maps from scratch and makes folders as needed', async () => {
    await store.save({ file: 'sub/New.mindmap.zip', format: 'zip', root: tree('New') })
    expect((await store.load('sub/New.mindmap.zip')).root.title).toBe('New')
  })

  it('accepts a full MindMap wrapper as well as a bare root', async () => {
    const root = tree()
    await fs.writeFile(path.join(dir, 'w.json'), JSON.stringify({ root, stack: [] }))
    expect((await store.load('w.json')).root.id).toBe(root.id)
  })

  it('writes ids into maps that lack them, so they stay stable', async () => {
    await fs.writeFile(
      path.join(dir, 'old.json'),
      JSON.stringify({ title: 'Old', children: [{ title: 'child' }] })
    )
    const first = await store.load('old.json')
    const second = await store.load('old.json')
    expect(second.root.id).toBe(first.root.id)
    expect(second.root.children[0]?.id).toBe(first.root.children[0]?.id)
  })

  it('explains what is wrong with bad files', async () => {
    await expect(store.load('missing.json')).rejects.toThrow(/No mind map named "missing.json"/)
    await fs.writeFile(path.join(dir, 'notmap.json'), JSON.stringify({ hello: 1 }))
    await expect(store.load('notmap.json')).rejects.toThrow(/not a mind map \(no root title\)/)
    await fs.writeFile(
      path.join(dir, 'empty.zip'),
      await new JSZip().generateAsync({ type: 'nodebuffer' })
    )
    await expect(store.load('empty.zip')).rejects.toThrow(/has no mindmap.json inside/)
  })
})

describe('list', () => {
  it('summarizes every map, newest first, skipping hidden and non-map files', async () => {
    const bio = tree()
    nth(bio, 0).lastReviewed = new Date(Date.now() - 3 * DAY).toISOString()
    nth(bio, 0).interval = 1 // due
    nth(bio, 1).lastReviewed = new Date().toISOString()
    nth(bio, 1).interval = 10 // not yet
    await store.save({ file: 'Bio.json', format: 'json', root: bio })
    await store.save({ file: 'nested/Chem.mindmap.zip', format: 'zip', root: tree('Chem') })
    await bumpMtime('Bio.json', -60_000)
    await fs.writeFile(path.join(dir, 'package.json'), '{"name":"x"}')
    await fs.writeFile(path.join(dir, 'notes.txt'), 'hi')
    await fs.mkdir(path.join(dir, '.hidden'))
    await fs.writeFile(path.join(dir, '.hidden', 'secret.json'), JSON.stringify(tree('Secret')))

    const maps = await store.list()
    expect(maps.map((m) => m.file)).toEqual(['nested/Chem.mindmap.zip', 'Bio.json'])
    const b = maps[1]
    expect(b).toMatchObject({
      id: bio.id,
      title: 'Biology',
      nodeCount: 3,
      topics: ['Cells', 'Genetics'],
      dueCount: 1,
    })
    expect(Number(b?.version)).toBeGreaterThan(0)
    expect(b?.sizeBytes).toBeGreaterThan(0)
  })

  it('reuses cached summaries but recounts due cards as time passes', async () => {
    const root = tree()
    nth(root, 0).lastReviewed = new Date(Date.now() - DAY + 50).toISOString()
    nth(root, 0).interval = 1
    await store.save({ file: 'Bio.json', format: 'json', root })
    const first = await store.list()
    expect(first[0]?.dueCount).toBe(0)
    await new Promise((r) => setTimeout(r, 80))
    const second = await store.list()
    expect(second[0]).toBe(first[0]) // the cached summary object
    expect(second[0]?.dueCount).toBe(1)
  })

  it('notices changed and deleted files', async () => {
    await store.save({ file: 'Bio.json', format: 'json', root: tree() })
    await store.list()
    const root = (await store.load('Bio.json')).root
    root.title = 'Renamed'
    await store.save({ file: 'Bio.json', format: 'json', root })
    await bumpMtime('Bio.json', 5_000)
    expect((await store.list())[0]?.title).toBe('Renamed')
    await fs.rm(path.join(dir, 'Bio.json'))
    expect(await store.list()).toEqual([])
  })
})

describe('findById, versionOf, exists', () => {
  it('finds a map by its root id, from the cache or by rescanning', async () => {
    const root = tree()
    await store.save({ file: 'Bio.json', format: 'json', root })
    expect((await store.findById(root.id))?.file).toBe('Bio.json')
    // Cached hit.
    expect((await store.findById(root.id))?.file).toBe('Bio.json')
    // The file changed: the cache is stale and the map is found again by scanning.
    await bumpMtime('Bio.json', 10_000)
    expect((await store.findById(root.id))?.version).toBe(await store.versionOf('Bio.json'))
    // The file was moved: found under its new name.
    await fs.rename(path.join(dir, 'Bio.json'), path.join(dir, 'Moved.json'))
    expect((await store.findById(root.id))?.file).toBe('Moved.json')
    expect(await store.findById('nope')).toBeNull()
  })

  it('reports whether a file exists', async () => {
    expect(await store.exists('a.json')).toBe(false)
    await store.save({ file: 'a.json', format: 'json', root: tree() })
    expect(await store.exists('a.json')).toBe(true)
  })
})

describe('edit and withLock', () => {
  it('applies concurrent edits one after another, losing none', async () => {
    await store.save({ file: 'Bio.json', format: 'json', root: tree() })
    await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        store.edit('Bio.json', (map) => {
          map.root.children.push(createNode({ title: `c${i}` }))
        })
      )
    )
    expect((await store.load('Bio.json')).root.children).toHaveLength(10)
  })

  it('keeps going after an edit fails, and does not save the failed one', async () => {
    await store.save({ file: 'Bio.json', format: 'json', root: tree() })
    const failing = store.edit('Bio.json', (map) => {
      map.root.title = 'changed'
      throw new Error('boom')
    })
    const next = store.edit('Bio.json', (map) => map.root.title)
    await expect(failing).rejects.toThrow('boom')
    expect(await next).toBe('Biology')
  })
})

describe('readAsZip and writeFromZip', () => {
  it('serves JSON maps as zip bytes', async () => {
    const root = tree()
    await store.save({ file: 'Bio.json', format: 'json', root })
    const zip = await JSZip.loadAsync(await store.readAsZip('Bio.json'))
    const inside = JSON.parse((await zip.file('mindmap.json')?.async('string')) ?? '') as MapNode
    expect(inside.id).toBe(root.id)
  })

  it('serves zip maps byte for byte', async () => {
    await store.save({ file: 'Bio.mindmap.zip', format: 'zip', root: tree() })
    const onDisk = await fs.readFile(path.join(dir, 'Bio.mindmap.zip'))
    expect((await store.readAsZip('Bio.mindmap.zip')).equals(onDisk)).toBe(true)
  })

  it('stores an uploaded zip as is, or inlines its attachments into a JSON map', async () => {
    const root = tree()
    root.attachments = [
      {
        id: 'a',
        name: 'a.txt',
        mimeType: 'text/plain',
        size: 2,
        data: null,
        file: 'attachments/a.txt',
      },
      {
        id: 'b',
        name: 'b.txt',
        mimeType: 'text/plain',
        size: 2,
        data: null,
        file: 'attachments/missing.txt',
      },
      {
        id: 'c',
        name: 'c.txt',
        mimeType: 'text/plain',
        size: 2,
        data: 'data:text/plain;base64,aGk=',
      },
    ]
    const upload = await zipOf(root, { 'attachments/a.txt': 'hi' })

    await store.writeFromZip('Up.mindmap.zip', upload, root.id)
    expect((await fs.readFile(path.join(dir, 'Up.mindmap.zip'))).equals(upload)).toBe(true)

    await store.writeFromZip('Up.json', upload, root.id)
    const saved = (await store.load('Up.json')).root
    expect(saved.attachments[0]).toMatchObject({ data: 'data:text/plain;base64,aGk=' })
    expect(saved.attachments[0]).not.toHaveProperty('file')
    expect(saved.attachments[1]).toMatchObject({ data: null, file: 'attachments/missing.txt' })
    expect(saved.attachments[2]?.data).toBe('data:text/plain;base64,aGk=')
  })

  it('refuses uploads without a map or with another map id', async () => {
    const root = tree()
    await expect(
      store.writeFromZip('x.json', await new JSZip().generateAsync({ type: 'nodebuffer' }), root.id)
    ).rejects.toThrow(/no mindmap.json/)
    await expect(store.writeFromZip('x.json', await zipOf(root), 'other')).rejects.toThrow(
      /different id/
    )
  })
})

describe('freeName and trash', () => {
  it('turns a title into a free, safe file name', async () => {
    expect(await store.freeName('Bio: cells/1?')).toBe('Bio cells 1.mindmap.zip')
    expect(await store.freeName('...hidden')).toBe('hidden.mindmap.zip')
    expect(await store.freeName('   ')).toBe('Untitled.mindmap.zip')
    expect(await store.freeName('x'.repeat(200))).toBe(`${'x'.repeat(80)}.mindmap.zip`)
    await store.save({ file: 'Bio.mindmap.zip', format: 'zip', root: tree() })
    await store.save({ file: 'Bio (2).mindmap.zip', format: 'zip', root: tree() })
    expect(await store.freeName('Bio')).toBe('Bio (3).mindmap.zip')
  })

  it('writes web pages only under .html names', async () => {
    await store.save({ file: 'Bio.json', format: 'json', root: tree() })
    expect(await store.writeHtml('Bio.html', '<p>')).toBe(path.join(dir, 'Bio.html'))
    await expect(store.writeHtml('Bio.json', '<p>')).rejects.toThrow(/not an .html file name/)
    expect((await store.load('Bio.json')).root.title).toBe('Biology')
  })

  it('moves deleted maps into .trash, out of the list', async () => {
    await store.save({ file: 'Bio.json', format: 'json', root: tree() })
    await store.list()
    const moved = await store.trash('Bio.json')
    expect(moved).toMatch(/^\.trash\/.+ Bio\.json$/)
    expect(await store.exists(moved)).toBe(true)
    expect(await store.list()).toEqual([])
  })
})

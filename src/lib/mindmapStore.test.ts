import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as MindmapStore from './mindmapStore'
import { createFakeIndexedDB, type FakeIndexedDB } from '@/test/fakeIndexedDB'
import { mapOf, node } from '@/test/tree'

const ID = '0e4f8f3c-1a2b-4c3d-8e9f-0a1b2c3d4e5f'
const OTHER = '11111111-2222-4333-8444-555555555555'

let idb: FakeIndexedDB
let store: typeof MindmapStore

beforeEach(async () => {
  // A fresh module (and so a fresh cached DB connection) for each test.
  vi.resetModules()
  idb = createFakeIndexedDB()
  vi.stubGlobal('indexedDB', idb.factory)
  store = await import('./mindmapStore')
  return () => {
    vi.unstubAllGlobals()
  }
})

describe('persistMindMap', () => {
  it('saves to IndexedDB and caches small maps in localStorage, stamped', async () => {
    await store.persistMindMap(ID, mapOf(node('Small')))
    const cached = store.preloadMindMapSync(ID)
    expect(cached?.root.title).toBe('Small')
    expect(cached?.updatedAt).toEqual(expect.any(String))
    const saved = await store.idbGetMindMap(ID)
    expect(saved?.root.title).toBe('Small')
  })

  it('keeps big maps out of localStorage and drops a stale copy', async () => {
    await store.persistMindMap(ID, mapOf(node('Small')))
    const huge = 'data:image/png;base64,' + 'A'.repeat(2_100_000)
    const big = node('Big', [], {
      attachments: [{ id: 'a', name: 'a.png', mimeType: 'image/png', data: huge, size: 1 }],
    })
    await store.persistMindMap(ID, mapOf(big))
    expect(store.preloadMindMapSync(ID)).toBeNull()
    expect((await store.idbGetMindMap(ID))?.root.title).toBe('Big')
  })

  it('drops the cache when the estimate fits but the JSON does not', async () => {
    // Quotes double in size when escaped as JSON, which the estimate ignores.
    await store.persistMindMap(ID, mapOf(node('Quotes', [], { note: '"'.repeat(1_200_000) })))
    expect(localStorage.getItem(`mindmap_${ID}`)).toBeNull()
  })

  it("evicts other maps' caches but keeps unrelated keys", async () => {
    localStorage.setItem(`mindmap_${OTHER}`, '{}')
    localStorage.setItem('mindmap_settings', '{}')
    await store.persistMindMap(ID, mapOf(node('Mine')))
    expect(localStorage.getItem(`mindmap_${OTHER}`)).toBeNull()
    expect(localStorage.getItem('mindmap_settings')).toBe('{}')
  })

  it('still saves to IndexedDB when localStorage is full', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    await store.persistMindMap(ID, mapOf(node('Saved anyway')))
    setItem.mockRestore()
    expect((await store.idbGetMindMap(ID))?.root.title).toBe('Saved anyway')
  })

  it('rejects when the IndexedDB write fails', async () => {
    await store.idbGetMindMap(ID) // open the database first
    idb.failNext = 'transaction'
    await expect(store.persistMindMap(ID, mapOf(node('x')))).rejects.toThrow('fake failure')
  })
})

describe('reading', () => {
  it('returns null on a miss, a broken cache, or a failed database', async () => {
    expect(await store.idbGetMindMap('missing')).toBeNull()
    expect(store.preloadMindMapSync('missing')).toBeNull()
    localStorage.setItem(`mindmap_${ID}`, '{broken')
    expect(store.preloadMindMapSync(ID)).toBeNull()
    idb.failNext = 'request'
    expect(await store.idbGetMindMap(ID)).toBeNull()
  })
  it('returns null when the database cannot be opened', async () => {
    idb.failNext = 'open'
    expect(await store.idbGetMindMap(ID)).toBeNull()
  })
})

describe('rename and delete', () => {
  it('renames the root of a stored map, and ignores unknown ids', async () => {
    await store.persistMindMap(ID, mapOf(node('Old')))
    await store.idbRenameMindMap(ID, 'New')
    expect((await store.idbGetMindMap(ID))?.root.title).toBe('New')
    await store.idbRenameMindMap('missing', 'Nope')
    expect(await store.idbGetMindMap('missing')).toBeNull()
  })
  it('deletes from both stores, and never throws', async () => {
    await store.persistMindMap(ID, mapOf(node('Gone')))
    await store.deleteMindMap(ID)
    expect(store.preloadMindMapSync(ID)).toBeNull()
    expect(await store.idbGetMindMap(ID)).toBeNull()
    idb.failNext = 'transaction'
    await expect(store.deleteMindMap(ID)).resolves.toBeUndefined()
  })
})

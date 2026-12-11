import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { MapStore } from './store.js'
import { searchMaps } from './search.js'
import { createNode } from './tree.js'

let dir: string
let store: MapStore

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mindmap-search-'))
  store = new MapStore(dir)
  await store.save({
    file: 'Bio.json',
    format: 'json',
    root: createNode({
      title: 'Biology',
      children: [
        {
          title: 'Cells',
          tags: ['core'],
          children: [
            {
              title: 'Mitochondria',
              note: `${'x'.repeat(60)} the powerhouse of the cell ${'y'.repeat(100)}`,
              tags: ['exam'],
            },
          ],
        },
        { title: 'Plants', note: 'Use light energy' },
      ],
    }),
  })
  await store.save({
    file: 'Chem.json',
    format: 'json',
    root: createNode({
      title: 'Chemistry',
      children: [{ title: 'Energy levels', tags: ['exam'] }],
    }),
  })
})

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

describe('searchMaps', () => {
  it('matches titles, notes and tags case-insensitively across every map', async () => {
    const { hits, total } = await searchMaps(store, ' ENERGY ', { limit: 10 })
    expect(total).toBe(2)
    expect(hits.map((h) => h.title).sort()).toEqual(['Energy levels', 'Plants'])
    const plants = hits.find((h) => h.title === 'Plants')
    expect(plants).toMatchObject({
      file: 'Bio.json',
      mapTitle: 'Biology',
      path: ['Biology'],
      snippet: 'Use light energy',
    })
  })

  it('cuts long notes around the match with ellipses on both sides', async () => {
    const { hits } = await searchMaps(store, 'powerhouse', { limit: 10 })
    expect(hits).toHaveLength(1)
    expect(hits[0]?.path).toEqual(['Biology', 'Cells'])
    expect(hits[0]?.snippet).toMatch(/^….*powerhouse of the cell.*…$/)
  })

  it('matches only tags when the query starts with #, with no snippet', async () => {
    const { hits, total } = await searchMaps(store, '#exam', { limit: 10 })
    expect(total).toBe(2)
    expect(hits.every((h) => h.snippet === '')).toBe(true)
    // "cells" is in a title but not a tag.
    expect((await searchMaps(store, '#cells', { limit: 10 })).total).toBe(0)
    // A tag match without #, from the title-or-note-or-tag search.
    expect((await searchMaps(store, 'core', { limit: 10 })).hits[0]?.title).toBe('Cells')
  })

  it('searches only one file when asked, and counts hits past the limit', async () => {
    const one = await searchMaps(store, 'e', { file: 'Chem.json', limit: 1 })
    expect(one.hits.every((h) => h.file === 'Chem.json')).toBe(true)
    expect(one.hits).toHaveLength(1)
    expect(one.total).toBe(2)
  })

  it('returns nothing for a blank query', async () => {
    expect(await searchMaps(store, '   ', { limit: 10 })).toEqual({ hits: [], total: 0 })
  })
})

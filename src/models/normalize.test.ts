import { describe, expect, it } from 'vitest'
import { isObject, list, normalizeMindMap, normalizeNode, num, str } from './normalize'

describe('primitive readers', () => {
  it('accept only the right type, else the fallback', () => {
    expect(isObject({})).toBe(true)
    expect(isObject([])).toBe(false)
    expect(isObject(null)).toBe(false)
    expect(str('a')).toBe('a')
    expect(str(1, 'x')).toBe('x')
    expect(num(3, 0)).toBe(3)
    expect(num(Number.NaN, 7)).toBe(7)
    expect(num('3', 7)).toBe(7)
    expect(list([1])).toEqual([1])
    expect(list('nope')).toEqual([])
  })
})

describe('normalizeNode', () => {
  it('fills every missing field with a default', () => {
    const n = normalizeNode({ title: 'T' })
    expect(n).toMatchObject({
      title: 'T',
      note: '',
      children: [],
      tags: [],
      attachments: [],
      lastReviewed: null,
      reviewCount: 0,
      easinessFactor: 2.5,
      interval: 0,
      feynmanExplanation: null,
    })
    expect(n.id).toMatch(/^[0-9a-f-]{36}$/)
  })
  it('turns garbage into an empty node', () => {
    expect(normalizeNode('junk')).toMatchObject({ title: '', children: [] })
  })
  it('keeps valid fields, drops invalid ones, and recurses into children', () => {
    const n = normalizeNode({
      id: 'root',
      title: 'R',
      lastReviewed: '2026-01-01T00:00:00.000Z',
      interval: 4,
      feynmanExplanation: 'because',
      tags: ['ok', 3, null],
      attachments: [
        {
          id: 'a1',
          name: 'pic.png',
          mimeType: 'image/png',
          data: 'data:image/png;base64,AA',
          size: 2,
        },
        { name: 'no data' },
        'junk',
        { data: 'data:,x' },
      ],
      children: [{ title: 'child', interval: 'soon' }],
      futureField: { kept: true },
    })
    expect(n.id).toBe('root')
    expect(n.tags).toEqual(['ok'])
    expect(n.lastReviewed).toBe('2026-01-01T00:00:00.000Z')
    expect(n.feynmanExplanation).toBe('because')
    expect(n.attachments).toHaveLength(2)
    expect(n.attachments[1]).toMatchObject({
      name: 'file',
      mimeType: 'application/octet-stream',
      size: 0,
    })
    expect(n.children[0]).toMatchObject({ title: 'child', interval: 0 })
    expect((n as unknown as Record<string, unknown>)['futureField']).toEqual({ kept: true })
  })
})

describe('normalizeMindMap', () => {
  it('rejects data without a root node', () => {
    expect(normalizeMindMap(null)).toBeNull()
    expect(normalizeMindMap({ root: 'x' })).toBeNull()
  })
  it('validates the cursor, history and bookmarks', () => {
    const mm = normalizeMindMap({
      root: { title: 'R' },
      stack: [0, -1, 1.5, 'x', 2],
      selectedChild: -4,
      cursorHistory: { '': 2, '0': 'bad', '1': 1.2 },
      bookmarks: [{ nodeId: 'n', title: 'N', createdAt: 'then' }, { title: 'no id' }],
      updatedAt: '2026-02-02',
    })
    expect(mm).toMatchObject({
      stack: [0, 2],
      selectedChild: 0,
      cursorHistory: { '': 2 },
      bookmarks: [{ nodeId: 'n', title: 'N', createdAt: 'then' }],
      updatedAt: '2026-02-02',
    })
  })
  it('defaults the optional parts', () => {
    const mm = normalizeMindMap({ root: {}, selectedChild: 3, cursorHistory: [] })
    expect(mm).toMatchObject({ stack: [], selectedChild: 3, cursorHistory: {}, bookmarks: [] })
    expect(mm?.updatedAt).toBeUndefined()
  })
})

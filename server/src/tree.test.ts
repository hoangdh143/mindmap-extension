import { describe, expect, it, vi, afterEach } from 'vitest'
import {
  type MapNode,
  applyReview,
  createNode,
  findNode,
  isDescendant,
  isDueForReview,
  normalizeNode,
  normalizeTags,
  parseOutline,
  renderOutline,
  requireNode,
  reviewTime,
  walk,
} from './tree.js'

const DAY = 86_400_000

/** The nth child, failing the test if it is missing. */
function nth(n: MapNode, i: number): MapNode {
  const c = n.children[i]
  if (!c) throw new Error(`no child ${i}`)
  return c
}

function sample(): MapNode {
  return createNode({
    title: 'Root',
    children: [
      { title: 'A', note: 'alpha note', tags: ['x'], children: [{ title: 'A1' }] },
      { title: 'B' },
    ],
  })
}

afterEach(() => {
  vi.useRealTimers()
})

describe('normalizeTags', () => {
  it('strips #, trims, lowercases and removes duplicates and blanks', () => {
    expect(normalizeTags(['#Exam', ' exam ', 'Bio', '', '#'])).toEqual(['exam', 'bio'])
  })
  it('accepts undefined', () => {
    expect(normalizeTags(undefined)).toEqual([])
  })
})

describe('createNode', () => {
  it('builds a fresh card tree with defaults and unique ids', () => {
    const root = sample()
    expect(root.note).toBe('')
    expect(root.reviewCount).toBe(0)
    expect(root.easinessFactor).toBe(2.5)
    expect(root.lastReviewed).toBeNull()
    expect(root.children[0]?.tags).toEqual(['x'])
    const ids = new Set<string>()
    walk(root, (n) => ids.add(n.id))
    expect(ids.size).toBe(4)
  })
})

describe('normalizeNode', () => {
  it('fills defaults, keeps unknown fields and reports new ids', () => {
    const onNewId = vi.fn()
    const n = normalizeNode(
      { title: 'T', extra: 42, children: [{ id: 'kept', title: 'C' }, { title: 'D' }] },
      onNewId
    )
    expect(n.id).toMatch(/[0-9a-f-]{36}/)
    expect(n['extra' as keyof MapNode]).toBe(42)
    expect(n.children[0]?.id).toBe('kept')
    expect(onNewId).toHaveBeenCalledTimes(2)
    expect(n.tags).toEqual([])
    expect(n.attachments).toEqual([])
    expect(n.feynmanExplanation).toBeNull()
  })

  it('replaces fields of the wrong type', () => {
    const n = normalizeNode({
      id: 'r',
      title: 5,
      note: null,
      children: 'nope',
      lastReviewed: 1,
      reviewCount: '2',
      easinessFactor: 'x',
      interval: null,
      feynmanExplanation: 3,
      attachments: {},
      tags: 'a',
    })
    expect(n).toMatchObject({
      id: 'r',
      title: '',
      note: '',
      children: [],
      lastReviewed: null,
      reviewCount: 0,
      easinessFactor: 2.5,
      interval: 0,
      feynmanExplanation: null,
      attachments: [],
      tags: [],
    })
  })

  it('keeps valid values', () => {
    const n = normalizeNode({
      id: 'r',
      title: 'T',
      note: 'n',
      lastReviewed: '2024-01-01T00:00:00.000Z',
      reviewCount: 2,
      easinessFactor: 2.1,
      interval: 6,
      feynmanExplanation: 'f',
      tags: ['t'],
    })
    expect(n).toMatchObject({ reviewCount: 2, easinessFactor: 2.1, interval: 6, tags: ['t'] })
  })
})

describe('walk / findNode / requireNode / isDescendant', () => {
  it('visits every card with its parent and depth', () => {
    const root = sample()
    const seen: [string, string | null, number][] = []
    walk(root, (n, p, d) => seen.push([n.title, p?.title ?? null, d]))
    expect(seen).toEqual([
      ['Root', null, 0],
      ['A', 'Root', 1],
      ['A1', 'A', 2],
      ['B', 'Root', 1],
    ])
  })

  it('finds a card with its parent and trail', () => {
    const root = sample()
    const a1 = root.children[0]?.children[0]
    const hit = findNode(root, a1?.id ?? '')
    expect(hit?.trail).toEqual(['Root', 'A', 'A1'])
    expect(hit?.parent?.title).toBe('A')
    expect(findNode(root, 'missing')).toBeNull()
  })

  it('requireNode returns the root without an id and throws for unknown ids', () => {
    const root = sample()
    expect(requireNode(root, undefined)).toEqual({ node: root, parent: null, trail: ['Root'] })
    expect(() => requireNode(root, 'nope')).toThrow(/No node with id "nope"/)
  })

  it('isDescendant includes the card itself', () => {
    const root = sample()
    const a = root.children[0]
    if (!a) throw new Error('fixture')
    expect(isDescendant(a, a.id)).toBe(true)
    expect(isDescendant(a, a.children[0]?.id ?? '')).toBe(true)
    expect(isDescendant(a, root.children[1]?.id ?? '')).toBe(false)
  })
})

describe('review schedule', () => {
  it('has no review time until reviewed', () => {
    const n = createNode({ title: 'x' })
    expect(reviewTime(n)).toBeNull()
    expect(isDueForReview(n)).toBe(false)
  })

  it('is due once the interval has passed', () => {
    const n = createNode({ title: 'x' })
    n.lastReviewed = '2024-01-01T00:00:00.000Z'
    n.interval = 2
    const at = Date.parse(n.lastReviewed) + 2 * DAY
    expect(reviewTime(n)).toBe(at)
    expect(isDueForReview(n, at - 1)).toBe(false)
    expect(isDueForReview(n, at)).toBe(true)
  })

  it('follows SM-2: 1 day, 6 days, then interval × easiness', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2024-05-01T10:00:00Z'))
    const n = createNode({ title: 'x' })
    applyReview(n, 4)
    expect(n).toMatchObject({
      interval: 1,
      reviewCount: 1,
      lastReviewed: '2024-05-01T10:00:00.000Z',
    })
    applyReview(n, 5)
    expect(n.interval).toBe(6)
    const ef = n.easinessFactor
    applyReview(n, 4)
    expect(n.interval).toBe(Math.round(6 * n.easinessFactor))
    expect(n.easinessFactor).toBeCloseTo(ef, 5)
  })

  it('resets to one day on a failed recall and never lets easiness drop below 1.3', () => {
    const n = createNode({ title: 'x' })
    n.reviewCount = 5
    n.interval = 30
    for (let i = 0; i < 10; i++) applyReview(n, 0)
    expect(n.interval).toBe(1)
    expect(n.easinessFactor).toBe(1.3)
  })

  it('clamps the quality to 0–5', () => {
    const a = createNode({ title: 'a' })
    const b = createNode({ title: 'b' })
    applyReview(a, 9)
    applyReview(b, 5)
    expect(a.easinessFactor).toBe(b.easinessFactor)
  })
})

describe('renderOutline', () => {
  it('prints ids, tags, notes and review/attachment markers', () => {
    const root = sample()
    nth(root, 1).attachments = [
      { id: 'f', name: 'f.png', mimeType: 'image/png', size: 1, data: null },
    ]
    nth(root, 1).lastReviewed = new Date(Date.now() - 10 * DAY).toISOString()
    nth(root, 1).interval = 1
    nth(root, 0).lastReviewed = new Date().toISOString()
    nth(root, 0).interval = 5
    const text = renderOutline(root, { maxDepth: 20, noteChars: 160 })
    const lines = text.split('\n')
    expect(lines[0]).toBe(`- Root [id: ${root.id}]`)
    expect(text).toContain(`  - A #x [id: ${nth(root, 0).id}] (in review)`)
    expect(text).toContain('    > alpha note')
    expect(text).toContain('    - A1 [id: ')
    expect(text).toContain('(1 attachment(s), review due)')
  })

  it('shortens notes, hides them with noteChars 0, and stops at maxDepth', () => {
    const root = createNode({
      title: '',
      note: 'word '.repeat(50),
      children: [{ title: 'C', children: [{ title: 'D' }] }],
    })
    const short = renderOutline(root, { maxDepth: 0, noteChars: 10 })
    expect(short).toContain('- (untitled)')
    expect(short).toContain('> word word…')
    expect(short).toContain('… 1 child node(s) not shown')
    expect(renderOutline(root, { maxDepth: 5, noteChars: 0 })).not.toContain('>')
  })
})

describe('parseOutline', () => {
  it('nests by indentation and reads bullets, numbers, tabs and #tags', () => {
    const nodes = parseOutline(
      [
        '- Cells #bio',
        '  - Organelles',
        '\t* Mitochondria #exam #Bio',
        '1. Genetics',
        '',
        '   2) DNA',
        '- #onlytag',
        'Plain line',
      ].join('\n')
    )
    expect(nodes.map((n) => n.title)).toEqual(['Cells', 'Genetics', 'Plain line'])
    expect(nodes[0]?.tags).toEqual(['bio'])
    const organelles = nodes[0]?.children?.[0]
    expect(organelles?.title).toBe('Organelles')
    // A tab counts as four spaces, so Mitochondria sits under Organelles.
    expect(organelles?.children?.[0]).toMatchObject({
      title: 'Mitochondria',
      tags: ['exam', 'Bio'],
    })
    expect(nodes[1]?.children?.[0]?.title).toBe('DNA')
  })

  it('handles Windows line endings and an empty outline', () => {
    expect(parseOutline('- a\r\n  - b').map((n) => n.children?.[0]?.title)).toEqual(['b'])
    expect(parseOutline('')).toEqual([])
  })
})

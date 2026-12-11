import { describe, expect, it } from 'vitest'
import { diffTrees } from './treeDiff'
import { node } from '@/test/tree'

describe('diffTrees', () => {
  const a = node('A', [], { id: 'a', tags: ['x'] })
  const b = node('B', [], { id: 'b' })
  const c = node('C', [], { id: 'c' })
  const before = node('Root', [a, b, c], { id: 'r' })

  it('reports nothing for an identical tree', () => {
    expect(diffTrees(before, before)).toEqual({ changes: new Map(), removed: 0 })
  })
  it('finds added, changed and removed cards', () => {
    const after = node(
      'Root',
      [
        { ...a, tags: ['y'] },
        { ...b, note: 'new note' },
        node('D', [node('E', [], { id: 'e' })], { id: 'd' }),
      ],
      { id: 'r' }
    )
    const { changes, removed } = diffTrees(before, after)
    expect(Object.fromEntries(changes)).toEqual({
      a: 'changed',
      b: 'changed',
      d: 'added',
      e: 'added',
    })
    expect(removed).toBe(1)
  })
  it('treats a retitled root, or an extra tag, as a change', () => {
    const after = node('Renamed', [{ ...a, tags: ['x', 'z'] }, b, c], { id: 'r' })
    expect(Object.fromEntries(diffTrees(before, after).changes)).toEqual({
      r: 'changed',
      a: 'changed',
    })
  })
})

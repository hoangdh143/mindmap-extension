import { describe, expect, it } from 'vitest'
import { mergeMindMapTrees, trimStack } from './mergeMindMap'
import { node, sampleTree } from '@/test/tree'

describe('mergeMindMapTrees', () => {
  it("keeps local edits, Claude's new cards and the app's new cards", () => {
    const shared = node('Shared', [], { id: 's', title: 'Shared' })
    const remote = node(
      'Root',
      [
        { ...shared, title: 'Renamed remotely', note: 'remote note' },
        node('Remote only', [], { id: 'r' }),
      ],
      { id: 'root' }
    )
    const local = node(
      'Root',
      [
        { ...shared, title: 'Renamed locally', note: 'local note', tags: ['mine'] },
        node('Local only', [], { id: 'l' }),
      ],
      { id: 'root' }
    )

    const merged = mergeMindMapTrees(remote, local)
    expect(merged.children.map((c) => c.title)).toEqual([
      'Renamed locally',
      'Remote only',
      'Local only',
    ])
    expect(merged.children[0]).toMatchObject({ note: 'local note', tags: ['mine'] })
  })

  it('uses the remote structure when a card moved remotely', () => {
    const child = node('Child', [], { id: 'c' })
    const remote = node('R', [node('P1', [], { id: 'p1' }), node('P2', [child], { id: 'p2' })], {
      id: 'r',
    })
    const local = node('R', [node('P1', [child], { id: 'p1' }), node('P2', [], { id: 'p2' })], {
      id: 'r',
    })
    const merged = mergeMindMapTrees(remote, local)
    expect(merged.children[1]?.children.map((c) => c.id)).toEqual(['c'])
    // The local copy under P1 is not a remote child there, so it is kept too.
    expect(merged.children[0]?.children.map((c) => c.id)).toEqual(['c'])
  })
})

describe('trimStack', () => {
  it('keeps the longest prefix that still exists', () => {
    const root = sampleTree()
    expect(trimStack(root, [1, 0])).toEqual([1, 0])
    expect(trimStack(root, [1, 5, 0])).toEqual([1])
    expect(trimStack(root, [9])).toEqual([])
  })
})

import { describe, expect, it } from 'vitest'
import { buildGraph, buildScene, crossLinkCurve, NODE_R } from './graphLayout'
import { daysAgo, node } from '@/test/tree'

const tree = () =>
  node('Root', [
    node('A', [node('A1', [node('A1a')], { note: 'see [[B]] and [[A1]] and [[nowhere]]' })], {
      lastReviewed: daysAgo(5),
      interval: 1,
      tags: ['t'],
    }),
    node('B', [], { lastReviewed: daysAgo(0), interval: 10 }),
  ])

describe('buildGraph', () => {
  it.each(['radial', 'tree'] as const)(
    'lays out every card with paths and stats (%s)',
    (layout) => {
      const g = buildGraph(tree(), layout, 800, 600)
      expect(g.nodeCount).toBe(5)
      expect(g.maxDepth).toBe(3)
      const byTitle = Object.fromEntries(g.nodes.map((n) => [n.title, n]))
      expect(byTitle['Root']).toMatchObject({
        path: [],
        depth: 0,
        branch: -1,
        edge: '',
        descendantCount: 4,
      })
      expect(byTitle['A1']).toMatchObject({ path: [0, 0], branch: 0, childCount: 1, state: 'new' })
      expect(byTitle['A']).toMatchObject({ state: 'due', tags: ['t'] })
      expect(byTitle['B']).toMatchObject({ state: 'reviewed', branch: 1 })
      expect(byTitle['A1']?.edge).toMatch(layout === 'radial' ? /^M.*Q/ : /^M.*C/)
      expect(g.rootNode?.title).toBe('Root')
      expect(g.bounds.maxX).toBeGreaterThanOrEqual(g.bounds.minX)
      // [[B]] resolves; a self-link and an unknown term do not.
      expect(g.crossLinks).toHaveLength(1)
      expect(g.crossLinks[0]).toMatchObject({ sDepth: 2, tDepth: 1 })
    }
  )

  it('prefixes paths for a re-rooted subtree', () => {
    const g = buildGraph(node('Sub', [node('x')]), 'tree', 100, 100, [3, 1])
    expect(g.nodes.map((n) => n.path)).toEqual([
      [3, 1],
      [3, 1, 0],
    ])
    expect(g.nodes[1]?.branch).toBe(3)
  })
})

describe('buildScene', () => {
  const data = buildGraph(tree(), 'tree', 800, 600)

  it('draws only cards within the visible depth, ringing collapsed ones', () => {
    const scene = buildScene(data, 1)
    expect(scene.visibleNodes.map((n) => n.title)).toEqual(['Root', 'A', 'B'])
    expect(scene.dotPathsByBranch.map((b) => b.branch).sort()).toEqual([0, 1])
    expect(scene.ringPathsByState.due).not.toBe('')
    expect(scene.ringPathsByState.reviewed).not.toBe('')
    expect(scene.summaryRingPath).not.toBe('') // A has hidden children
    expect(scene.crossLinks).toEqual([]) // its source is hidden
    expect(scene.crossLinkPath).toBe('')
  })

  it('shows cross-links once both ends are visible', () => {
    const scene = buildScene(data, 3)
    expect(scene.crossLinks).toHaveLength(1)
    expect(scene.crossLinkPath).toMatch(/^M.*L/)
    expect(scene.summaryRingPath).toBe('')
  })
})

describe('crossLinkCurve', () => {
  it('bows the link and stops short of the target', () => {
    const d = crossLinkCurve({ sx: 0, sy: 0, tx: 100, ty: 0, sDepth: 1, tDepth: 1 })
    expect(d).toBe(
      `M0,0Q${String((100 - NODE_R - 3) / 2)},${String(100 * 0.18)} ${String(100 - NODE_R - 3)},0`
    )
    expect(crossLinkCurve({ sx: 5, sy: 5, tx: 5, ty: 5, sDepth: 0, tDepth: 0 })).toMatch(/^M5,5Q/)
  })
})

import { describe, expect, it } from 'vitest'
import { foldableKeys, layoutCards, revealPath } from './viewerLayout'
import { sampleTree } from '@/test/tree'

const widthOf = (n: { title: string }) => n.title.length * 10

describe('layoutCards', () => {
  it('places every card in its depth column, each on its own row', () => {
    const { cards, links, bounds } = layoutCards(sampleTree(), new Set(), widthOf)
    expect(cards.map((c) => c.node.title).sort()).toEqual(
      ['Root', 'A', 'A1', 'A2', 'B', 'B1', 'B1a', 'C'].sort()
    )
    const at = (key: string) => {
      const card = cards.find((c) => c.key === key)
      if (!card) throw new Error(`no card ${key}`)
      return card
    }
    expect(at('').x).toBe(0)
    expect(at('0').x).toBe(40 + 64) // past the widest card of the root's column
    expect(at('0').x).toBe(at('2').x)
    expect(at('0.0').x).toBe(at('1.0').x)
    expect(new Set(['0', '1', '2'].map((k) => at(k).y)).size).toBe(3)
    expect(links).toHaveLength(cards.length - 1)
    expect(links.find((l) => l.key === '1.0.0')?.branch).toBe(1)
    for (const c of cards) {
      expect(c.x + c.width).toBeLessThanOrEqual(bounds.maxX)
      expect(c.y).toBeGreaterThan(bounds.minY)
      expect(c.y).toBeLessThan(bounds.maxY)
    }
  })

  it('leaves out the cards below a folded one', () => {
    const { cards } = layoutCards(sampleTree(), new Set(['1']), widthOf)
    expect(cards.find((c) => c.key === '1')?.folded).toBe(true)
    expect(cards.some((c) => c.key.startsWith('1.'))).toBe(false)
    expect(cards.some((c) => c.key === '0.0')).toBe(true)
  })
})

describe('folding', () => {
  it('lists the cards that can be folded from a depth down', () => {
    expect([...foldableKeys(sampleTree(), 0)].sort()).toEqual(['', '0', '1', '1.0'])
    expect([...foldableKeys(sampleTree(), 1)].sort()).toEqual(['0', '1', '1.0'])
  })

  it('opens every card above a path, and only those', () => {
    const folded = new Set(['', '0', '1', '1.0', '1.0.0'])
    expect([...revealPath(folded, [1, 0, 0])].sort()).toEqual(['0', '1.0.0'])
    expect(folded.size).toBe(5)
  })
})

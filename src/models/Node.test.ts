import { describe, expect, it } from 'vitest'
import {
  collectDueNodes,
  countDueForReview,
  countScheduledForReview,
  createNode,
  isDueForReview,
  reviewNode,
  searchNode,
} from './Node'
import { daysAgo, node, sampleTree } from '@/test/tree'

describe('createNode', () => {
  it('starts empty and unreviewed, with a unique id', () => {
    const a = createNode('Topic')
    const b = createNode('Topic')
    expect(a).toMatchObject({
      title: 'Topic',
      note: '',
      children: [],
      tags: [],
      attachments: [],
      lastReviewed: null,
      reviewCount: 0,
      interval: 0,
      easinessFactor: 2.5,
    })
    expect(a.id).not.toBe(b.id)
  })
})

describe('isDueForReview', () => {
  it('is false for a card that was never reviewed', () => {
    expect(isDueForReview(node('x'))).toBe(false)
  })
  it('is true once the interval has passed, false before', () => {
    expect(isDueForReview(node('x', [], { lastReviewed: daysAgo(3), interval: 2 }))).toBe(true)
    expect(isDueForReview(node('x', [], { lastReviewed: daysAgo(1), interval: 5 }))).toBe(false)
  })
})

describe('reviewNode', () => {
  it('schedules 1 day, then 6 days, then interval × easiness', () => {
    const first = reviewNode(node('x'), 5)
    expect(first.interval).toBe(1)
    expect(first.reviewCount).toBe(1)
    expect(first.lastReviewed).not.toBeNull()
    const second = reviewNode(first, 5)
    expect(second.interval).toBe(6)
    const third = reviewNode(second, 4)
    expect(third.interval).toBe(Math.round(6 * third.easinessFactor))
  })
  it('resets the interval to 1 day on a failed answer and lowers easiness', () => {
    const card = node('x', [], { reviewCount: 4, interval: 30, easinessFactor: 2.5 })
    const failed = reviewNode(card, 1)
    expect(failed.interval).toBe(1)
    expect(failed.easinessFactor).toBeLessThan(2.5)
  })
  it('clamps quality to 0–5 and easiness to at least 1.3', () => {
    let card = node('x', [], { easinessFactor: 1.3 })
    card = reviewNode(card, -10)
    expect(card.easinessFactor).toBe(1.3)
    expect(reviewNode(node('x'), 99).easinessFactor).toBeCloseTo(2.6)
  })
})

describe('review counts', () => {
  const tree = node('Root', [
    node('due', [node('due child', [], { lastReviewed: daysAgo(10), interval: 1 })], {
      lastReviewed: daysAgo(5),
      interval: 1,
    }),
    node('later', [], { lastReviewed: daysAgo(0), interval: 10 }),
    node('new'),
  ])
  it('counts due and scheduled cards across the tree', () => {
    expect(countDueForReview(tree)).toBe(2)
    expect(countScheduledForReview(tree)).toBe(3)
  })
  it('collects due cards with their paths', () => {
    expect(collectDueNodes(tree).map((d) => [d.path, d.node.title])).toEqual([
      [[0], 'due'],
      [[0, 0], 'due child'],
    ])
  })
})

describe('searchNode', () => {
  const tree = sampleTree()
  it('matches titles, notes and tags, case-insensitively, with paths', () => {
    expect(searchNode(tree, 'b1').map((r) => r.path)).toEqual([
      [1, 0],
      [1, 0, 0],
    ])
    const [hit] = searchNode(tree, 'ALPHA')
    expect(hit).toMatchObject({ path: [0], title: 'A' })
    expect(hit?.snippet).toContain('alpha note')
    expect(searchNode(tree, 'exam').map((r) => r.title)).toEqual(['A'])
  })
  it('uses the title as snippet when the match is not in the note', () => {
    expect(searchNode(tree, 'A1')[0]?.snippet).toBe('A1')
  })
  it('searches only tags with #tag or tag:tag', () => {
    expect(searchNode(tree, '#exa').map((r) => r.title)).toEqual(['A'])
    expect(searchNode(tree, 'tag:exam')[0]?.snippet).toBe('#exam')
    expect(searchNode(tree, '#alpha')).toEqual([])
    expect(searchNode(tree, '#')).toEqual([])
  })
})

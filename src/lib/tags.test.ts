import { describe, expect, it } from 'vitest'
import { collectAllTags, normalizeTag, tagChipClasses, tagHexColor } from './tags'
import { node } from '@/test/tree'

describe('tags', () => {
  it('normalizes tag text', () => {
    expect(normalizeTag('  #Exam  Prep ')).toBe('exam prep')
    expect(normalizeTag('#')).toBe('')
    expect(normalizeTag('x'.repeat(41))).toBe('')
  })
  it('gives each tag a stable color', () => {
    expect(tagChipClasses('exam')).toBe(tagChipClasses('exam'))
    expect(tagChipClasses('exam')).toMatch(/^bg-/)
    expect(tagHexColor('exam')).toMatch(/^#[0-9a-f]{6}$/)
    const colors = new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(tagHexColor))
    expect(colors.size).toBeGreaterThan(1)
  })
  it('collects distinct tags, sorted', () => {
    const root = node('R', [
      node('a', [node('b', [], { tags: ['zeta', 'alpha'] })], { tags: ['alpha'] }),
    ])
    expect(collectAllTags(root)).toEqual(['alpha', 'zeta'])
  })
})

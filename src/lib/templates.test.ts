import { describe, expect, it } from 'vitest'
import { buildTemplate, TEMPLATE_IDS, templateInfo } from './templates'
import type { Node } from '@/models/Node'

const allIds = (n: Node): string[] => [n.id, ...n.children.flatMap(allIds)]

describe('templates', () => {
  it.each(['en', 'vi'] as const)('every template has a name and description in %s', (lang) => {
    for (const id of TEMPLATE_IDS) {
      const info = templateInfo(id, lang)
      expect(info.name, id).not.toBe('')
      expect(info.description, id).not.toBe('')
    }
  })
  it('builds a fresh tree with unique ids, or nothing for the blank map', () => {
    expect(buildTemplate('blank', 'en')).toBeNull()
    for (const id of TEMPLATE_IDS.filter((t) => t !== 'blank')) {
      const a = buildTemplate(id, 'en')
      const b = buildTemplate(id, 'en')
      if (!a || !b) throw new Error(`no tree for ${id}`)
      expect(a.children.length, id).toBeGreaterThan(0)
      const ids = allIds(a)
      expect(new Set(ids).size).toBe(ids.length)
      expect(ids).not.toContain(b.id)
    }
  })
  it('has the same shape in every language', () => {
    const shape = (n: Node): unknown => n.children.map(shape)
    for (const id of TEMPLATE_IDS.filter((t) => t !== 'blank')) {
      const en = buildTemplate(id, 'en')
      const vi = buildTemplate(id, 'vi')
      expect(en && shape(en), id).toEqual(vi && shape(vi))
    }
  })
})

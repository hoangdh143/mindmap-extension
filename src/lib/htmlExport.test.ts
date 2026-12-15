import { describe, expect, it } from 'vitest'
import { buildHtmlExport } from './htmlExport'
import { daysAgo, node } from '@/test/tree'

const TEMPLATE =
  '<title>__MINDMAP_TITLE__</title><script type="application/json">__MINDMAP_DATA__</script>'

/** The data as a browser would read it: up to the first closing script tag. */
function dataIn(html: string): Record<string, unknown> {
  const [, rest = ''] = html.split('<script type="application/json">')
  return JSON.parse(rest.slice(0, rest.indexOf('</script>'))) as Record<string, unknown>
}

describe('buildHtmlExport', () => {
  it('embeds the content of the cards, and nothing private', () => {
    const picture = { id: 'p', name: 'p.png', mimeType: 'image/png', data: 'data:,', size: 1 }
    const root = node('Map', [
      node('A', [], {
        note: 'note',
        tags: ['t'],
        attachments: [picture],
        lastReviewed: daysAgo(1),
        feynmanExplanation: 'mine',
      }),
    ])
    const data = dataIn(buildHtmlExport(TEMPLATE, root, { lang: 'vi', colorTheme: 'ocean' }))
    expect(data).toMatchObject({ lang: 'vi', colorTheme: 'ocean' })
    const card = { title: 'A', note: 'note', tags: ['t'], attachments: [picture], children: [] }
    expect(data['root']).toEqual({
      id: root.id,
      title: 'Map',
      note: '',
      tags: [],
      attachments: [],
      children: [{ id: root.children[0]?.id, ...card }],
    })
  })

  it('leaves out attachments whose bytes are missing', () => {
    const lost = { id: 'x', name: 'x', mimeType: 'image/png', data: null, size: 1 }
    const html = buildHtmlExport(TEMPLATE, { ...node('Map'), children: [], attachments: [lost] })
    expect(dataIn(html)['root']).toMatchObject({ attachments: [] })
  })

  it('keeps hostile or odd text from breaking out of the page', () => {
    const note = '</script><script>alert(1)</script> <!-- $& $1 __MINDMAP_TITLE__'
    const html = buildHtmlExport(TEMPLATE, node('</title><b> & __MINDMAP_DATA__', [], { note }))
    expect(html).toContain('<title>&lt;/title&gt;&lt;b&gt; &amp; __MINDMAP_DATA__</title>')
    expect(html.match(/<script/g)).toHaveLength(1)
    expect(dataIn(html)['root']).toMatchObject({ note })
  })

  it('names an untitled map and refuses a page that is not the viewer', () => {
    expect(buildHtmlExport(TEMPLATE, node(''))).toContain('<title>MindMap</title>')
    expect(() => buildHtmlExport('<html></html>', node('x'))).toThrow(/viewer is missing/)
  })
})

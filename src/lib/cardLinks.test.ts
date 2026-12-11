import { describe, expect, it } from 'vitest'
import { CARD_LINK_HREF, extractCardTerms, linkifyCardRefs, notePreview } from './cardLinks'

describe('card links', () => {
  it('extracts unique terms, including escaped brackets', () => {
    expect(extractCardTerms('See [[Osmosis]], [[ osmosis ]] and \\[\\[Diffusion\\]\\].')).toEqual([
      'Osmosis',
      'Diffusion',
    ])
    expect(extractCardTerms('no links')).toEqual([])
  })
  it('turns terms into links the renderer recognizes', () => {
    expect(linkifyCardRefs('See [[ Osmosis ]].')).toBe(`See [Osmosis](${CARD_LINK_HREF}).`)
  })
})

describe('notePreview', () => {
  it('drops Markdown syntax and keeps the words', () => {
    const md = [
      '## Heading',
      '- **bold** item',
      '1. *one*',
      '> quote',
      '---',
      'A [link](https://x.y) and ![pic](data:image/png;base64,AAAA) `code`',
      '```js',
      'hidden()',
      '```',
      'Math $x^2$ and $$y$$ and \\(z\\) and \\[w\\]',
      'Escaped \\* star | pipe snake_case',
      '',
      '',
      'end',
    ].join('\n')
    const out = notePreview(md)
    expect(out).toContain('Heading')
    expect(out).toContain('bold item')
    expect(out).toContain('A link and pic code')
    expect(out).toContain('Math x^2 and y and z and w')
    expect(out).toContain('Escaped * star pipe snake_case')
    expect(out).not.toContain('hidden')
    expect(out).not.toMatch(/\n\n/)
  })
  it('turns [[links]] into plain words unless asked to keep them', () => {
    expect(notePreview('See [[Transport]] now')).toBe('See Transport now')
    expect(notePreview('See [[Transport]] now', { keepCardRefs: true })).toBe(
      'See [[Transport]] now'
    )
  })
  it('only reads the start of a very long note', () => {
    expect(notePreview('word '.repeat(500)).length).toBeLessThanOrEqual(400)
  })
})

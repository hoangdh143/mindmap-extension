import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MarkdownContent } from './MarkdownContent'
import { getT } from '@/lib/i18n'

vi.mock('@/lib/useTranslation', () => ({ useT: () => getT('en') }))

const YT = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'

describe('MarkdownContent', () => {
  it('renders Markdown, opening ordinary links in a new tab', () => {
    const { container } = render(
      <MarkdownContent content={'# Title\n\nSome **bold** and a [link](https://example.com).'} />
    )
    expect(screen.getByRole('heading', { name: 'Title' })).toBeTruthy()
    expect(container.querySelector('strong')?.textContent).toBe('bold')
    const link = screen.getByRole('link', { name: 'link' })
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
  })

  it('embeds a video link that sits on its own line, without loading it', () => {
    const { container } = render(
      <MarkdownContent content={`Intro\n\n[Watch this](${YT})\n\nAfter`} />
    )
    expect(container.querySelector('.note-media-block')).not.toBeNull()
    expect(container.querySelector('iframe')).toBeNull()
    expect(screen.getByText('Watch this')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Play YouTube video' }))
    expect(container.querySelector('iframe')?.src).toMatch(
      /^https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ/
    )
  })

  it('embeds a bare video URL on its own line', () => {
    render(<MarkdownContent content={YT} />)
    expect(screen.getByRole('button', { name: 'Play YouTube video' })).toBeTruthy()
  })

  it('keeps a video link inside a sentence as a link', () => {
    const { container } = render(<MarkdownContent content={`See [this video](${YT}) later.`} />)
    expect(container.querySelector('.note-media-block')).toBeNull()
    expect(screen.getByRole('link', { name: 'this video' }).getAttribute('href')).toBe(YT)
  })

  it('embeds a video written as an image', () => {
    render(<MarkdownContent content={'![Lecture](https://vimeo.com/76979871)'} />)
    expect(screen.getByRole('button', { name: 'Play Vimeo video' })).toBeTruthy()
    expect(screen.queryByRole('img')).toBeNull()
  })

  it('shows images, including pasted data: images', () => {
    render(
      <MarkdownContent
        content={
          '![Remote](https://example.com/a.png) ![Pasted](data:image/png;base64,iVBORw0KGgo=)'
        }
      />
    )
    expect(screen.getByRole('img', { name: 'Remote' }).getAttribute('src')).toBe(
      'https://example.com/a.png'
    )
    expect(screen.getByRole('img', { name: 'Pasted' }).getAttribute('src')).toMatch(
      /^data:image\/png/
    )
  })

  it('drops unsafe and empty image sources', () => {
    render(<MarkdownContent content={'![bad](javascript:alert(1)) ![none]()'} />)
    expect(screen.queryByRole('img')).toBeNull()
  })

  it('turns [[terms]] into card links', () => {
    const onCardLink = vi.fn()
    render(<MarkdownContent content="Read about [[Osmosis]] next." onCardLink={onCardLink} />)
    const link = screen.getByRole('link', { name: 'Osmosis' })
    expect(link.getAttribute('title')).toBe('Go to "Osmosis"')
    fireEvent.click(link)
    expect(onCardLink).toHaveBeenCalledWith('Osmosis')
  })

  it('shows [[terms]] as plain text when there is nowhere to go', () => {
    const { container } = render(<MarkdownContent content="Read about [[Osmosis]]." />)
    expect(screen.queryByRole('link')).toBeNull()
    expect(container.querySelector('span.card-link')?.textContent).toBe('Osmosis')
  })

  it('renders math, in every delimiter style', () => {
    const { container } = render(
      <MarkdownContent
        content={'Inline $x^2$, \\(y\\), a fraction $\\frac{1}{2}$ and \\[z\\]\n\n$$\nw\n$$'}
      />
    )
    expect(container.querySelectorAll('.katex').length).toBeGreaterThanOrEqual(5)
    expect(container.querySelector('.katex-display')).not.toBeNull()
  })

  it('adds a class name', () => {
    const { container } = render(<MarkdownContent content="x" className="compact" />)
    expect(container.firstElementChild?.className).toBe('markdown-body compact')
  })
})

import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { NoteImage, VideoEmbed } from './NoteMedia'
import { getT } from '@/lib/i18n'
import type { VideoSource } from '@/lib/media'

vi.mock('@/lib/useTranslation', () => ({ useT: () => getT('en') }))

const youtube: VideoSource = {
  kind: 'youtube',
  id: 'dQw4w9WgXcQ',
  start: 0,
  url: 'https://youtu.be/dQw4w9WgXcQ',
}

describe('VideoEmbed', () => {
  it('loads nothing from the site until play is pressed', () => {
    const { container } = render(<VideoEmbed video={youtube} />)
    expect(container.querySelector('iframe')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Play YouTube video' }))
    const frame = container.querySelector('iframe')
    expect(frame?.src).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&rel=0')
    expect(frame?.title).toBe('Play YouTube video')
  })

  it('shows its own label, and links to the site', () => {
    render(<VideoEmbed video={youtube} title="Great talk" />)
    expect(screen.getByText('Great talk')).toBeTruthy()
    const open = screen.getByRole('link', { name: 'Open on YouTube' })
    expect(open.getAttribute('href')).toBe(youtube.url)
    expect(open.getAttribute('target')).toBe('_blank')
  })

  it('keeps clicks from reaching the card behind it', () => {
    const onCard = vi.fn()
    render(
      <div onClick={onCard}>
        <VideoEmbed video={youtube} />
      </div>
    )
    fireEvent.click(screen.getByRole('button'))
    expect(onCard).not.toHaveBeenCalled()
  })

  it('plays video files in a native player', () => {
    const { container } = render(
      <VideoEmbed video={{ kind: 'file', src: 'https://x.io/a.mp4', url: 'https://x.io/a.mp4' }} />
    )
    const video = container.querySelector('video')
    expect(video?.getAttribute('src')).toBe('https://x.io/a.mp4')
    expect(video?.controls).toBe(true)
    expect(screen.queryByRole('button')).toBeNull()
  })
})

describe('NoteImage', () => {
  it('loads lazily and opens full size on click', () => {
    render(<NoteImage src="https://x.io/a.png" alt="Diagram" />)
    const img = screen.getByRole('img', { name: 'Diagram' })
    expect(img.getAttribute('loading')).toBe('lazy')
    fireEvent.click(img)
    expect(screen.getByRole('dialog')).toBeTruthy()
    // The dialog hides the page behind it from assistive tech, so count hidden images too.
    expect(screen.getAllByRole('img', { name: 'Diagram', hidden: true })).toHaveLength(2)
  })

  it('says so when the image cannot load', () => {
    const { container, rerender } = render(<NoteImage src="https://x.io/gone.png" alt="Chart" />)
    fireEvent.error(screen.getByRole('img'))
    expect(container.querySelector('.note-image-missing')?.textContent).toBe('Chart')
    rerender(<NoteImage key="b" src="https://x.io/gone.png" alt="" />)
    fireEvent.error(container.querySelector('img') ?? document.body)
    expect(screen.getByText('Image unavailable')).toBeTruthy()
  })
})

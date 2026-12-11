import { describe, expect, it } from 'vitest'
import { embedUrl, noteMedia, parseVideoUrl, videoSiteName } from './media'

const ID = 'dQw4w9WgXcQ'

describe('parseVideoUrl', () => {
  it.each([
    `https://youtu.be/${ID}`,
    `https://www.youtube.com/watch?v=${ID}`,
    `https://m.youtube.com/watch?v=${ID}&feature=share`,
    `https://music.youtube.com/watch?v=${ID}`,
    `https://youtube.com/embed/${ID}`,
    `https://youtube.com/shorts/${ID}`,
    `https://youtube.com/live/${ID}`,
    `https://youtube.com/v/${ID}`,
    `https://www.youtube-nocookie.com/embed/${ID}`,
    `  https://youtu.be/${ID}  `,
  ])('recognizes YouTube link %s', (url) => {
    expect(parseVideoUrl(url)).toMatchObject({ kind: 'youtube', id: ID, start: 0 })
  })

  it.each([
    ['t=90', 90],
    ['t=90s', 90],
    ['t=1m30s', 90],
    ['t=1h', 3600],
    ['start=15', 15],
    ['t=soon', 0],
  ])('reads the start time from %s', (query, seconds) => {
    expect(parseVideoUrl(`https://youtu.be/${ID}?${query}`)).toMatchObject({ start: seconds })
  })

  it('recognizes Vimeo and video files', () => {
    expect(parseVideoUrl('https://vimeo.com/76979871')).toMatchObject({
      kind: 'vimeo',
      id: '76979871',
    })
    expect(parseVideoUrl('https://player.vimeo.com/video/123?h=x')).toMatchObject({ id: '123' })
    expect(parseVideoUrl('https://example.com/clip.MP4?x=1')).toMatchObject({
      kind: 'file',
      src: 'https://example.com/clip.MP4?x=1',
    })
  })

  it.each([
    'not a url',
    'javascript:alert(1)',
    'ftp://example.com/a.mp4',
    'https://youtu.be/short',
    'https://youtube.com/watch?v=bad',
    'https://youtube.com/channel/abc',
    'https://vimeo.com/channels/staff',
    'https://example.com/picture.png',
  ])('rejects %s', (url) => {
    expect(parseVideoUrl(url)).toBeNull()
  })
})

describe('embedUrl / videoSiteName', () => {
  it('uses the privacy-enhanced YouTube domain, with the start time', () => {
    const yt = parseVideoUrl(`https://youtu.be/${ID}?t=42`)
    if (!yt) throw new Error('expected a video')
    expect(embedUrl(yt)).toBe(
      `https://www.youtube-nocookie.com/embed/${ID}?autoplay=1&rel=0&start=42`
    )
    expect(videoSiteName(yt)).toBe('YouTube')
    const noStart = parseVideoUrl(`https://youtu.be/${ID}`)
    if (!noStart) throw new Error('expected a video')
    expect(embedUrl(noStart)).not.toContain('start=')
  })
  it('embeds Vimeo and plays files directly', () => {
    expect(embedUrl({ kind: 'vimeo', id: '1', url: '' })).toBe(
      'https://player.vimeo.com/video/1?autoplay=1'
    )
    expect(videoSiteName({ kind: 'vimeo', id: '1', url: '' })).toBe('Vimeo')
    expect(embedUrl({ kind: 'file', src: 'https://x/a.mp4', url: '' })).toBe('https://x/a.mp4')
    expect(videoSiteName({ kind: 'file', src: '', url: '' })).toBe('Video')
  })
})

describe('noteMedia', () => {
  it('finds the first image and counts videos written any way', () => {
    const note = [
      '![chart](https://example.com/a.png "Title")',
      '![second](https://example.com/b.png)',
      `![](https://youtu.be/${ID})`,
      `[talk](https://vimeo.com/42)`,
      `<https://example.com/clip.webm>`,
      `bare https://www.youtube.com/watch?v=${ID} link`,
      '[docs](https://example.com/page)',
    ].join('\n')
    expect(noteMedia(note)).toEqual({ firstImage: 'https://example.com/a.png', videos: 4 })
  })
  it('reports nothing for plain text', () => {
    expect(noteMedia('just words')).toEqual({ firstImage: null, videos: 0 })
  })
})

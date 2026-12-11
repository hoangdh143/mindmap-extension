/**
 * Recognizing media in notes: images and video links.
 *
 * A link to a video on a line of its own (or written as an image, `![](url)`)
 * is shown as an embedded player. Nothing is fetched from the video site until
 * the user presses play, so opening a map stays fully offline.
 */

export type VideoSource =
  | { kind: 'youtube'; id: string; start: number; url: string }
  | { kind: 'vimeo'; id: string; url: string }
  | { kind: 'file'; src: string; url: string }

const YOUTUBE_ID = /^[\w-]{11}$/
const VIDEO_FILE = /\.(mp4|webm|ogv|ogg|mov|m4v)(?:[?#].*)?$/i

/** Seconds from a YouTube `t`/`start` value such as `90`, `90s` or `1m30s`. */
function parseStart(value: string | null): number {
  if (!value) return 0
  if (/^\d+$/.test(value)) return Number(value)
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(value)
  if (!m) return 0
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0)
}

/** The video a URL points at, or null when it isn't one we can embed. */
export function parseVideoUrl(raw: string): VideoSource | null {
  const text = raw.trim()
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  const host = url.hostname.replace(/^(www\.|m\.|music\.)/, '')
  const start = parseStart(url.searchParams.get('t') ?? url.searchParams.get('start'))

  if (host === 'youtu.be') {
    const id = url.pathname.slice(1).split('/')[0] ?? ''
    return YOUTUBE_ID.test(id) ? { kind: 'youtube', id, start, url: text } : null
  }
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const parts = url.pathname.split('/').filter(Boolean)
    const id =
      parts[0] === 'watch'
        ? (url.searchParams.get('v') ?? '')
        : ['embed', 'shorts', 'live', 'v'].includes(parts[0] ?? '')
          ? (parts[1] ?? '')
          : ''
    return YOUTUBE_ID.test(id) ? { kind: 'youtube', id, start, url: text } : null
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const id = url.pathname.split('/').find((p) => /^\d+$/.test(p))
    return id ? { kind: 'vimeo', id, url: text } : null
  }
  if (VIDEO_FILE.test(url.pathname)) return { kind: 'file', src: text, url: text }
  return null
}

/** The player URL for an embeddable video (YouTube's privacy-enhanced domain). */
export function embedUrl(video: VideoSource): string {
  switch (video.kind) {
    case 'youtube': {
      const params = new URLSearchParams({ autoplay: '1', rel: '0' })
      if (video.start) params.set('start', String(video.start))
      return `https://www.youtube-nocookie.com/embed/${video.id}?${params.toString()}`
    }
    case 'vimeo':
      return `https://player.vimeo.com/video/${video.id}?autoplay=1`
    case 'file':
      return video.src
  }
}

/** A readable name for the site a video is on. */
export function videoSiteName(video: VideoSource): string {
  switch (video.kind) {
    case 'youtube':
      return 'YouTube'
    case 'vimeo':
      return 'Vimeo'
    case 'file':
      return 'Video'
  }
}

const IMAGE_MD = /!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g
const LINK_MD =
  /\[[^\]]*\]\(\s*<?([^)\s>]+)>?\s*\)|<(https?:\/\/[^>\s]+)>|(https?:\/\/[^\s)<>\]]+)/g

/** What media a note holds, for the compact card preview. */
export function noteMedia(note: string): { firstImage: string | null; videos: number } {
  let firstImage: string | null = null
  let videos = 0
  for (const m of note.matchAll(IMAGE_MD)) {
    const src = m[1] ?? ''
    if (parseVideoUrl(src)) videos++
    else firstImage ??= src
  }
  const withoutImages = note.replace(IMAGE_MD, ' ')
  for (const m of withoutImages.matchAll(LINK_MD)) {
    const href = m[1] ?? m[2] ?? m[3] ?? ''
    if (parseVideoUrl(href)) videos++
  }
  return { firstImage, videos }
}

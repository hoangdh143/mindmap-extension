import { useState } from 'react'
import { Play, ExternalLink, ImageOff } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { embedUrl, videoSiteName, type VideoSource } from '@/lib/media'
import { useT } from '@/lib/useTranslation'

/** Keep clicks on media from reaching the card, whose click opens the note editor. */
const stop = (e: React.SyntheticEvent) => e.stopPropagation()

/**
 * An embedded video. Sites (YouTube, Vimeo) load only after the user presses
 * play, so nothing is requested from them just by opening a note.
 */
export function VideoEmbed({ video, title }: { video: VideoSource; title?: string | undefined }) {
  const t = useT()
  const [playing, setPlaying] = useState(false)
  const site = videoSiteName(video)
  const label = title && title !== video.url ? title : t.mediaPlayVideo(site)

  if (video.kind === 'file') {
    return (
      <span className="note-video" onClick={stop} onMouseDown={stop}>
        <video src={video.src} controls preload="metadata" className="h-full w-full" />
      </span>
    )
  }

  // YouTube refuses to play inside a page opened from disk, as exported maps
  // are, so there the video opens on its own site.
  if (window.location.protocol === 'file:') {
    return (
      <span className="note-video" onClick={stop} onMouseDown={stop}>
        <a
          href={video.url}
          target="_blank"
          rel="noopener noreferrer"
          className="note-video-facade group"
        >
          <span className="note-video-play">
            <Play className="h-6 w-6 fill-current" />
          </span>
          <span className="note-video-caption">
            <span className="truncate font-medium">{label}</span>
            <span className="shrink-0 opacity-70">{t.mediaOpenOn(site)}</span>
          </span>
        </a>
      </span>
    )
  }

  return (
    <span className="note-video" onClick={stop} onMouseDown={stop}>
      {playing ? (
        <iframe
          src={embedUrl(video)}
          title={label}
          className="h-full w-full"
          allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
        />
      ) : (
        <button
          type="button"
          onClick={() => setPlaying(true)}
          className="note-video-facade group"
          aria-label={t.mediaPlayVideo(site)}
        >
          <span className="note-video-play">
            <Play className="h-6 w-6 fill-current" />
          </span>
          <span className="note-video-caption">
            <span className="truncate font-medium">{label}</span>
            <span className="shrink-0 opacity-70">
              {site} · {t.mediaLoadsOnPlay}
            </span>
          </span>
        </button>
      )}
      <a
        href={video.url}
        target="_blank"
        rel="noopener noreferrer"
        className="note-video-open"
        title={t.mediaOpenOn(site)}
        aria-label={t.mediaOpenOn(site)}
      >
        <ExternalLink className="h-3.5 w-3.5" />
      </a>
    </span>
  )
}

/** A note image: loads lazily, opens full size on click, and says so if it can't load. */
export function NoteImage({ src, alt }: { src: string; alt: string }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState(false)

  if (failed) {
    return (
      <span className="note-image-missing" title={src}>
        <ImageOff className="h-4 w-4 shrink-0" />
        <span className="truncate">{alt || t.mediaImageUnavailable}</span>
      </span>
    )
  }
  return (
    <>
      <img
        src={src}
        alt={alt}
        loading="lazy"
        decoding="async"
        className="note-image"
        onError={() => setFailed(true)}
        onMouseDown={stop}
        onClick={(e) => {
          e.stopPropagation()
          setOpen(true)
        }}
      />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-[min(96vw,1200px)] border-0 bg-transparent p-0 shadow-none">
          <DialogTitle className="sr-only">{alt || t.mediaImage}</DialogTitle>
          <img
            src={src}
            alt={alt}
            className="mx-auto max-h-[88vh] w-auto max-w-full rounded-lg object-contain"
          />
          {alt && <p className="text-center text-sm text-white/80">{alt}</p>}
        </DialogContent>
      </Dialog>
    </>
  )
}

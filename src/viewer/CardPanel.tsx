import { ChevronRight, Download, Paperclip, X } from 'lucide-react'
import { MarkdownContent } from '@/components/MarkdownContent'
import { NoteImage } from '@/components/NoteMedia'
import { branchColorForPath } from '@/lib/branchColors'
import { useT } from '@/lib/useTranslation'
import { formatSize, isImage } from '@/models/Attachment'
import { getNodeAtPath, getPathTitles } from '@/models/MindMap'
import type { Node } from '@/models/Node'

/** The selected card in full: note, pictures, files and the cards below it. */
export function CardPanel({
  root,
  path,
  onGoTo,
  onCardLink,
  onClose,
}: {
  root: Node
  path: number[]
  onGoTo: (path: number[]) => void
  onCardLink: (term: string) => void
  onClose: () => void
}) {
  const t = useT()
  const node = getNodeAtPath(root, path)
  const title = node.title || t.outlineUntitled
  const images = node.attachments.filter(isImage)
  const files = node.attachments.filter((a) => !isImage(a))
  return (
    <aside
      aria-label={title}
      className="relative z-10 w-96 shrink-0 overflow-y-auto border-border bg-card p-4 max-md:h-1/2 max-md:w-full max-md:border-t md:border-l"
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-1 text-xs text-muted-foreground">
            {getPathTitles(root, path)
              .slice(0, -1)
              .map((ancestor, depth) => (
                <span key={depth} className="flex min-w-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onGoTo(path.slice(0, depth))}
                    className="max-w-40 cursor-pointer truncate hover:text-foreground hover:underline"
                  >
                    {ancestor || t.outlineUntitled}
                  </button>
                  <ChevronRight className="h-3 w-3 shrink-0" aria-hidden />
                </span>
              ))}
          </div>
          <h2 className="mt-1 break-words text-lg font-semibold leading-snug">{title}</h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          title={t.viewerClosePanel}
          aria-label={t.viewerClosePanel}
          className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {node.tags.length > 0 && (
        <p className="mt-2 flex flex-wrap gap-1">
          {node.tags.map((tag) => (
            <span
              key={tag}
              className="rounded-full bg-accent px-2 py-0.5 text-xs text-accent-foreground"
            >
              #{tag}
            </span>
          ))}
        </p>
      )}

      {node.note.trim() && (
        <MarkdownContent
          content={node.note}
          className="mt-3 break-words text-sm"
          onCardLink={onCardLink}
        />
      )}

      {images.map((a) => (
        <NoteImage key={a.id} src={a.data} alt={a.name} />
      ))}

      {files.length > 0 && (
        <ul className="mt-3 space-y-1">
          {files.map((a) => (
            <li key={a.id}>
              <a
                // Anything but the file's own bytes could be a link to somewhere else.
                href={a.data.startsWith('data:') ? a.data : undefined}
                download={a.name}
                title={t.download}
                className="flex items-center gap-2 rounded-md bg-muted px-2.5 py-1.5 text-sm hover:bg-accent"
              >
                <Paperclip className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{a.name}</span>
                <span className="text-xs text-muted-foreground">{formatSize(a.size)}</span>
                <Download className="h-3.5 w-3.5 shrink-0" aria-hidden />
              </a>
            </li>
          ))}
        </ul>
      )}

      {node.children.length > 0 && (
        <ul className="mt-4 border-t border-border pt-2">
          {node.children.map((c, i) => (
            <li key={i}>
              <button
                type="button"
                onClick={() => onGoTo([...path, i])}
                className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted"
              >
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: branchColorForPath([...path, i]) ?? undefined }}
                  aria-hidden
                />
                <span className="truncate">{c.title || t.outlineUntitled}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </aside>
  )
}

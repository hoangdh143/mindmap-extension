import { useRef, useCallback, useEffect, useState } from 'react'
import { Editor, rootCtx, defaultValueCtx, editorViewCtx } from '@milkdown/core'
import { Milkdown, MilkdownProvider, useEditor } from '@milkdown/react'
import { commonmark } from '@milkdown/preset-commonmark'
import { math, mathInlineSchema, mathBlockSchema, katexOptionsCtx } from '@milkdown/plugin-math'
import { history } from '@milkdown/plugin-history'
import { listener, listenerCtx } from '@milkdown/plugin-listener'
import { getMarkdown, replaceAll, $view, $prose } from '@milkdown/utils'
import { TextSelection, Plugin, PluginKey } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { Check, Link2, ImagePlus, Clapperboard } from 'lucide-react'
import katex from 'katex'
import { processImageFile } from '@/models/Attachment'
import { parseVideoUrl } from '@/lib/media'
import { useT } from '@/lib/useTranslation'

// ProseMirror v1.25.6 changed renderSpec to only recognise DOM text-nodes
// (nodeType === 3) as DOM objects.  The math plugin's toDOM returns an element
// (nodeType === 1) which the new renderSpec treats as an invalid array and throws.
// Work around this by registering a NodeView for each math node type so ProseMirror
// uses our NodeView instead of the broken toDOM path.
const mathInlineView = $view(mathInlineSchema.node, (ctx) => (node) => {
  const dom = document.createElement('span')
  dom.className = 'math-inline'
  const value = node.textContent
  try {
    katex.render(value, dom, ctx.get(katexOptionsCtx.key))
  } catch {
    dom.textContent = `$${value}$`
  }
  return { dom }
})

const mathBlockView = $view(mathBlockSchema.node, (ctx) => (node) => {
  const dom = document.createElement('div')
  dom.className = 'math-block'
  const attr: unknown = node.attrs['value']
  const value = typeof attr === 'string' && attr ? attr : node.textContent
  try {
    katex.render(value, dom, { ...ctx.get(katexOptionsCtx.key), displayMode: true })
  } catch {
    dom.textContent = `$$${value}$$`
  }
  return { dom }
})

// Insert a pasted/dropped image inline as a base64 data-URL image node.
// processImageFile resizes to a sane max dimension and re-encodes as JPEG so the
// embedded base64 stays small enough to persist in IndexedDB alongside the note.
async function insertImageFromFile(view: EditorView, file: File, pos: number) {
  try {
    const src = await processImageFile(file)
    const { state } = view
    const imageType = state.schema.nodes['image']
    if (!imageType) return
    const node = imageType.create({ src, alt: file.name })
    // Re-read the doc size at dispatch time — earlier async inserts may have grown it.
    const insertPos = Math.min(pos, view.state.doc.content.size)
    view.dispatch(view.state.tr.insert(insertPos, node))
  } catch {
    // Ignore images that fail to decode (corrupt data, unsupported format).
  }
}

// Put a video link in its own paragraph (replacing the current one when it is
// empty). A paragraph that holds only a video link is shown as an embedded player.
function insertVideoLink(view: EditorView, url: string) {
  const { schema, selection } = view.state
  const link = schema.marks['link']
  const paragraph = schema.nodes['paragraph']
  if (!link || !paragraph) return
  const node = paragraph.create(null, schema.text(url, [link.create({ href: url })]))
  const { $from } = selection
  let tr = view.state.tr
  if ($from.depth >= 1 && $from.parent.type === paragraph && $from.parent.content.size === 0) {
    tr = tr.replaceWith($from.before($from.depth), $from.after($from.depth), node)
  } else {
    const at = $from.depth >= 1 ? $from.after(1) : selection.from
    tr = tr.insert(at, node)
  }
  view.dispatch(tr.scrollIntoView())
  view.focus()
}

// Lets the user add images by pasting (Ctrl/Cmd+V) or dragging files into the
// editor. Image files are intercepted before ProseMirror's default handlers and
// turned into inline image nodes; non-image pastes/drops fall through untouched.
const imagePasteDrop = $prose(
  () =>
    new Plugin({
      key: new PluginKey('inline-image-paste-drop'),
      props: {
        handlePaste(view, event) {
          // A pasted video link becomes an embed, in a paragraph of its own.
          const text = event.clipboardData?.getData('text/plain').trim() ?? ''
          if (text && !/\s/.test(text) && parseVideoUrl(text)) {
            event.preventDefault()
            insertVideoLink(view, text)
            return true
          }
          const items = Array.from(event.clipboardData?.items ?? [])
          const files = items
            .filter((i) => i.kind === 'file' && i.type.startsWith('image/'))
            .map((i) => i.getAsFile())
            .filter((f): f is File => f != null)
          if (files.length === 0) return false
          event.preventDefault()
          const pos = view.state.selection.from
          for (const file of files) void insertImageFromFile(view, file, pos)
          return true
        },
        handleDrop(view, event) {
          const files = Array.from(event.dataTransfer?.files ?? []).filter((f) =>
            f.type.startsWith('image/')
          )
          if (files.length === 0) return false
          event.preventDefault()
          const coords = view.posAtCoords({ left: event.clientX, top: event.clientY })
          const pos = coords?.pos ?? view.state.selection.from
          for (const file of files) void insertImageFromFile(view, file, pos)
          return true
        },
      },
    })
)

interface Props {
  value: string
  /** Called with the current markdown when the user saves. */
  onSave: (markdown: string) => void
  onCancel: () => void
  /** Optional ref populated with a save callback so parents can trigger save imperatively. */
  saveRef?: React.RefObject<(() => void) | null>
  /** Coordinates of the click that opened the editor — used to restore cursor position. */
  clickCoords?: { x: number; y: number } | null
}

// Milkdown's math plugin only understands $...$ and $$...$$ delimiters.
// AI models (DeepSeek, Claude) often emit \(...\) and \[...\] instead.
// When those hit Milkdown, the backslashes are consumed as CommonMark escapes
// (\[ → [, \] → ]) and the delimiters are never restored correctly on save.
// Normalise to standard delimiters before the content enters the editor.
function normalizeForEditor(md: string): string {
  return md
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, m: string) => `$$\n${m}\n$$`)
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, m: string) => `$${m}$`)
}

function EditorCore({
  value,
  getRef,
  clickCoordsRef,
}: {
  value: string
  getRef: React.RefObject<ReturnType<typeof useEditor>['get'] | null>
  clickCoordsRef: React.RefObject<{ x: number; y: number } | null | undefined>
}) {
  const { get } = useEditor((root) => {
    // Capture value at factory creation time (stable across re-renders)
    const initialValue = value
    return (
      Editor.make()
        // listener must be registered BEFORE .config() so listenerCtx is already
        // injected (synchronously) when the config function runs and calls ctx.get(listenerCtx).
        .use(listener)
        .use(commonmark)
        .use(math)
        // NodeViews for math nodes: ProseMirror v1.25.6 changed renderSpec to only handle
        // text nodes (nodeType===3) as DOM elements. The plugin's toDOM returns an element
        // (nodeType===1) which now throws "Invalid array". NodeViews bypass toDOM entirely.
        .use(mathInlineView)
        .use(mathBlockView)
        .use(imagePasteDrop)
        .use(history)
        .config((ctx) => {
          ctx.set(rootCtx, root)
          ctx.set(defaultValueCtx, initialValue)
          // mounted fires after EditorViewReady — all plugins (including math) are fully ready.
          // Using this instead of a polling loop guarantees the math parser is available.
          ctx.get(listenerCtx).mounted((ctx) => {
            const view = ctx.get(editorViewCtx)

            // Restore content when the editor is empty — happens on StrictMode remount where
            // defaultValueCtx is consumed on the first (torn-down) mount and not re-applied.
            // A blank doc has nodeSize == 4 (doc + one empty paragraph).
            if (view.state.doc.nodeSize <= 4 && initialValue) {
              replaceAll(initialValue)(ctx)
            }

            // Focus and position cursor at the original click location
            view.focus()
            const coords = clickCoordsRef.current
            if (coords) {
              // Defer one frame so layout reflects the restored content before posAtCoords
              requestAnimationFrame(() => {
                try {
                  const result = view.posAtCoords({ left: coords.x, top: coords.y })
                  if (result != null) {
                    const sel = TextSelection.near(view.state.doc.resolve(result.pos))
                    view.dispatch(view.state.tr.setSelection(sel))
                  }
                } catch {
                  // posAtCoords may return an out-of-range pos for atom nodes (math); ignore
                }
              })
            }
          })
        })
    )
  })
  useEffect(() => {
    getRef.current = get
  }, [get, getRef])
  return <Milkdown />
}

export function MilkdownNoteEditor({ value, onSave, onCancel, saveRef, clickCoords }: Props) {
  const t = useT()
  const imageInputRef = useRef<HTMLInputElement>(null)
  const [videoUrl, setVideoUrl] = useState<string | null>(null)
  const [videoError, setVideoError] = useState(false)
  const editorValue = normalizeForEditor(value)
  const getRef = useRef<ReturnType<typeof useEditor>['get'] | null>(null)
  const clickCoordsRef = useRef(clickCoords)

  const handleSave = useCallback(() => {
    const md = getRef.current?.()?.action(getMarkdown()) ?? editorValue
    onSave(md)
  }, [editorValue, onSave])

  // Wrap the current selection (or a "term" placeholder) in [[ ]] so it becomes
  // a card cross-link. The link resolves/creates its card when viewed.
  const wrapSelectionAsLink = useCallback(() => {
    const editor = getRef.current?.()
    if (!editor) return
    editor.action((ctx) => {
      const view = ctx.get(editorViewCtx)
      const { state } = view
      const { from, to, empty } = state.selection
      const selected = empty ? '' : state.doc.textBetween(from, to, ' ')
      const text = selected || 'term'
      view.dispatch(state.tr.insertText(`[[${text}]]`, from, to))
      view.focus()
    })
  }, [])

  const withView = useCallback((fn: (view: EditorView) => void) => {
    getRef.current?.()?.action((ctx) => fn(ctx.get(editorViewCtx)))
  }, [])

  const insertImages = (files: FileList | null) => {
    if (!files) return
    withView((view) => {
      const pos = view.state.selection.from
      for (const file of Array.from(files)) {
        if (file.type.startsWith('image/')) void insertImageFromFile(view, file, pos)
      }
    })
  }

  const insertVideo = () => {
    const url = (videoUrl ?? '').trim()
    if (!parseVideoUrl(url)) {
      setVideoError(true)
      return
    }
    withView((view) => insertVideoLink(view, url))
    setVideoUrl(null)
    setVideoError(false)
  }

  useEffect(() => {
    if (saveRef) saveRef.current = handleSave
  }, [handleSave, saveRef])

  return (
    <div
      className="milkdown-note"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          onCancel()
        }
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault()
          e.stopPropagation()
          handleSave()
        }
      }}
    >
      <MilkdownProvider>
        <EditorCore value={editorValue} getRef={getRef} clickCoordsRef={clickCoordsRef} />
      </MilkdownProvider>
      {videoUrl !== null && (
        <div className="mt-1.5" onClick={(e) => e.stopPropagation()}>
          <div className="flex items-center gap-1">
            <input
              autoFocus
              value={videoUrl}
              onChange={(e) => {
                setVideoUrl(e.target.value)
                setVideoError(false)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  e.stopPropagation()
                  insertVideo()
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  e.stopPropagation()
                  setVideoUrl(null)
                  setVideoError(false)
                }
              }}
              placeholder={t.mediaVideoUrlPlaceholder}
              aria-label={t.mediaVideoUrlPlaceholder}
              aria-invalid={videoError}
              className="h-6 min-w-0 flex-1 rounded border border-border bg-background px-2 text-[12px] outline-none focus:ring-1 focus:ring-primary/50"
            />
            <button
              type="button"
              onClick={insertVideo}
              className="h-6 rounded bg-primary px-2 text-[11px] font-medium text-primary-foreground hover:bg-primary/90"
            >
              {t.mediaInsert}
            </button>
          </div>
          {videoError && (
            <p className="mt-1 text-[11px] text-destructive" role="alert">
              {t.mediaVideoUrlInvalid}
            </p>
          )}
        </div>
      )}
      <div className="flex gap-1 items-center mt-1.5">
        <button
          type="button"
          onClick={() => imageInputRef.current?.click()}
          title={t.mediaAddImageTitle}
          className="h-5 px-2 rounded text-[11px] text-muted-foreground hover:text-foreground hover:bg-muted transition-colors flex items-center gap-1"
        >
          <ImagePlus className="h-3 w-3" /> {t.mediaAddImage}
        </button>
        <input
          ref={imageInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            insertImages(e.target.files)
            e.target.value = ''
          }}
        />
        <button
          type="button"
          onClick={() => setVideoUrl((v) => (v === null ? '' : null))}
          title={t.mediaAddVideoTitle}
          className="h-5 px-2 rounded text-[11px] text-muted-foreground hover:text-foreground hover:bg-muted transition-colors flex items-center gap-1"
        >
          <Clapperboard className="h-3 w-3" /> {t.mediaAddVideo}
        </button>
        <button
          type="button"
          onClick={wrapSelectionAsLink}
          title="Link selected text to a card ([[term]])"
          className="h-5 px-2 rounded text-[11px] text-violet-600 dark:text-violet-400 hover:bg-violet-500/10 transition-colors flex items-center gap-0.5"
        >
          <Link2 className="h-2.5 w-2.5" /> Link term
        </button>
        <div className="ml-auto flex gap-1">
          <button
            onClick={onCancel}
            className="h-5 px-2 rounded text-[11px] text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            className="h-5 px-2 rounded-md bg-primary text-primary-foreground text-[11px] font-medium hover:bg-primary/90 transition-colors flex items-center gap-0.5"
          >
            <Check className="h-2.5 w-2.5" /> Save
          </button>
        </div>
      </div>
    </div>
  )
}

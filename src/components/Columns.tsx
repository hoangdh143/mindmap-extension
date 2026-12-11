import { useRef, useEffect, useState, useCallback, memo, lazy, Suspense, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { useVirtualizer } from '@tanstack/react-virtual'
import { toast } from 'sonner'
import type { Node } from '@/models/Node'
import { type MindMap, getNodeAtPath, getPathTitles } from '@/models/MindMap'
import { countDueForReview } from '@/models/Node'
import { isImage, formatSize, fileToAttachment, processImageFile } from '@/models/Attachment'
import type { Attachment } from '@/models/Attachment'
import { useApp } from '@/state/useApp'
import { useT } from '@/lib/useTranslation'
import { MarkdownContent } from '@/components/MarkdownContent'
const MilkdownNoteEditor = lazy(() =>
  import('@/components/MilkdownNoteEditor').then((m) => ({ default: m.MilkdownNoteEditor }))
)
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { cn } from '@/lib/utils'
import { notePreview } from '@/lib/cardLinks'
import { noteMedia } from '@/lib/media'
import { branchColorForPath } from '@/lib/branchColors'
import { claudePrompts, copyClaudePrompt } from '@/lib/claudePrompts'
import { useSyncStore } from '@/state/syncStore'
import { tagChipClasses, collectAllTags, normalizeTag } from '@/lib/tags'
import {
  Paperclip,
  Plus,
  Trash2,
  X,
  Upload,
  Check,
  GraduationCap,
  Sparkles,
  Play,
  CalendarClock,
  Copy,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  GripVertical,
  Bookmark,
  BookmarkCheck,
  Tag as TagIcon,
  Layers,
} from 'lucide-react'

/** The card being dragged, as NodeCard's dragstart writes it; null when malformed. */
function parseDragPayload(raw: string): { parentPath: number[]; fromIndex: number } | null {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof data !== 'object' || data === null) return null
  const { parentPath, fromIndex } = data as Record<string, unknown>
  if (!Array.isArray(parentPath) || !parentPath.every((i) => typeof i === 'number')) return null
  if (typeof fromIndex !== 'number') return null
  return { parentPath, fromIndex }
}

async function handleNotePaste(
  e: React.ClipboardEvent<HTMLTextAreaElement>,
  value: string,
  setValue: (v: string) => void
) {
  const items = Array.from(e.clipboardData.items)
  const imageItem = items.find((item) => item.type.startsWith('image/'))
  if (!imageItem) return
  e.preventDefault()
  const file = imageItem.getAsFile()
  if (!file) return
  const data = await processImageFile(file)
  const md = `![image](${data})`
  const el = e.currentTarget
  const start = el.selectionStart
  const end = el.selectionEnd
  const next = value.slice(0, start) + md + value.slice(end)
  setValue(next)
  requestAnimationFrame(() => {
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
    el.setSelectionRange(start + md.length, start + md.length)
  })
}

interface ColumnInfo {
  parentPath: number[]
  nodes: Node[]
  selectedIndex: number
  isFocused: boolean
}

/**
 * Ids of cards whose entrance animation has already played. Column bodies are
 * virtualized, so a card unmounts and remounts every time it scrolls out of and
 * back into view — without this gate `anim-pop` replayed on every recycled row
 * and a navigation scroll became a wave of flicker (measured: 11 replays per
 * 1200px of scroll). Gating on the id means the animation plays once, when the
 * card is genuinely new.
 */
const animatedCardIds = new Set<string>()

/** Walk the full tree and group node paths by lowercased title. Root (path=[]) is excluded. */
function buildTitlePathMap(root: Node): Map<string, number[][]> {
  const map = new Map<string, number[][]>()
  function walk(node: Node, path: number[]) {
    if (path.length > 0) {
      const key = node.title.toLowerCase().trim()
      const existing = map.get(key)
      if (existing) existing.push(path)
      else map.set(key, [path])
    }
    node.children.forEach((child, i) => walk(child, [...path, i]))
  }
  walk(root, [])
  return map
}

function computeColumns(mm: MindMap): ColumnInfo[] {
  const columns: ColumnInfo[] = []
  columns.push({
    parentPath: [],
    nodes: mm.root.children,
    selectedIndex: mm.stack[0] ?? mm.selectedChild,
    isFocused: mm.stack.length === 0,
  })
  for (let i = 0; i < mm.stack.length; i++) {
    const path = mm.stack.slice(0, i + 1)
    const node = getNodeAtPath(mm.root, path)
    columns.push({
      parentPath: path,
      nodes: node.children,
      selectedIndex: mm.stack[i + 1] ?? mm.selectedChild,
      isFocused: i + 1 === mm.stack.length,
    })
  }
  return columns
}

/** Whole days until a card in review comes due (0 or less: due now); null when not in review. */
function daysUntilReview(node: Node): number | null {
  if (!node.lastReviewed) return null
  const due = new Date(node.lastReviewed).getTime() + node.interval * 86_400_000
  return Math.ceil((due - Date.now()) / 86_400_000)
}

interface NodeCardProps {
  node: Node
  isSelected: boolean
  isFocusedColumn: boolean
  parentPath: number[]
  index: number
  isAnyEditing: boolean
  suppressFocus: boolean
  onEditingChange: (editing: boolean) => void
  duplicatePaths: number[][]
  bookmarked: boolean
}

function NodeCardImpl({
  node,
  isSelected,
  isFocusedColumn,
  parentPath,
  index,
  isAnyEditing,
  suppressFocus,
  onEditingChange,
  duplicatePaths,
  bookmarked,
}: NodeCardProps) {
  const {
    state,
    clickNode,
    navTo,
    openOrCreateCard,
    addChildToNode,
    deleteNodeAtPath,
    saveNodeAtPath,
    markAsLearned,
    toggleBookmark,
    reorderNode,
    moveNode,
    setNodeTags,
    setMode,
    setInput,
    doSearch,
  } = useApp()
  const t = useT()
  const { renameTrigger } = state
  const dueCount = countDueForReview(node)
  const nodePath = useMemo(() => [...parentPath, index], [parentPath, index])
  const attachments = node.attachments
  const imageAttachments = attachments.filter(isImage)
  const fileAttachments = attachments.filter((a) => !isImage(a))

  // Captured on first mount only; the effect below marks the card as seen so a
  // remount caused by virtualization recycling does not replay the animation.
  const [playEnterAnim] = useState(() => !animatedCardIds.has(node.id))
  // Cards Claude just added or changed stay highlighted for a few seconds.
  const recentKind = useSyncStore((s) => s.recent.get(node.id))
  const branchColor = branchColorForPath(nodePath)
  const [askMenu, setAskMenu] = useState<DOMRect | null>(null)
  const askMenuRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!askMenu) return
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return
      if (e instanceof MouseEvent && askMenuRef.current?.contains(e.target as globalThis.Node))
        return
      setAskMenu(null)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', close)
    }
  }, [askMenu])
  useEffect(() => {
    if (animatedCardIds.size > 5000) animatedCardIds.clear()
    animatedCardIds.add(node.id)
  }, [node.id])

  const [editingTitle, setEditingTitle] = useState(false)
  const [draftTitle, setDraftTitle] = useState('')
  const [editingNote, setEditingNote] = useState(false)
  const [addingTag, setAddingTag] = useState(false)
  const [tagDraft, setTagDraft] = useState('')
  const tagInputRef = useRef<HTMLInputElement>(null)
  const [noteClickCoords, setNoteClickCoords] = useState<{ x: number; y: number } | null>(null)
  const [dragging, setDragging] = useState(false)
  const [dupMenuOpen, setDupMenuOpen] = useState(false)
  const [dupMenuRect, setDupMenuRect] = useState<DOMRect | null>(null)
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)
  // Touch drag-to-reorder. Native HTML5 DnD (the `draggable` handle below) fires
  // no events from touch, so on touch pointers we run a manual pointer-driven
  // drag: a floating ghost follows the finger and we hit-test cards with
  // elementFromPoint to find the drop target, mirroring the mouse DnD logic.
  const [touchDrag, setTouchDrag] = useState<{
    x: number
    y: number
    indicator: { top: number; left: number; width: number } | null
  } | null>(null)
  const touchDragRef = useRef<{
    fromParentPath: number[]
    fromIndex: number
    target: { parentPath: number[]; index: number; position: 'before' | 'after' } | null
  } | null>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const titleInputRef = useRef<HTMLInputElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const noteSaveRef = useRef<(() => void) | null>(null)
  const dupMenuRef = useRef<HTMLDivElement>(null)
  const dupBtnRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!dupMenuOpen) return
    function handleClick(e: MouseEvent) {
      if (
        dupMenuRef.current &&
        !dupMenuRef.current.contains(e.target as globalThis.Node) &&
        dupBtnRef.current &&
        !dupBtnRef.current.contains(e.target as globalThis.Node)
      ) {
        setDupMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [dupMenuOpen])

  useEffect(() => {
    if (lightboxIndex === null) return
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxIndex(null)
      if (e.key === 'ArrowLeft')
        setLightboxIndex((i) =>
          i !== null ? (i - 1 + imageAttachments.length) % imageAttachments.length : null
        )
      if (e.key === 'ArrowRight')
        setLightboxIndex((i) => (i !== null ? (i + 1) % imageAttachments.length : null))
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [lightboxIndex, imageAttachments.length])

  // Auto-save note when this card loses selection (user clicked another card)
  useEffect(() => {
    if (!isSelected && editingNote) {
      noteSaveRef.current?.()
    }
  }, [isSelected]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    onEditingChange(editingTitle || editingNote)
  }, [editingTitle, editingNote, onEditingChange])

  useEffect(() => {
    if (editingTitle && titleInputRef.current) {
      titleInputRef.current.focus()
      titleInputRef.current.select()
    }
  }, [editingTitle])

  // R / F2 bump renameTrigger: start renaming the selected card in the focused column.
  const [seenRenameTrigger, setSeenRenameTrigger] = useState(renameTrigger)
  if (renameTrigger !== seenRenameTrigger) {
    setSeenRenameTrigger(renameTrigger)
    if (isSelected && isFocusedColumn) {
      setDraftTitle(node.title)
      setEditingTitle(true)
    }
  }

  const saveTitle = () => {
    if (draftTitle.trim()) {
      saveNodeAtPath(nodePath, draftTitle, node.note, attachments)
    }
    setEditingTitle(false)
  }

  const cancelTitle = () => setEditingTitle(false)

  const saveNote = (markdown: string) => {
    saveNodeAtPath(nodePath, node.title, markdown, attachments)
    setEditingNote(false)
  }

  // --- tags -----------------------------------------------------------------
  const tags = node.tags

  useEffect(() => {
    if (addingTag) tagInputRef.current?.focus()
  }, [addingTag])

  // Existing tags across the map, offered as datalist suggestions while typing.
  const tagSuggestions = useMemo(
    () => (addingTag ? collectAllTags(state.mindMap.root).filter((t) => !tags.includes(t)) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [addingTag, state.mindMap.root, node.tags]
  )

  // Plain-text flattening of the note, for the truncated preview shown on cards
  // outside the focused column. Empty when the note carries no readable text
  // (an image-only note, say), in which case no preview line is rendered.
  const preview = useMemo(
    () => (isFocusedColumn ? '' : notePreview(node.note, { keepCardRefs: true })),
    [isFocusedColumn, node.note]
  )
  const media = useMemo(
    () => (isFocusedColumn ? null : noteMedia(node.note)),
    [isFocusedColumn, node.note]
  )

  // When this card comes up for review (for the button's label).
  const days = daysUntilReview(node)
  const reviewLabel = days === null ? null : days <= 0 ? t.reviewDueNow : t.reviewInDays(days)

  const commitTag = () => {
    const tag = normalizeTag(tagDraft)
    if (tag && !tags.includes(tag)) setNodeTags(nodePath, [...tags, tag])
    setTagDraft('')
  }

  const removeTag = (tag: string) => {
    setNodeTags(
      nodePath,
      tags.filter((t) => t !== tag)
    )
  }

  // Clicking a chip searches the whole map for that tag.
  const searchByTag = (tag: string) => {
    setMode('search')
    setInput(`#${tag}`)
    doSearch(`#${tag}`)
  }

  const addAttachments = useCallback(
    async (files: FileList | File[]) => {
      const arr = Array.from(files)
      const results = await Promise.allSettled(arr.map(fileToAttachment))
      const processed = results
        .filter((r): r is PromiseFulfilledResult<Attachment> => r.status === 'fulfilled')
        .map((r) => r.value)
      if (processed.length > 0) {
        saveNodeAtPath(nodePath, node.title, node.note, [...attachments, ...processed])
      }
    },
    [attachments, node.title, node.note, nodePath, saveNodeAtPath]
  )

  const removeAttachment = (id: string) => {
    saveNodeAtPath(
      nodePath,
      node.title,
      node.note,
      attachments.filter((a) => a.id !== id)
    )
  }

  const onFileDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault()
      e.stopPropagation()
      setDragging(false)
      if (e.dataTransfer.files.length) void addAttachments(e.dataTransfer.files)
    },
    [addAttachments]
  )

  // --- touch drag-to-reorder (grip handle) ---------------------------------
  // Mouse keeps using native HTML5 DnD (handled by the `draggable` attribute);
  // we only take over for `pointerType === 'touch'`.
  const onHandlePointerDown = (e: React.PointerEvent) => {
    if (e.pointerType !== 'touch') return
    e.preventDefault()
    e.stopPropagation()
    try {
      ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    } catch {
      /* no active pointer (e.g. synthetic event) — drag still works */
    }
    touchDragRef.current = { fromParentPath: parentPath, fromIndex: index, target: null }
    setTouchDrag({ x: e.clientX, y: e.clientY, indicator: null })
  }

  const onHandlePointerMove = (e: React.PointerEvent) => {
    if (!touchDragRef.current) return
    e.preventDefault()
    const x = e.clientX
    const y = e.clientY
    const el = document.elementFromPoint(x, y) as HTMLElement | null
    const cardWrap = el?.closest('[data-index]') as HTMLElement | null
    const colEl = el?.closest('[data-parent-path]') as HTMLElement | null
    let indicator: { top: number; left: number; width: number } | null = null
    let target: { parentPath: number[]; index: number; position: 'before' | 'after' } | null = null
    if (cardWrap && colEl) {
      const idx = parseInt(cardWrap.getAttribute('data-index') ?? '', 10)
      const pp = colEl.getAttribute('data-parent-path') ?? ''
      const parentPathArr = pp === '' ? [] : pp.split(',').map(Number)
      const rect = cardWrap.getBoundingClientRect()
      const position: 'before' | 'after' = y - rect.top < rect.height / 2 ? 'before' : 'after'
      if (!Number.isNaN(idx)) {
        target = { parentPath: parentPathArr, index: idx, position }
        indicator = {
          top: position === 'before' ? rect.top : rect.bottom,
          left: rect.left,
          width: rect.width,
        }
      }
    }
    // Edge auto-scroll so long columns can be traversed mid-drag.
    if (colEl) {
      const cr = colEl.getBoundingClientRect()
      if (y < cr.top + 56) colEl.scrollTop -= 14
      else if (y > cr.bottom - 56) colEl.scrollTop += 14
    }
    touchDragRef.current.target = target
    setTouchDrag({ x, y, indicator })
  }

  const onHandlePointerUp = (e: React.PointerEvent) => {
    if (!touchDragRef.current) return
    e.preventDefault()
    e.stopPropagation()
    try {
      ;(e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId)
    } catch {
      /* pointer already released */
    }
    const { fromParentPath, fromIndex, target } = touchDragRef.current
    touchDragRef.current = null
    setTouchDrag(null)
    if (!target) return
    const insertionPoint = target.position === 'after' ? target.index + 1 : target.index
    if (JSON.stringify(target.parentPath) === JSON.stringify(fromParentPath)) {
      const toIndex = fromIndex < insertionPoint ? insertionPoint - 1 : insertionPoint
      if (toIndex !== fromIndex) reorderNode(fromParentPath, fromIndex, toIndex)
    } else if (isCrossColumnDrop(fromParentPath, target.parentPath, fromIndex)) {
      moveNode(fromParentPath, fromIndex, target.parentPath, insertionPoint)
    }
  }

  return (
    <>
      <div
        ref={cardRef}
        // G2: expose card as a selectable button for AT users
        role="option"
        aria-selected={isSelected && isFocusedColumn}
        tabIndex={isSelected && isFocusedColumn ? 0 : -1}
        onClick={() => {
          if (!editingTitle && !editingNote) clickNode(parentPath, index)
        }}
        onDragOver={(e) => {
          // Only handle file drops here; node reorder is handled by the column wrapper
          if (e.dataTransfer.types.includes('Files') && isSelected && isFocusedColumn) {
            e.preventDefault()
            setDragging(true)
          }
        }}
        // G3: only clear `dragging` when leaving the card entirely, not when crossing children.
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as unknown as globalThis.Node | null))
            setDragging(false)
        }}
        onDrop={(e) => {
          if (!e.dataTransfer.files.length) return
          onFileDrop(e)
        }}
        className={cn(
          'group relative rounded-xl p-3 mb-2 cursor-pointer border transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60',
          playEnterAnim && 'anim-pop',
          isSelected && isFocusedColumn && !suppressFocus
            ? 'border-primary/50 ring-2 ring-primary/20 bg-card shadow-md shadow-primary/8'
            : isSelected
              ? 'border-primary/35 ring-1 ring-primary/15 bg-primary/[0.04] shadow-sm'
              : 'border-border/40 bg-card/50 hover:bg-card hover:border-border hover:shadow-sm',
          !isSelected && 'opacity-60 hover:opacity-100',
          isAnyEditing && 'opacity-30 pointer-events-none',
          dragging && 'border-primary/60 bg-primary/5',
          recentKind && 'claude-changed opacity-100'
        )}
      >
        {/* Which top-level branch this card belongs to */}
        {branchColor && (
          <span
            aria-hidden
            className="pointer-events-none absolute left-0 top-3 bottom-3 w-[3px] rounded-r-full"
            style={{ background: branchColor }}
          />
        )}
        {recentKind && (
          <span className="absolute -top-2 right-3 z-10 flex items-center gap-1 rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-medium text-primary-foreground shadow-sm">
            <Sparkles className="h-2.5 w-2.5" />
            {recentKind === 'added' ? t.claudeAddedBadge : t.claudeChangedBadge}
          </span>
        )}
        {/* Drag handle — left edge, visible on hover */}
        <div
          draggable
          onDragStart={(e) => {
            e.stopPropagation()
            e.dataTransfer.setData(
              'application/x-mindmap-node',
              JSON.stringify({ parentPath, fromIndex: index })
            )
            e.dataTransfer.effectAllowed = 'move'
            if (cardRef.current) {
              e.dataTransfer.setDragImage(cardRef.current, cardRef.current.offsetWidth / 2, 20)
            }
          }}
          onPointerDown={onHandlePointerDown}
          onPointerMove={onHandlePointerMove}
          onPointerUp={onHandlePointerUp}
          className="touch-show absolute -left-px top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 h-6 w-5 flex items-center justify-center rounded-l-xl bg-primary/10 hover:bg-primary/20 cursor-grab active:cursor-grabbing touch-none border-y border-l border-primary/20 z-10"
          aria-label={t.dragReorder}
        >
          <GripVertical className="h-3 w-3 text-primary" />
        </div>
        {/* Add child — right edge, visible on hover/focus */}
        <button
          title={t.addChildNode}
          aria-label={t.addChildNode}
          onClick={(e) => {
            e.stopPropagation()
            addChildToNode(parentPath, index)
          }}
          className={cn(
            'touch-show absolute -right-px top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 focus:opacity-100 h-6 w-5 flex items-center justify-center rounded-r-xl bg-primary/10 text-primary hover:bg-primary/20 transition-all border-y border-r border-primary/20 focus:outline-none focus:ring-1 focus:ring-primary/50',
            isSelected && isFocusedColumn && 'opacity-100'
          )}
        >
          <Plus className="h-3 w-3" />
        </button>

        {/* Title row */}
        <div className="flex items-start justify-between gap-2">
          {editingTitle ? (
            <div
              className="flex-1 min-w-0 flex flex-col gap-1.5"
              onClick={(e) => e.stopPropagation()}
            >
              <input
                ref={titleInputRef}
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                onBlur={saveTitle}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    saveTitle()
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault()
                    cancelTitle()
                  }
                }}
                className="w-full font-medium text-sm leading-tight bg-transparent border-none outline-none ring-1 ring-primary/50 rounded px-1 -mx-1 text-foreground"
              />
              <div className="flex gap-1 justify-end">
                <button
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={cancelTitle}
                  className="h-5 px-2 rounded text-[11px] text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                >
                  Cancel
                </button>
                <button
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={saveTitle}
                  className="h-5 px-2 rounded-md bg-primary text-primary-foreground text-[11px] font-medium hover:bg-primary/90 transition-colors flex items-center gap-0.5"
                >
                  <Check className="h-2.5 w-2.5" /> Save
                </button>
              </div>
            </div>
          ) : (
            <span
              className={cn(
                'font-medium text-sm leading-tight min-w-0 flex-1',
                isSelected && isFocusedColumn
                  ? 'text-foreground cursor-text'
                  : 'text-foreground/80 cursor-pointer'
              )}
              onClick={(e) => {
                e.stopPropagation()
                if (isSelected && isFocusedColumn) {
                  setDraftTitle(node.title)
                  setEditingTitle(true)
                } else {
                  clickNode(parentPath, index)
                }
              }}
              title={isSelected && isFocusedColumn ? 'Click to edit title' : undefined}
            >
              {node.title}
            </span>
          )}
          {!editingTitle && (
            <div className="flex items-center gap-1 shrink-0">
              {/* Badges — hidden on hover (and on touch, where the actions show instead) */}
              <div className="touch-hidden flex items-center gap-1 group-hover:hidden">
                {node.feynmanExplanation && (
                  <Badge
                    variant="secondary"
                    className="h-4 px-1 text-[10px] text-violet-600 dark:text-violet-400 bg-violet-400/10"
                  >
                    F
                  </Badge>
                )}
                {attachments.length > 0 && (
                  <Badge
                    variant="secondary"
                    className="h-4 px-1.5 text-[10px] gap-0.5 flex items-center"
                  >
                    <Paperclip className="h-2.5 w-2.5" />
                    {attachments.length}
                  </Badge>
                )}
                {dueCount > 0 && (
                  <Badge variant="destructive" className="h-4 px-1.5 text-[10px]">
                    {dueCount}
                  </Badge>
                )}
                {node.children.length > 0 && (
                  <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
                    {node.children.length}
                  </Badge>
                )}
              </div>
              {/* Duplicate title indicator — click to open list of all nodes sharing this title */}
              {duplicatePaths.length > 1 && (
                <div className="shrink-0">
                  <button
                    ref={dupBtnRef}
                    title={`${duplicatePaths.length} nodes share this title`}
                    onClick={(e) => {
                      e.stopPropagation()
                      const rect = dupBtnRef.current?.getBoundingClientRect() ?? null
                      setDupMenuRect(rect)
                      setDupMenuOpen((o) => !o)
                    }}
                    className="h-4 px-1 flex items-center gap-0.5 rounded text-[10px] font-medium bg-orange-500/10 text-orange-600 dark:text-orange-400 hover:bg-orange-500/20 transition-colors"
                  >
                    <Copy className="h-2.5 w-2.5" />
                    {duplicatePaths.length}
                  </button>
                  {dupMenuOpen &&
                    dupMenuRect &&
                    createPortal(
                      <div
                        ref={dupMenuRef}
                        style={{
                          position: 'fixed',
                          top: dupMenuRect.bottom + 4,
                          right: window.innerWidth - dupMenuRect.right,
                        }}
                        className="z-[9999] w-max max-w-xs rounded-md border border-border bg-popover shadow-md overflow-hidden"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="px-2 py-1 text-[10px] font-medium text-muted-foreground border-b border-border">
                          {duplicatePaths.length} nodes with this title
                        </div>
                        <div className="max-h-48 overflow-y-auto">
                          {duplicatePaths.map((path, i) => {
                            const titles = getPathTitles(state.mindMap.root, path)
                            const isSelf =
                              JSON.stringify(path) === JSON.stringify([...parentPath, index])
                            return (
                              <button
                                key={i}
                                onClick={() => {
                                  setDupMenuOpen(false)
                                  navTo(path)
                                }}
                                className={cn(
                                  'w-full text-left px-2 py-1.5 text-[11px] flex flex-col gap-0.5 hover:bg-accent transition-colors',
                                  isSelf && 'bg-orange-500/10'
                                )}
                              >
                                <span className="font-medium text-foreground break-words">
                                  {titles[titles.length - 1]}
                                </span>
                                {titles.length > 1 && (
                                  <span className="text-muted-foreground break-words">
                                    {titles.slice(0, -1).join(' › ')}
                                  </span>
                                )}
                              </button>
                            )
                          })}
                        </div>
                      </div>,
                      document.body
                    )}
                </div>
              )}
              {/* Action buttons on hover (or always when selected / on touch) */}
              <div
                className={cn(
                  'touch-flex hidden group-hover:flex items-center gap-0.5',
                  isSelected && isFocusedColumn && 'flex'
                )}
              >
                {node.children.length > 0 && (
                  <button
                    title={`Open ${node.children.length} child${node.children.length === 1 ? '' : 'ren'}`}
                    aria-label={`Open children of ${node.title}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      clickNode([...parentPath, index], 0)
                    }}
                    className="touch-target h-5 w-5 flex items-center justify-center rounded text-primary hover:bg-primary/10 transition-colors focus:outline-none focus:ring-1 focus:ring-primary/50 max-sm:hidden"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  title={t.deleteNode}
                  aria-label={t.deleteNode}
                  onClick={(e) => {
                    e.stopPropagation()
                    deleteNodeAtPath(parentPath, index)
                  }}
                  className="h-5 w-5 flex items-center justify-center rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors focus:opacity-100 focus:text-destructive focus:outline-none"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Phone-only "Open children" button. On a phone there is no preview/next
          column and the only desktop drill affordance is a tiny chevron next to
          the trash icon; tapping the card body opens the title editor instead of
          navigating. This gives the focused parent card a prominent, full-width
          tap target to drill into its children. Hidden ≥sm (desktop/tablet). */}
        {isSelected &&
          isFocusedColumn &&
          !suppressFocus &&
          !editingTitle &&
          node.children.length > 0 && (
            <button
              onClick={(e) => {
                e.stopPropagation()
                clickNode([...parentPath, index], 0)
              }}
              aria-label={t.openChildren(node.children.length)}
              className="sm:hidden mt-2 w-full h-11 flex items-center justify-between gap-2 px-3 rounded-lg bg-primary/10 text-primary text-sm font-medium hover:bg-primary/15 active:bg-primary/20 transition-colors"
            >
              <span>{t.openChildren(node.children.length)}</span>
              <ChevronRight className="h-4 w-4 shrink-0" />
            </button>
          )}

        {/* Tags — colored chips; the selected focused card can add/remove them.
          Rendered only when tags exist (or one is being typed) so tagless cards
          keep their exact pre-tags layout. */}
        {(tags.length > 0 || addingTag) && (
          <div className="mt-1.5 flex flex-wrap items-center gap-1">
            {tags.map((tag) => (
              <span
                key={tag}
                className={cn(
                  'group/tag inline-flex items-center gap-0.5 h-4.5 rounded-full px-1.5 text-[10px] font-medium leading-none py-0.5',
                  tagChipClasses(tag)
                )}
              >
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    searchByTag(tag)
                  }}
                  title={t.tagSearchTooltip(tag)}
                  className="hover:underline"
                >
                  #{tag}
                </button>
                {isSelected && isFocusedColumn && !suppressFocus && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation()
                      removeTag(tag)
                    }}
                    aria-label={t.removeTag(tag)}
                    title={t.removeTag(tag)}
                    className="touch-show opacity-0 group-hover/tag:opacity-100 hover:opacity-100 transition-opacity -mr-0.5"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                )}
              </span>
            ))}
            {addingTag && (
              <span onClick={(e) => e.stopPropagation()} className="inline-flex items-center">
                <input
                  ref={tagInputRef}
                  value={tagDraft}
                  onChange={(e) => setTagDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      commitTag()
                    }
                    if (e.key === 'Escape') {
                      e.preventDefault()
                      setTagDraft('')
                      setAddingTag(false)
                    }
                  }}
                  onBlur={() => {
                    commitTag()
                    setAddingTag(false)
                  }}
                  list={`tag-suggestions-${node.id}`}
                  placeholder={t.addTagPlaceholder}
                  aria-label={t.addTag}
                  className="h-4.5 w-24 rounded-full border border-primary/40 bg-background px-1.5 text-[10px] text-foreground outline-none focus:ring-1 focus:ring-primary/50"
                />
                <datalist id={`tag-suggestions-${node.id}`}>
                  {tagSuggestions.map((s) => (
                    <option key={s} value={s} />
                  ))}
                </datalist>
              </span>
            )}
          </div>
        )}

        {/* Note preview — always visible when not focused, truncated. Flattened to
          plain text, which can come out empty (a note that is only an image or a
          code block), so the paragraph is dropped rather than left blank. */}
        {!isFocusedColumn && preview && (
          <p className="mt-1.5 text-[13px] text-muted-foreground/70 line-clamp-3 leading-relaxed">
            {preview.split(/\[\[([^\]]+)\]\]/).map((part, i) =>
              i % 2 === 0 ? (
                part
              ) : (
                <button
                  key={i}
                  type="button"
                  className="card-link-inline"
                  title={t.goToCardNamed(part)}
                  onClick={(e) => {
                    e.stopPropagation()
                    openOrCreateCard(part, nodePath)
                  }}
                >
                  {part}
                </button>
              )
            )}
          </p>
        )}
        {media && (media.firstImage !== null || media.videos > 0) && (
          <div className="mt-1.5 flex items-center gap-1.5">
            {media.firstImage && (
              <img
                src={media.firstImage}
                alt=""
                loading="lazy"
                className="h-10 w-14 rounded object-cover border border-border/50"
                onError={(e) => {
                  e.currentTarget.style.display = 'none'
                }}
              />
            )}
            {media.videos > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                <Play className="h-2.5 w-2.5 fill-current" />
                {t.mediaVideoChip(media.videos)}
              </span>
            )}
          </div>
        )}

        {/* Note area — visible for all focused-column cards so one click always edits */}
        {isFocusedColumn &&
          !suppressFocus &&
          (editingNote ? (
            <div className="mt-2 border-t border-border pt-2" onClick={(e) => e.stopPropagation()}>
              <Suspense fallback={<div className="h-24 animate-pulse rounded bg-muted" />}>
                <MilkdownNoteEditor
                  value={node.note}
                  onSave={saveNote}
                  onCancel={() => setEditingNote(false)}
                  saveRef={noteSaveRef}
                  clickCoords={noteClickCoords}
                />
              </Suspense>
            </div>
          ) : (
            <div
              className={cn(
                'mt-2 border-t border-border pt-2 -mx-1 px-1 rounded transition-colors',
                isSelected ? 'cursor-text hover:bg-muted/20' : 'cursor-pointer'
              )}
              onMouseDown={(e) => {
                if (isSelected) {
                  setNoteClickCoords({ x: e.clientX, y: e.clientY })
                }
              }}
              onClick={(e) => {
                e.stopPropagation()
                if (isSelected) {
                  setEditingNote(true)
                } else {
                  clickNode(parentPath, index)
                }
              }}
              title={isSelected ? 'Click to edit notes' : undefined}
            >
              {node.note ? (
                <MarkdownContent
                  content={node.note}
                  className="text-[13px] text-muted-foreground"
                  onCardLink={(term) => openOrCreateCard(term, nodePath)}
                />
              ) : (
                <p className="text-[13px] text-muted-foreground/30 italic py-0.5">
                  Click to add notes…
                </p>
              )}
            </div>
          ))}

        {/* Selected focused card: attachments + actions */}
        {isSelected && isFocusedColumn && !suppressFocus && (
          <>
            {/* Attachments — only show list when there are files; upload button moves to AI row */}
            {!editingNote && attachments.length > 0 && (
              <div
                className="mt-2 border-t border-border pt-2"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10px] uppercase tracking-wider font-semibold text-muted-foreground/60 flex items-center gap-1">
                    <Paperclip className="h-3 w-3" />
                    {t.filesLabel(attachments.length)}
                  </span>
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="h-5 px-1.5 flex items-center gap-1 rounded text-[10px] text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                  >
                    <Upload className="h-3 w-3" /> {t.addBtn}
                  </button>
                </div>

                {imageAttachments.length > 0 && (
                  <div
                    className="grid gap-1 mb-1.5"
                    style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(64px, 1fr))' }}
                  >
                    {imageAttachments.map((img, imgIdx) => (
                      <div
                        key={img.id}
                        className="relative group/img aspect-square rounded overflow-hidden border border-border/50"
                      >
                        <button
                          aria-label={`View image ${img.name}`}
                          onClick={(e) => {
                            e.stopPropagation()
                            setLightboxIndex(imgIdx)
                          }}
                          className="w-full h-full"
                        >
                          <img
                            src={img.data}
                            alt={img.name}
                            className="w-full h-full object-cover"
                          />
                        </button>
                        <button
                          aria-label={`${t.removeAttachment} ${img.name}`}
                          onClick={(e) => {
                            e.stopPropagation()
                            removeAttachment(img.id)
                          }}
                          className="touch-show absolute top-0.5 right-0.5 h-4 w-4 rounded-full bg-black/70 text-white opacity-0 group-hover/img:opacity-100 flex items-center justify-center transition-opacity"
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {fileAttachments.length > 0 && (
                  <div className="flex flex-col gap-0.5">
                    {fileAttachments.map((file) => (
                      <div
                        key={file.id}
                        className="flex items-center gap-1.5 rounded px-2 py-1 bg-muted/40 text-xs text-muted-foreground"
                      >
                        <Paperclip className="h-3 w-3 shrink-0" />
                        <span className="truncate flex-1">{file.name}</span>
                        <span className="shrink-0 opacity-50 text-[10px]">
                          {formatSize(file.size)}
                        </span>
                        <a
                          href={file.data}
                          download={file.name}
                          onClick={(e) => e.stopPropagation()}
                          title={t.download}
                          className="shrink-0 hover:text-foreground transition-colors"
                        >
                          <Download className="h-3 w-3" />
                        </a>
                        <a
                          href={file.data}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          title={t.openInBrowser}
                          className="shrink-0 hover:text-foreground transition-colors"
                        >
                          <ExternalLink className="h-3 w-3" />
                        </a>
                        <button
                          aria-label={`${t.removeAttachment} ${file.name}`}
                          onClick={(e) => {
                            e.stopPropagation()
                            removeAttachment(file.id)
                          }}
                          className="shrink-0 hover:text-destructive transition-colors"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Card actions + attach */}
            {!editingNote && (
              <div
                className="mt-2 border-t border-border pt-2 flex flex-wrap gap-1.5"
                onClick={(e) => e.stopPropagation()}
                // When the title is being renamed inline, the title <input> has focus.
                // A bare click on an action button would blur it first (firing
                // saveTitle → a re-render) and that re-render swallows this very
                // click, so the action needs a second click to register. Preventing
                // the mousedown default keeps focus on the input (same trick the
                // Save/Cancel buttons use), so the action fires on the first click.
                onMouseDown={(e) => e.preventDefault()}
              >
                {(() => {
                  const hasNote = node.note.trim().length > 0
                  const isLearned = !!node.lastReviewed
                  return (
                    <button
                      data-testid={isLearned ? 'learn-button-done' : 'learn-button'}
                      onClick={(e) => {
                        e.stopPropagation()
                        if (isLearned) return
                        if (!hasNote) {
                          toast(t.learnNeedsNote)
                          return
                        }
                        markAsLearned()
                      }}
                      title={
                        isLearned ? t.learnAlready : !hasNote ? t.learnNeedsNote : t.learnTooltip
                      }
                      className={cn(
                        'flex items-center gap-1 h-6 px-2 rounded-md text-[11px] font-medium transition-colors',
                        isLearned || !hasNote
                          ? 'bg-teal-500/10 text-teal-600/50 dark:text-teal-400/50 cursor-default'
                          : 'bg-teal-500/10 text-teal-600 dark:text-teal-400 hover:bg-teal-500/20'
                      )}
                    >
                      {isLearned ? (
                        <CalendarClock className="h-3 w-3" />
                      ) : (
                        <GraduationCap className="h-3 w-3" />
                      )}
                      {isLearned ? (reviewLabel ?? t.learned) : t.learn}
                    </button>
                  )
                })()}
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    setAskMenu(askMenu ? null : e.currentTarget.getBoundingClientRect())
                  }}
                  title={t.askClaudeHint}
                  aria-haspopup="menu"
                  aria-expanded={askMenu !== null}
                  className="flex items-center gap-1 h-6 px-2 rounded-md text-[11px] font-medium transition-colors bg-primary/10 text-primary hover:bg-primary/20"
                >
                  <Sparkles className="h-3 w-3" />
                  {t.askClaude}
                </button>
                {askMenu &&
                  createPortal(
                    <div
                      ref={askMenuRef}
                      role="menu"
                      style={{
                        position: 'fixed',
                        top: Math.min(askMenu.bottom + 4, window.innerHeight - 240),
                        left: Math.min(askMenu.left, window.innerWidth - 272),
                      }}
                      className="z-[9999] w-64 overflow-hidden rounded-lg border border-border bg-popover py-1 shadow-lg"
                    >
                      <p className="px-3 pb-1 pt-1.5 text-[11px] text-muted-foreground">
                        {t.askClaudeHint}
                      </p>
                      {claudePrompts(
                        t,
                        state.mindMap.root.title,
                        getPathTitles(state.mindMap.root, nodePath).slice(1)
                      ).map((p) => (
                        <button
                          key={p.id}
                          role="menuitem"
                          onClick={() => {
                            setAskMenu(null)
                            void copyClaudePrompt(t, p.prompt)
                          }}
                          className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-muted"
                        >
                          <Sparkles className="h-3.5 w-3.5 shrink-0 text-primary" />
                          {p.label}
                        </button>
                      ))}
                    </div>,
                    document.body
                  )}
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    toggleBookmark(node.id, node.title)
                  }}
                  title={bookmarked ? t.bookmarkRemove : t.bookmarkAdd}
                  aria-label={bookmarked ? t.bookmarkRemove : t.bookmarkAdd}
                  aria-pressed={bookmarked}
                  className={cn(
                    'flex items-center gap-1 h-6 px-2 rounded-md text-[11px] font-medium transition-colors ml-auto',
                    bookmarked
                      ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 hover:bg-amber-500/25'
                      : 'bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground'
                  )}
                >
                  {bookmarked ? (
                    <BookmarkCheck className="h-3 w-3" />
                  ) : (
                    <Bookmark className="h-3 w-3" />
                  )}
                  {bookmarked ? t.bookmarkedBtn : t.bookmarkBtn}
                </button>
                <button
                  title={t.addTag}
                  aria-label={t.addTag}
                  onClick={() => setAddingTag(true)}
                  className="touch-show h-6 w-6 flex items-center justify-center rounded-md text-muted-foreground/60 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-foreground hover:bg-muted transition-all"
                >
                  <TagIcon className="h-3 w-3" />
                </button>
                <button
                  title={t.addFiles}
                  aria-label={t.addFiles}
                  onClick={() => fileInputRef.current?.click()}
                  className="touch-show h-6 w-6 flex items-center justify-center rounded-md text-muted-foreground/60 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-foreground hover:bg-muted transition-all"
                >
                  <Paperclip className="h-3 w-3" />
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.length) void addAttachments(e.target.files)
                    e.target.value = ''
                  }}
                />
              </div>
            )}
          </>
        )}
      </div>
      {lightboxIndex !== null &&
        imageAttachments[lightboxIndex] &&
        createPortal(
          <div
            role="dialog"
            aria-label={t.imageViewer}
            className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/80 backdrop-blur-sm"
            onClick={() => setLightboxIndex(null)}
          >
            {/* Nav: previous */}
            {imageAttachments.length > 1 && (
              <button
                aria-label={t.previousImage}
                onClick={(e) => {
                  e.stopPropagation()
                  setLightboxIndex(
                    (lightboxIndex - 1 + imageAttachments.length) % imageAttachments.length
                  )
                }}
                className="absolute left-4 top-1/2 -translate-y-1/2 h-10 w-10 flex items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80 transition-colors z-10"
              >
                <ChevronLeft className="h-6 w-6" />
              </button>
            )}
            {/* Image */}
            <div
              className="relative max-w-[90vw] max-h-[90vh] min-w-[240px]"
              onClick={(e) => e.stopPropagation()}
            >
              <img
                src={imageAttachments[lightboxIndex].data}
                alt={imageAttachments[lightboxIndex].name}
                className="max-w-[90vw] max-h-[85vh] min-w-[240px] object-contain rounded-lg shadow-2xl"
              />
              {/* Top bar */}
              <div className="absolute top-0 left-0 right-0 flex items-center justify-between px-3 py-2 bg-gradient-to-b from-black/60 to-transparent rounded-t-lg">
                <span className="text-white text-xs truncate max-w-[60%]">
                  {imageAttachments[lightboxIndex].name}
                </span>
                <div className="flex items-center gap-2">
                  <a
                    href={imageAttachments[lightboxIndex].data}
                    download={imageAttachments[lightboxIndex].name}
                    onClick={(e) => e.stopPropagation()}
                    title={t.download}
                    className="text-white/70 hover:text-white transition-colors"
                  >
                    <Download className="h-4 w-4" />
                  </a>
                  <button
                    aria-label={t.closeImageViewer}
                    onClick={() => setLightboxIndex(null)}
                    className="text-white/70 hover:text-white transition-colors"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
              {/* Counter */}
              {imageAttachments.length > 1 && (
                <div className="absolute bottom-2 left-1/2 -translate-x-1/2 text-white/70 text-xs bg-black/50 rounded-full px-2 py-0.5">
                  {lightboxIndex + 1} / {imageAttachments.length}
                </div>
              )}
            </div>
            {/* Nav: next */}
            {imageAttachments.length > 1 && (
              <button
                aria-label={t.nextImage}
                onClick={(e) => {
                  e.stopPropagation()
                  setLightboxIndex((lightboxIndex + 1) % imageAttachments.length)
                }}
                className="absolute right-4 top-1/2 -translate-y-1/2 h-10 w-10 flex items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80 transition-colors z-10"
              >
                <ChevronRight className="h-6 w-6" />
              </button>
            )}
          </div>,
          document.body
        )}
      {touchDrag &&
        createPortal(
          <>
            {touchDrag.indicator && (
              <div
                data-testid="touch-drop-indicator"
                className="pointer-events-none fixed z-[9999] h-0.5 rounded-full bg-primary"
                style={{
                  top: touchDrag.indicator.top,
                  left: touchDrag.indicator.left,
                  width: touchDrag.indicator.width,
                }}
              />
            )}
            <div
              className="pointer-events-none fixed z-[9999] max-w-[60vw] truncate rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground opacity-90 shadow-lg"
              style={{ top: touchDrag.y, left: touchDrag.x, transform: 'translate(-50%, -130%)' }}
            >
              {node.title}
            </div>
          </>,
          document.body
        )}
    </>
  )
}

// G4: memoize so a typing user in one card doesn't re-render every sibling card.
// Most cards aren't streaming targets, so the prop diff is effectively just `isSelected`/`isFocusedColumn`.
const NodeCard = memo(
  NodeCardImpl,
  (a, b) =>
    a.node === b.node &&
    a.isSelected === b.isSelected &&
    a.isFocusedColumn === b.isFocusedColumn &&
    a.index === b.index &&
    a.isAnyEditing === b.isAnyEditing &&
    a.suppressFocus === b.suppressFocus &&
    a.bookmarked === b.bookmarked &&
    a.parentPath.length === b.parentPath.length &&
    a.parentPath.every((v, i) => v === b.parentPath[i]) &&
    a.duplicatePaths.length === b.duplicatePaths.length
)

interface InlineAddNodeProps {
  parentPath: number[]
  triggerOpen?: boolean
  onCloseOpen?: () => void
  onEditingChange?: ((editing: boolean) => void) | undefined
  large?: boolean
}

function InlineAddNode({
  parentPath,
  triggerOpen = false,
  onCloseOpen,
  onEditingChange,
  large,
}: InlineAddNodeProps) {
  const { addNodeAtPath } = useApp()
  const t = useT()
  const [isAdding, setIsAdding] = useState(false)
  const [title, setTitle] = useState('')
  const [note, setNote] = useState('')
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [dragging, setDragging] = useState(false)
  const titleInputRef = useRef<HTMLInputElement>(null)
  const noteTextareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Open the form each time triggerOpen turns on (including on mount).
  const [seenTriggerOpen, setSeenTriggerOpen] = useState(false)
  if (triggerOpen !== seenTriggerOpen) {
    setSeenTriggerOpen(triggerOpen)
    if (triggerOpen) setIsAdding(true)
  }

  useEffect(() => {
    onEditingChange?.(isAdding)
  }, [isAdding, onEditingChange])

  useEffect(() => {
    if (isAdding && titleInputRef.current) {
      titleInputRef.current.focus()
    }
  }, [isAdding])

  const handleAdd = () => {
    if (!title.trim()) return
    addNodeAtPath(parentPath, title.trim(), note, attachments)
    setTitle('')
    setNote('')
    setAttachments([])
    setIsAdding(false)
    onCloseOpen?.()
  }

  const handleCancel = () => {
    setTitle('')
    setNote('')
    setAttachments([])
    setIsAdding(false)
    onCloseOpen?.()
  }

  const addFiles = useCallback(async (files: FileList | File[]) => {
    const results = await Promise.allSettled(Array.from(files).map(fileToAttachment))
    const processed = results
      .filter((r): r is PromiseFulfilledResult<Attachment> => r.status === 'fulfilled')
      .map((r) => r.value)
    if (processed.length > 0) setAttachments((prev) => [...prev, ...processed])
  }, [])

  const removeAttachment = (id: string) => setAttachments((prev) => prev.filter((a) => a.id !== id))

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault()
      setDragging(false)
      if (e.dataTransfer.files.length) void addFiles(e.dataTransfer.files)
    },
    [addFiles]
  )

  const images = attachments.filter(isImage)
  const files = attachments.filter((a) => !isImage(a))

  if (!isAdding) {
    return (
      <button
        onClick={() => setIsAdding(true)}
        className={cn(
          'w-full mt-1.5 rounded-xl text-muted-foreground/60 hover:text-primary hover:bg-primary/5 text-left flex items-center transition-all border border-dashed border-border/40 hover:border-primary/40',
          large ? 'py-4 px-5 text-sm gap-2 font-medium justify-center' : 'py-2 px-3 text-xs gap-1.5'
        )}
      >
        <Plus className={large ? 'h-4 w-4' : 'h-3.5 w-3.5'} /> {t.addNodeBtn}
      </button>
    )
  }

  return (
    <div
      className={cn(
        'mt-1.5 rounded-xl border bg-card shadow-sm transition-colors animate-in slide-in-from-top-2 fade-in-0 duration-150',
        dragging ? 'border-primary/60 bg-primary/5' : 'border-primary/40'
      )}
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      {/* Title */}
      <div className={large ? 'px-4 pt-4' : 'px-3 pt-3'}>
        <input
          ref={titleInputRef}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              noteTextareaRef.current?.focus()
            }
            if (e.key === 'Escape') {
              e.preventDefault()
              handleCancel()
            }
          }}
          placeholder={t.inlineNodeTitlePlaceholder}
          className={cn(
            'w-full bg-transparent font-medium text-foreground placeholder:text-muted-foreground/40 border-none outline-none',
            large ? 'text-base' : 'text-sm'
          )}
        />
      </div>

      {/* Note */}
      <div className={large ? 'px-4 pt-2' : 'px-3 pt-1.5'}>
        <textarea
          ref={noteTextareaRef}
          value={note}
          onChange={(e) => {
            setNote(e.target.value)
            e.target.style.height = 'auto'
            e.target.style.height = `${e.target.scrollHeight}px`
          }}
          onPaste={(e) => handleNotePaste(e, note, setNote)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              handleCancel()
            }
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault()
              handleAdd()
            }
          }}
          placeholder={t.inlineNotePlaceholder}
          rows={large ? 3 : 2}
          className={cn(
            'w-full bg-transparent text-muted-foreground placeholder:text-muted-foreground/30 border-none outline-none resize-none leading-relaxed',
            large ? 'text-sm' : 'text-xs'
          )}
        />
      </div>

      {/* Attachments */}
      {images.length > 0 && (
        <div
          className={cn(large ? 'px-4 pb-1 grid gap-1' : 'px-3 pb-1 grid gap-1')}
          style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(56px, 1fr))' }}
        >
          {images.map((img) => (
            <div
              key={img.id}
              className="relative group/img aspect-square rounded overflow-hidden border border-border/50"
            >
              <img src={img.data} alt={img.name} className="w-full h-full object-cover" />
              <button
                onClick={() => removeAttachment(img.id)}
                className="touch-show absolute top-0.5 right-0.5 h-4 w-4 rounded-full bg-black/70 text-white opacity-0 group-hover/img:opacity-100 flex items-center justify-center transition-opacity"
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </div>
          ))}
        </div>
      )}
      {files.length > 0 && (
        <div
          className={cn(
            large ? 'px-4 pb-1 flex flex-col gap-0.5' : 'px-3 pb-1 flex flex-col gap-0.5'
          )}
        >
          {files.map((file) => (
            <div
              key={file.id}
              className="flex items-center gap-1.5 rounded px-2 py-1 bg-muted/40 text-xs text-muted-foreground"
            >
              <Paperclip className="h-3 w-3 shrink-0" />
              <span className="truncate flex-1">{file.name}</span>
              <span className="shrink-0 opacity-50 text-[10px]">{formatSize(file.size)}</span>
              <button
                onClick={() => removeAttachment(file.id)}
                className="shrink-0 hover:text-destructive transition-colors"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Footer: attach + actions */}
      <div
        className={cn(
          'flex items-center gap-1.5 border-t border-border/40 mt-1',
          large ? 'px-4 py-3' : 'px-3 py-2'
        )}
      >
        <button
          onClick={() => fileInputRef.current?.click()}
          title={t.addFiles}
          className={cn(
            'flex items-center justify-center rounded text-muted-foreground/60 hover:text-foreground hover:bg-muted transition-colors',
            large ? 'h-8 w-8' : 'h-6 w-6'
          )}
        >
          <Paperclip className={large ? 'h-4 w-4' : 'h-3.5 w-3.5'} />
        </button>
        <span className="flex-1" />
        <button
          onClick={handleCancel}
          className={cn(
            'rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors',
            large ? 'h-8 px-3 text-sm' : 'h-6 px-2 text-xs'
          )}
        >
          {t.cancel}
        </button>
        <button
          onClick={handleAdd}
          disabled={!title.trim()}
          className={cn(
            'rounded-md bg-primary text-primary-foreground font-medium hover:bg-primary/90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors',
            large ? 'h-8 px-4 text-sm' : 'h-6 px-2.5 text-xs'
          )}
        >
          {t.addBtn}
        </button>
      </div>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) void addFiles(e.target.files)
          e.target.value = ''
        }}
      />
    </div>
  )
}

function isCrossColumnDrop(
  fromParentPath: number[],
  toParentPath: number[],
  fromIndex: number
): boolean {
  // Moving to parent column (one level up)
  if (
    fromParentPath.length === toParentPath.length + 1 &&
    toParentPath.every((v, i) => fromParentPath[i] === v)
  )
    return true
  // Moving to child column (one level down) — can't drop into own child column
  if (
    toParentPath.length === fromParentPath.length + 1 &&
    fromParentPath.every((v, i) => toParentPath[i] === v) &&
    toParentPath[fromParentPath.length] !== fromIndex
  )
    return true
  return false
}

interface VirtualColumnBodyProps {
  col: ColumnInfo
  columnLabel: string
  alignmentKey: string
  editingCardId: string | null
  onEditingChange: (id: string | null) => void
  isInlineAdding: boolean
  onInlineAddingChange: ((adding: boolean) => void) | undefined
  pendingAddParentPath: string | null
  onClosePendingAdd: () => void
  titlePathMap: Map<string, number[][]>
}

function VirtualColumnBody({
  col,
  columnLabel,
  alignmentKey,
  editingCardId,
  onEditingChange,
  isInlineAdding,
  onInlineAddingChange,
  pendingAddParentPath,
  onClosePendingAdd,
  titlePathMap,
}: VirtualColumnBodyProps) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const { state, reorderNode, moveNode } = useApp()
  const t = useT()
  const bookmarkedIds = useMemo(
    () => new Set((state.mindMap.bookmarks ?? []).map((b) => b.nodeId)),
    [state.mindMap.bookmarks]
  )
  const [dropTarget, setDropTarget] = useState<{
    index: number
    position: 'before' | 'after'
  } | null>(null)
  // The selected card sits near the top of its column (TOP_GAP below the edge),
  // so its note has the rest of the column to grow into. Space after the last
  // card lets even that one scroll up to the same line.
  const [viewportHeight, setViewportHeight] = useState(0)

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const update = () => setViewportHeight(el.clientHeight)
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // An empty column has nothing to centre, so the padding would only push the
  // "add node" footer a full screen below the fold — leaving a blank column with
  // no visible affordance at all.
  const endPadding = col.nodes.length === 0 ? 0 : Math.max(0, viewportHeight - 160)

  // TanStack Virtual returns functions the React Compiler cannot memoize safely,
  // so the compiler skips this component; that is expected.
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: col.nodes.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 72,
    overscan: 5,
    paddingStart: TOP_GAP,
    paddingEnd: endPadding,
    // Leave room above the selected card so the cards before it stay in sight.
    scrollPaddingStart: Math.max(TOP_GAP, Math.round(viewportHeight * CONTEXT_ABOVE)),
  })

  // A column that has never aligned yet is brand new on screen: it mounts at
  // scrollTop 0 and its selected row can be hundreds of pixels down (measured:
  // 765px). Animating that slide put a long vertical scroll on top of the
  // horizontal pan and the column's own entrance — three motions for one
  // keypress. The first alignment is therefore instant and invisible; only
  // later selection changes inside an already-visible column animate.
  const hasAlignedRef = useRef(false)
  useEffect(() => {
    hasAlignedRef.current = false
  }, [col.parentPath.join(',')]) // eslint-disable-line react-hooks/exhaustive-deps

  // Every column owns its alignment. Re-running on alignmentKey means parents and
  // grandparents settle after their own virtualized rows have finished measuring.
  // Watching the selected row also corrects the focused-to-ancestor height collapse.
  useEffect(() => {
    if (col.selectedIndex < 0 || col.nodes.length === 0) return
    const scroller = scrollRef.current
    if (!scroller) return
    let frame = 0
    const centerSelected = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
        const animate = hasAlignedRef.current && !reduceMotion
        hasAlignedRef.current = true
        virtualizer.scrollToIndex(Math.min(col.selectedIndex, col.nodes.length - 1), {
          align: 'start',
          behavior: animate ? 'smooth' : 'auto',
        })
      })
    }
    // The observer exists to re-align while the column settles — a big jump
    // (Home/End) lands on rows that have not been measured yet, so the target
    // moves for a few frames — not to fight the user afterwards. Browsing a
    // column by hand eventually unmounts the selected row, and treating that as
    // "needs re-alignment" yanked the view back to the selected card a beat
    // after the user scrolled away from it. So a callback is honoured only
    // while the column is still settling and the user has not taken over.
    // A resize of the scroller itself is always honoured: that is a real
    // viewport change, and leaving the selection off-screen would be worse.
    let userTookOver = false
    const noteUserScroll = () => {
      userTookOver = true
    }
    scroller.addEventListener('wheel', noteUserScroll, { passive: true })
    scroller.addEventListener('touchmove', noteUserScroll, { passive: true })

    const settleUntil = performance.now() + 600
    const observer = new ResizeObserver((entries) => {
      const scrollerResized = entries.some((e) => e.target === scroller)
      if (scrollerResized) {
        centerSelected()
        return
      }
      if (!userTookOver && performance.now() < settleUntil) centerSelected()
    })
    observer.observe(scroller)
    const selectedRow = scroller.querySelector<HTMLElement>(`[data-index="${col.selectedIndex}"]`)
    if (selectedRow) observer.observe(selectedRow)
    centerSelected()
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      scroller.removeEventListener('wheel', noteUserScroll)
      scroller.removeEventListener('touchmove', noteUserScroll)
    }
  }, [alignmentKey, col.selectedIndex, col.isFocused, col.nodes.length, viewportHeight]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div
      ref={scrollRef}
      data-parent-path={col.parentPath.join(',')}
      className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden scroll-smooth motion-reduce:scroll-auto"
      style={{ overflowAnchor: 'none' }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Element)) {
          setDropTarget(null)
        }
      }}
    >
      <div
        role="listbox"
        aria-label={columnLabel}
        style={{ height: `${virtualizer.getTotalSize()}px`, position: 'relative' }}
      >
        {virtualizer.getVirtualItems().map((vItem) => {
          const node = col.nodes[vItem.index]
          if (!node) return null
          const showDropBefore =
            dropTarget?.index === vItem.index && dropTarget.position === 'before'
          const showDropAfter = dropTarget?.index === vItem.index && dropTarget.position === 'after'
          return (
            <div
              key={vItem.key}
              // Layout wrapper only — keeps the listbox owning its options.
              role="presentation"
              data-index={vItem.index}
              ref={virtualizer.measureElement}
              onDragOver={(e) => {
                if (!e.dataTransfer.types.includes('application/x-mindmap-node')) return
                e.preventDefault()
                e.stopPropagation()
                const rect = e.currentTarget.getBoundingClientRect()
                const position = e.clientY - rect.top < rect.height / 2 ? 'before' : 'after'
                setDropTarget({ index: vItem.index, position })
              }}
              onDrop={(e) => {
                if (!e.dataTransfer.types.includes('application/x-mindmap-node')) return
                e.preventDefault()
                e.stopPropagation()
                const drag = parseDragPayload(e.dataTransfer.getData('application/x-mindmap-node'))
                if (drag) {
                  const { parentPath: fromParentPath, fromIndex } = drag
                  const rect = e.currentTarget.getBoundingClientRect()
                  const position = e.clientY - rect.top < rect.height / 2 ? 'before' : 'after'
                  const insertionPoint = position === 'after' ? vItem.index + 1 : vItem.index
                  if (JSON.stringify(fromParentPath) === JSON.stringify(col.parentPath)) {
                    const toIndex = fromIndex < insertionPoint ? insertionPoint - 1 : insertionPoint
                    if (toIndex !== fromIndex) reorderNode(col.parentPath, fromIndex, toIndex)
                  } else if (isCrossColumnDrop(fromParentPath, col.parentPath, fromIndex)) {
                    moveNode(fromParentPath, fromIndex, col.parentPath, insertionPoint)
                  }
                }
                setDropTarget(null)
              }}
              onDragEnd={() => {
                setDropTarget(null)
              }}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                transform: `translateY(${vItem.start}px)`,
                paddingLeft: 10,
                paddingRight: 10,
                paddingBottom: 8,
              }}
            >
              {showDropBefore && (
                <div
                  data-testid="drop-indicator"
                  className="absolute top-0 left-2.5 right-2.5 h-0.5 bg-primary rounded-full z-20 pointer-events-none"
                />
              )}
              <NodeCard
                node={node}
                isSelected={vItem.index === col.selectedIndex}
                isFocusedColumn={col.isFocused}
                parentPath={col.parentPath}
                index={vItem.index}
                isAnyEditing={editingCardId !== null && editingCardId !== node.id}
                suppressFocus={isInlineAdding && col.isFocused}
                onEditingChange={(editing) => onEditingChange(editing ? node.id : null)}
                duplicatePaths={titlePathMap.get(node.title.toLowerCase().trim()) ?? []}
                bookmarked={bookmarkedIds.has(node.id)}
              />
              {showDropAfter && (
                <div
                  data-testid="drop-indicator"
                  className="absolute bottom-2 left-2.5 right-2.5 h-0.5 bg-primary rounded-full z-20 pointer-events-none"
                />
              )}
            </div>
          )
        })}
      </div>
      <div
        className="px-2.5 pb-3"
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes('application/x-mindmap-node')) return
          e.preventDefault()
          e.stopPropagation()
          if (col.nodes.length > 0)
            setDropTarget({ index: col.nodes.length - 1, position: 'after' })
        }}
        onDrop={(e) => {
          if (!e.dataTransfer.types.includes('application/x-mindmap-node')) return
          e.preventDefault()
          e.stopPropagation()
          const drag = parseDragPayload(e.dataTransfer.getData('application/x-mindmap-node'))
          if (drag) {
            const { parentPath: fromParentPath, fromIndex } = drag
            if (JSON.stringify(fromParentPath) === JSON.stringify(col.parentPath)) {
              const toIndex = col.nodes.length - 1
              if (fromIndex !== toIndex) reorderNode(col.parentPath, fromIndex, toIndex)
            } else if (isCrossColumnDrop(fromParentPath, col.parentPath, fromIndex)) {
              moveNode(fromParentPath, fromIndex, col.parentPath, col.nodes.length)
            }
          }
          setDropTarget(null)
        }}
      >
        {/* Descending into a childless card lands here. Without this the column
            was blank: nothing is selected, so there was no card, no hint and —
            before the padding fix above — not even a visible "Add node" button. */}
        {col.nodes.length === 0 && (
          <div className="px-1 pt-3 pb-2">
            <p className="text-xs font-medium text-muted-foreground">{t.columnEmpty}</p>
            <p className="mt-0.5 text-xs text-muted-foreground/70">{t.columnEmptyHint}</p>
          </div>
        )}
        <InlineAddNode
          parentPath={col.parentPath}
          triggerOpen={
            col.isFocused &&
            pendingAddParentPath !== null &&
            col.parentPath.join(',') === pendingAddParentPath
          }
          onCloseOpen={onClosePendingAdd}
          onEditingChange={onInlineAddingChange}
        />
      </div>
    </div>
  )
}

/** Space above the first card of a column. */
const TOP_GAP = 20
/** Share of the column kept above the selected card, for the cards before it. */
const CONTEXT_ABOVE = 0.2
// Use same default width for focused and unfocused so navigating doesn't cause width jumps.
const DEFAULT_WIDTHS = { focused: 280, unfocused: 280, preview: 260 }
/** Width of a collapsed ancestor column (a labeled rail). */
const RAIL_WIDTH = 40
const MIN_COL_WIDTH = 140
const MAX_COL_WIDTH = 680

function ResizeHandle({
  onMouseDown,
  onDoubleClick,
}: {
  onMouseDown: (e: React.MouseEvent) => void
  onDoubleClick: () => void
}) {
  const t = useT()
  return (
    <div
      // Wider hit area (w-3 = 12px) centered on the right border for easier grabbing.
      // No native title to avoid oversized browser tooltip.
      className="absolute top-0 right-0 h-full w-3 cursor-col-resize z-20 group/handle"
      onMouseDown={onMouseDown}
      onDoubleClick={onDoubleClick}
      aria-label={t.resizeColumn}
    >
      <div className="absolute inset-y-0 right-0 w-0.5 bg-transparent group-hover/handle:bg-primary/50 active:bg-primary/70 transition-colors" />
    </div>
  )
}

/** True on phone-width viewports — drives the one-column, swipe-between layout. */
function useIsNarrow() {
  const [narrow, setNarrow] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width: 640px)').matches
  )
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 640px)')
    const handler = () => setNarrow(mq.matches)
    mq.addEventListener('change', handler)
    return () => mq.removeEventListener('change', handler)
  }, [])
  return narrow
}

export function Columns() {
  const { state, clickNode, navTo } = useApp()
  const isNarrow = useIsNarrow()
  const t = useT()
  const { mindMap, addChildTrigger } = state
  const columns = computeColumns(mindMap)
  const titlePathMap = useMemo(() => buildTitlePathMap(mindMap.root), [mindMap.root])
  const containerRef = useRef<HTMLDivElement>(null)
  const prevTriggerRef = useRef(addChildTrigger)
  const [pendingAddParentPath, setPendingAddParentPath] = useState<string | null>(null)
  const [editingCardId, setEditingCardId] = useState<string | null>(null)
  const [isInlineAdding, setIsInlineAdding] = useState(false)
  const [colWidths, setColWidths] = useState<(number | undefined)[]>([])
  // preview column uses index columns.length
  const getPreviewWidth = () => colWidths[columns.length] ?? DEFAULT_WIDTHS.preview

  const startResize = useCallback(
    (colIdx: number, currentWidth: number) => (e: React.MouseEvent) => {
      e.preventDefault()
      // Use actual rendered width (flex-grow may have expanded the column beyond its logical width)
      const colEl = (e.currentTarget as HTMLElement).parentElement
      const actualWidth = colEl ? colEl.getBoundingClientRect().width : currentWidth
      const startX = e.clientX
      const onMouseMove = (ev: MouseEvent) => {
        const newWidth = Math.max(
          MIN_COL_WIDTH,
          Math.min(MAX_COL_WIDTH, actualWidth + ev.clientX - startX)
        )
        setColWidths((prev) => {
          const next = [...prev]
          next[colIdx] = newWidth
          return next
        })
      }
      const onMouseUp = () => {
        document.removeEventListener('mousemove', onMouseMove)
        document.removeEventListener('mouseup', onMouseUp)
        document.body.style.cursor = ''
        document.body.style.userSelect = ''
      }
      document.body.style.cursor = 'col-resize'
      document.body.style.userSelect = 'none'
      document.addEventListener('mousemove', onMouseMove)
      document.addEventListener('mouseup', onMouseUp)
    },
    []
  )

  const resetColWidth = useCallback((colIdx: number) => {
    setColWidths((prev) => {
      const next = [...prev]
      next[colIdx] = undefined
      return next
    })
  }, [])

  useEffect(() => {
    if (addChildTrigger !== prevTriggerRef.current) {
      prevTriggerRef.current = addChildTrigger
      const focused = columns.find((c) => c.isFocused)
      setPendingAddParentPath(focused ? focused.parentPath.join(',') : '')
    }
  }, [addChildTrigger, columns])

  const stackKey = mindMap.stack.join(',')

  const navAnnouncement = (() => {
    const focused = columns.find((c) => c.isFocused)
    if (!focused) return ''
    const parentTitle = getNodeAtPath(mindMap.root, focused.parentPath).title
    if (focused.nodes.length === 0) return `${t.columnListLabel(parentTitle)}: ${t.columnEmpty}`
    const selected = focused.nodes[focused.selectedIndex]
    if (!selected) return t.columnListLabel(parentTitle)
    return t.columnPosition(selected.title, focused.selectedIndex + 1, focused.nodes.length)
  })()

  // G1: serialize the focused-path so the effect only fires when the focused column actually moves,
  // not on every state update that produces a new array identity.
  const focusKey = `${mindMap.stack.join(',')}:${mindMap.selectedChild}`
  const focusedNodeCount = columns.find((col) => col.isFocused)?.nodes.length ?? 0
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    let frame = 0
    const centerFocusedColumn = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const col = container.querySelector<HTMLElement>('[data-focused="true"]')
        if (!col) return
        const containerRect = container.getBoundingClientRect()
        const colRect = col.getBoundingClientRect()
        const colLeft = colRect.left - containerRect.left + container.scrollLeft
        // Centre the focused column together with the child column beside it,
        // so the children are fully in view too.
        const preview = container.querySelector<HTMLElement>('[data-preview="true"]')
        const groupWidth = col.offsetWidth + (preview?.offsetWidth ?? 0)
        const targetScrollLeft =
          groupWidth <= container.clientWidth
            ? colLeft - (container.clientWidth - groupWidth) / 2
            : colLeft - (container.clientWidth - col.offsetWidth) / 2
        const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
        container.scrollTo({
          left: Math.max(0, targetScrollLeft),
          behavior: reduceMotion ? 'auto' : 'smooth',
        })
      })
    }
    centerFocusedColumn()
    const observer = new ResizeObserver(centerFocusedColumn)
    observer.observe(container)
    const focusedColumn = container.querySelector<HTMLElement>('[data-focused="true"]')
    if (focusedColumn) observer.observe(focusedColumn)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [focusKey, columns.length, focusedNodeCount, colWidths, isNarrow])

  if (mindMap.root.children.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-6 text-muted-foreground px-6">
        <div className="relative anim-pop" style={{ animationDelay: '0ms' }}>
          <div className="absolute inset-0 blur-3xl bg-gradient-to-br from-primary/30 to-fuchsia-500/20 rounded-full" />
          <div className="relative h-20 w-20 rounded-2xl bg-gradient-to-br from-primary to-violet-500 text-primary-foreground flex items-center justify-center shadow-lg shadow-primary/20">
            <svg
              className="h-10 w-10"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="12" cy="5" r="2" />
              <circle cx="5" cy="19" r="2" />
              <circle cx="19" cy="19" r="2" />
              <path d="M12 7v3M12 10l-5 7M12 10l5 7" />
            </svg>
          </div>
        </div>
        <div
          className="flex flex-col items-center gap-2 text-center max-w-md anim-pop"
          style={{ animationDelay: '80ms' }}
        >
          <h2 className="text-xl font-semibold text-foreground tracking-tight">{t.emptyTitle}</h2>
          <p className="text-sm text-muted-foreground">{t.emptySubtitle}</p>
          <p className="hidden sm:block text-sm text-muted-foreground">
            {t.emptyHintBefore} <kbd>N</kbd> {t.emptyHintAfter}
          </p>
        </div>
        <div className="w-full max-w-sm anim-pop" style={{ animationDelay: '160ms' }}>
          <InlineAddNode
            parentPath={[]}
            triggerOpen={pendingAddParentPath === ''}
            onCloseOpen={() => setPendingAddParentPath(null)}
            large
          />
        </div>
        <div
          className="flex flex-col items-center gap-1 anim-pop"
          style={{ animationDelay: '240ms' }}
        >
          <button
            onClick={() => window.dispatchEvent(new CustomEvent('mindmap:open-help'))}
            className="text-xs text-muted-foreground hover:text-foreground underline underline-offset-4 mt-1"
          >
            {t.emptyShowHelp}
          </button>
          <p className="hidden sm:block text-[13px] opacity-60 mt-1">{t.emptyNav}</p>
        </div>
      </div>
    )
  }

  return (
    <div
      ref={containerRef}
      className={cn(
        'flex-1 flex overflow-x-auto overflow-y-hidden gap-0 min-h-0',
        // On phones each column fills the screen; scroll-snap turns the row into a
        // clean swipe-between-columns experience.
        isNarrow && 'snap-x snap-mandatory'
      )}
    >
      {/* Screen readers get no feedback from a purely visual column pan, so
          announce where the cursor landed after each navigation. */}
      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {navAnnouncement}
      </div>
      {/* Desktop edge space lets the first and last focused columns reach center. */}
      {!isNarrow && <div aria-hidden className="w-1/2 shrink-0" />}
      {columns.map((col, colIdx) => {
        // On wide screens, columns more than one level above the focused one
        // collapse into narrow labeled rails: the path stays visible and
        // clickable without pushing the focused column off-centre.
        const collapsed = !isNarrow && colIdx < columns.length - 2
        if (collapsed) {
          const ancestor = col.nodes[col.selectedIndex]
          const color = branchColorForPath([...col.parentPath, col.selectedIndex])
          return (
            <button
              key={colIdx}
              data-testid={`column-${colIdx}`}
              onClick={() => navTo([...col.parentPath, col.selectedIndex])}
              title={t.goToLevel(ancestor?.title ?? '')}
              aria-label={t.goToLevel(ancestor?.title ?? '')}
              className="group/rail relative flex shrink-0 flex-col items-center gap-2 border-r border-border/60 bg-background py-3 text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
              style={{ width: RAIL_WIDTH }}
            >
              <span
                aria-hidden
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ background: color ?? 'hsl(var(--primary))' }}
              />
              <span className="min-h-0 truncate text-xs font-medium [writing-mode:vertical-rl]">
                {ancestor?.title}
              </span>
            </button>
          )
        }
        return (
          <div
            key={colIdx}
            data-testid={`column-${colIdx}`}
            data-focused={col.isFocused ? 'true' : undefined}
            style={{
              width: isNarrow
                ? '100vw'
                : (colWidths[colIdx] ??
                  // Cap the focused column to the viewport so a tablet narrower
                  // than MAX_COL_WIDTH (e.g. iPad in portrait, ~656–768px) never
                  // pushes the card's right-edge controls (add-child "+", delete)
                  // off-screen. Desktop (≥680px) is unaffected.
                  (col.isFocused ? `min(${MAX_COL_WIDTH}px, 100vw)` : DEFAULT_WIDTHS.unfocused)),
              flexShrink: 0,
            }}
            className={cn(
              // `width` is deliberately NOT transitioned. The focused column is
              // 400px wider than the others, so animating that change reflowed and
              // re-wrapped every card in two columns *while* the container was
              // panning — and, worse, the pan measured its target mid-transition
              // and left the focused column ~400px off-centre with the selected
              // card clipped by the viewport edge. Snapping the width means layout
              // is settled before the pan measures anything; the pan alone carries
              // the motion. The entrance fade also drops `slide-in-from-right`:
              // the pan already conveys the direction.
              'relative flex flex-col min-h-0 border-r border-border/60 animate-in fade-in-0 duration-200 transition-[background-color,border-color,box-shadow] ease-out motion-reduce:transition-none motion-reduce:animate-none',
              isNarrow && 'snap-start',
              col.isFocused
                ? 'bg-muted/50 border-l-2 border-l-primary/40 shadow-[inset_2px_0_12px_hsl(var(--primary)/0.04)]'
                : 'bg-background'
            )}
          >
            {/* Phone-only column header: shows which node's children this column
              lists (the desktop layout conveys this with side-by-side columns +
              breadcrumb, both absent on a one-column phone) and gives a Back
              affordance to step up a level — otherwise the only way up is an
              undiscoverable horizontal swipe. */}
            {isNarrow &&
              (() => {
                const parentTitle = getNodeAtPath(mindMap.root, col.parentPath).title
                return (
                  <div className="flex items-center gap-1 h-12 shrink-0 border-b border-border/60 bg-muted/30 px-2">
                    {colIdx > 0 ? (
                      <button
                        aria-label={t.backToParent(parentTitle)}
                        onClick={() => navTo(col.parentPath)}
                        className="touch-target h-9 w-9 -ml-0.5 flex items-center justify-center rounded-lg text-primary hover:bg-primary/10 active:bg-primary/20 transition-colors shrink-0"
                      >
                        <ChevronLeft className="h-5 w-5" />
                      </button>
                    ) : (
                      <div className="h-9 w-9 flex items-center justify-center shrink-0">
                        <Layers className="h-4 w-4 text-muted-foreground/50" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1 leading-none">
                      <div className="text-[10px] uppercase tracking-wide text-muted-foreground/50 mb-0.5">
                        {colIdx === 0 ? t.columnTopLevel : t.columnChildrenOf}
                      </div>
                      <div className="truncate text-sm font-semibold text-foreground">
                        {parentTitle}
                      </div>
                    </div>
                    <span className="ml-1 shrink-0 text-[11px] tabular-nums text-muted-foreground/60">
                      {colIdx + 1}/{columns.length}
                    </span>
                  </div>
                )
              })()}
            {/* Column resize is a mouse-only affordance — hide it on phones. */}
            {!isNarrow && (
              <ResizeHandle
                onMouseDown={startResize(
                  colIdx,
                  colWidths[colIdx] ?? (col.isFocused ? MAX_COL_WIDTH : DEFAULT_WIDTHS.unfocused)
                )}
                onDoubleClick={() => resetColWidth(colIdx)}
              />
            )}
            <VirtualColumnBody
              col={col}
              columnLabel={t.columnListLabel(getNodeAtPath(mindMap.root, col.parentPath).title)}
              alignmentKey={stackKey}
              editingCardId={editingCardId}
              onEditingChange={setEditingCardId}
              isInlineAdding={isInlineAdding}
              onInlineAddingChange={
                col.isFocused ? (adding) => setIsInlineAdding(adding) : undefined
              }
              pendingAddParentPath={pendingAddParentPath}
              onClosePendingAdd={() => setPendingAddParentPath(null)}
              titlePathMap={titlePathMap}
            />
          </div>
        )
      })}
      {/* Preview column — omitted on phones, where it would eat a whole screen. */}
      {!isNarrow &&
        (() => {
          const fc = columns[columns.length - 1]
          if (!fc) return null
          const sel = fc.nodes[fc.selectedIndex]
          if (!sel || sel.children.length === 0) return null
          return (
            <div
              data-preview="true"
              className="relative flex flex-shrink-0 flex-col border-r border-border/60 bg-background"
              style={{ width: getPreviewWidth() }}
            >
              <div className="flex h-9 shrink-0 items-center gap-1.5 border-b border-border/40 px-3 text-[11px] text-muted-foreground">
                <ChevronRight className="h-3 w-3 shrink-0" />
                <span className="truncate">{t.childrenOf(sel.title, sel.children.length)}</span>
              </div>
              <ResizeHandle
                onMouseDown={startResize(columns.length, getPreviewWidth())}
                onDoubleClick={() => resetColWidth(columns.length)}
              />
              <ScrollArea className="min-h-0 flex-1">
                <div className="px-2.5 py-3">
                  {sel.children.slice(0, 30).map((child, previewIdx) => (
                    <button
                      key={child.id}
                      onClick={() => clickNode([...fc.parentPath, fc.selectedIndex], previewIdx)}
                      className="mb-1.5 flex w-full items-start gap-2 rounded-lg border border-border/40 bg-card/40 px-3 py-2 text-left transition-colors hover:border-border/60 hover:bg-card/80"
                    >
                      <span className="min-w-0 flex-1 text-xs text-foreground/80 line-clamp-2">
                        {child.title}
                      </span>
                      {child.children.length > 0 && (
                        <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">
                          {child.children.length}
                        </span>
                      )}
                    </button>
                  ))}
                  {sel.children.length > 30 && (
                    <p className="text-xs text-muted-foreground text-center py-1">
                      {t.moreCards(sel.children.length - 30)}
                    </p>
                  )}
                </div>
              </ScrollArea>
            </div>
          )
        })()}
      {!isNarrow && <div aria-hidden className="w-1/2 shrink-0" />}
    </div>
  )
}

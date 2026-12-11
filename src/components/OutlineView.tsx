/**
 * Outline view: the whole map as an indented list, for reading it top to
 * bottom and for typing a map quickly. Selection is the app's own cursor
 * (stack + selectedChild), so switching back to columns or the graph lands on
 * the same card.
 *
 * Keys (tree focused): ↑/↓ move, → expand or enter, ← collapse or go to the
 * parent, Enter/F2 edit the title, N new card below. While editing: Enter
 * saves and starts a new card below, Tab / Shift+Tab indent / outdent, Esc
 * stops, Backspace on an empty new card drops it.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronRight, Plus } from 'lucide-react'
import { useApp } from '@/state/useApp'
import { useUiStore } from '@/state/uiStore'
import { useT } from '@/lib/useTranslation'
import { findNodeAtPath } from '@/models/MindMap'
import type { Node } from '@/models/Node'
import { branchColorForPath } from '@/lib/branchColors'
import { notePreview } from '@/lib/cardLinks'
import { cn } from '@/lib/utils'

/** Levels shown expanded until the user collapses them. */
const DEFAULT_OPEN_DEPTH = 3

/** Typing the title of an existing card. */
interface NodeEdit {
  session: number
  kind: 'node'
  path: number[]
  draft: string
}
/** Typing a card that does not exist yet; it is added at `index` of `parentPath` on Enter. */
interface NewEdit {
  session: number
  kind: 'new'
  parentPath: number[]
  index: number
  draft: string
}
type Editing = NodeEdit | NewEdit
type EditStart = Omit<NodeEdit, 'session'> | Omit<NewEdit, 'session'>

type Row =
  | { kind: 'node'; node: Node; path: number[]; depth: number; open: boolean }
  | { kind: 'new'; depth: number }

const samePath = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((v, i) => v === b[i])
const isPrefix = (prefix: readonly number[], path: readonly number[]) =>
  prefix.length <= path.length && prefix.every((v, i) => v === path[i])

export function OutlineView() {
  const { state, navTo, renameRoot, saveNodeAtPath, addNodeAtPath, reorderNode, moveNode } =
    useApp()
  const showHelp = useUiStore((s) => s.showHelp)
  const showOnboarding = useUiStore((s) => s.showOnboarding)
  const t = useT()
  const { mindMap } = state
  const root = mindMap.root

  // Expanded/collapsed choices by node id; unset means "open near the top".
  const [toggled, setToggled] = useState<Record<string, boolean>>({})
  const [editing, setEditing] = useState<Editing | null>(null)
  const [rootDraft, setRootDraft] = useState<string | null>(null)
  const sessionRef = useRef(0)
  const treeRef = useRef<HTMLDivElement>(null)

  // The app's cursor as a path; null when the map has no cards.
  const selectedPath = useMemo(() => {
    const node = findNodeAtPath(root, mindMap.stack)
    if (!node) return null
    if (node.children.length > 0) return [...mindMap.stack, mindMap.selectedChild]
    return mindMap.stack.length > 0 ? mindMap.stack : null
  }, [root, mindMap.stack, mindMap.selectedChild])
  const selKey = selectedPath?.join(',') ?? ''

  const isOpen = (node: Node, depth: number) => toggled[node.id] ?? depth < DEFAULT_OPEN_DEPTH

  const rows = useMemo(() => {
    const out: Row[] = []
    const pending = editing?.kind === 'new' ? editing : null
    const visit = (parent: Node, parentPath: number[], depth: number) => {
      const here = pending && samePath(pending.parentPath, parentPath)
      parent.children.forEach((child, i) => {
        if (here && pending.index === i) out.push({ kind: 'new', depth })
        const path = [...parentPath, i]
        // Ancestors of the selection and of a new card being typed stay open.
        const open =
          isOpen(child, depth) ||
          (pending !== null && isPrefix(path, pending.parentPath)) ||
          (selectedPath !== null &&
            path.length < selectedPath.length &&
            isPrefix(path, selectedPath))
        out.push({ kind: 'node', node: child, path, depth, open })
        if (open) visit(child, path, depth + 1)
      })
      if (here && pending.index >= parent.children.length) out.push({ kind: 'new', depth })
    }
    visit(root, [], 0)
    return out
    // isOpen reads `toggled`, listed instead of the function.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root, toggled, editing, selectedPath])

  const nodeRows = rows.filter((r): r is Extract<Row, { kind: 'node' }> => r.kind === 'node')

  // Keep the selected row on screen as it moves.
  useEffect(() => {
    if (!selKey) return
    document.querySelector(`[data-outline-path="${selKey}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [selKey])

  const setOpen = (node: Node, open: boolean) => setToggled((m) => ({ ...m, [node.id]: open }))

  const focusTree = () => requestAnimationFrame(() => treeRef.current?.focus())

  const startEdit = (next: EditStart) => {
    sessionRef.current += 1
    setEditing({ ...next, session: sessionRef.current })
  }
  const stopEdit = () => {
    sessionRef.current += 1
    setEditing(null)
    focusTree()
  }

  // ── editing actions ────────────────────────────────────────────────────────

  /** Save the title being typed into an existing card (unchanged or empty: kept). */
  const saveTitle = (ed: NodeEdit) => {
    const node = findNodeAtPath(root, ed.path)
    const title = ed.draft.trim()
    if (node && title && title !== node.title)
      saveNodeAtPath(ed.path, title, node.note, node.attachments)
  }

  /** Add the new card being typed; returns its path, or null when it was empty. */
  const addNew = (ed: NewEdit): number[] | null => {
    const title = ed.draft.trim()
    if (!title) return null
    const parent = findNodeAtPath(root, ed.parentPath)
    if (!parent) return null
    const end = parent.children.length
    addNodeAtPath(ed.parentPath, title)
    const index = Math.min(ed.index, end)
    if (index < end) reorderNode(ed.parentPath, end, index)
    const path = [...ed.parentPath, index]
    navTo(path)
    return path
  }

  const commit = (ed: Editing, then: 'stop' | 'next') => {
    if (ed.kind === 'node') {
      saveTitle(ed)
      if (then === 'next') {
        const index = (ed.path.at(-1) ?? 0) + 1
        startEdit({ kind: 'new', parentPath: ed.path.slice(0, -1), index, draft: '' })
        return
      }
    } else {
      const path = addNew(ed)
      if (path && then === 'next') {
        startEdit({
          kind: 'new',
          parentPath: ed.parentPath,
          index: (path.at(-1) ?? 0) + 1,
          draft: '',
        })
        return
      }
    }
    stopEdit()
  }

  /** Tab: make the card the last child of the card above it. */
  const indent = (ed: Editing) => {
    if (ed.kind === 'node') {
      const i = ed.path.at(-1) ?? 0
      const parentPath = ed.path.slice(0, -1)
      const prev = findNodeAtPath(root, [...parentPath, i - 1])
      if (i === 0 || !prev) return
      saveTitle(ed)
      moveNode(parentPath, i, [...parentPath, i - 1], prev.children.length)
      const path = [...parentPath, i - 1, prev.children.length]
      setOpen(prev, true)
      navTo(path)
      setEditing({ ...ed, path })
    } else {
      const prev = findNodeAtPath(root, [...ed.parentPath, ed.index - 1])
      if (ed.index === 0 || !prev) return
      setOpen(prev, true)
      setEditing({
        ...ed,
        parentPath: [...ed.parentPath, ed.index - 1],
        index: prev.children.length,
      })
    }
  }

  /** Shift+Tab: move the card out to sit right after its parent. */
  const outdent = (ed: Editing) => {
    const parentPath = ed.kind === 'node' ? ed.path.slice(0, -1) : ed.parentPath
    if (parentPath.length === 0) return
    const grand = parentPath.slice(0, -1)
    const at = (parentPath.at(-1) ?? 0) + 1
    if (ed.kind === 'node') {
      saveTitle(ed)
      moveNode(parentPath, ed.path.at(-1) ?? 0, grand, at)
      const path = [...grand, at]
      navTo(path)
      setEditing({ ...ed, path })
    } else {
      setEditing({ ...ed, parentPath: grand, index: at })
    }
  }

  const onEditKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, ed: Editing) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      commit(ed, 'next')
    } else if (e.key === 'Tab') {
      e.preventDefault()
      if (e.shiftKey) outdent(ed)
      else indent(ed)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      stopEdit()
    } else if (e.key === 'Backspace' && ed.kind === 'new' && ed.draft === '') {
      e.preventDefault()
      stopEdit()
    }
  }

  // ── keyboard (tree focused, not editing) ───────────────────────────────────

  const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => undefined)
  useEffect(() => {
    keyHandlerRef.current = (e: KeyboardEvent) => {
      if (editing || rootDraft !== null) return
      if (state.mode !== 'normal' || showHelp || showOnboarding) return
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const target = e.target as HTMLElement | null
      if (target) {
        if (target.isContentEditable) return
        if (
          target.closest('input, textarea, select, button, a, [role="menuitem"], [role="dialog"]')
        )
          return
      }
      const idx = nodeRows.findIndex((r) => r.path.join(',') === selKey)
      const row = nodeRows[idx]
      const go = (r: (typeof nodeRows)[number] | undefined) => {
        if (r) navTo(r.path)
      }
      switch (e.key) {
        case 'ArrowDown':
        case 'j':
          go(idx < 0 ? nodeRows[0] : nodeRows[idx + 1])
          break
        case 'ArrowUp':
        case 'k':
          go(idx < 0 ? nodeRows[0] : nodeRows[idx - 1])
          break
        case 'ArrowRight':
        case 'l':
          if (!row || row.node.children.length === 0) return
          if (!row.open) setOpen(row.node, true)
          else navTo([...row.path, 0])
          break
        case 'ArrowLeft':
        case 'h':
          if (!row) return
          if (row.open && row.node.children.length > 0) setOpen(row.node, false)
          else if (row.path.length > 1) navTo(row.path.slice(0, -1))
          else return
          break
        case 'Enter':
        case 'F2':
          if (row) startEdit({ kind: 'node', path: row.path, draft: row.node.title })
          else startEdit({ kind: 'new', parentPath: [], index: root.children.length, draft: '' })
          break
        case 'n':
        case 'N':
          if (row)
            startEdit({
              kind: 'new',
              parentPath: row.path.slice(0, -1),
              index: (row.path.at(-1) ?? 0) + 1,
              draft: '',
            })
          else startEdit({ kind: 'new', parentPath: [], index: root.children.length, draft: '' })
          break
        default:
          return
      }
      // Handled here: keep the column view's shortcuts for these keys from running.
      e.preventDefault()
      e.stopPropagation()
    }
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyHandlerRef.current(e)
    window.addEventListener('keydown', onKey, { capture: true })
    return () => window.removeEventListener('keydown', onKey, { capture: true })
  }, [])

  // ── render ─────────────────────────────────────────────────────────────────

  const editInput = (ed: Editing, placeholder: string) => (
    <input
      key={ed.session}
      autoFocus
      value={ed.draft}
      placeholder={placeholder}
      aria-label={placeholder}
      onChange={(e) => setEditing({ ...ed, draft: e.target.value })}
      onKeyDown={(e) => onEditKeyDown(e, ed)}
      onBlur={() => {
        // A newer edit session (Enter, Tab) has already taken over.
        if (sessionRef.current !== ed.session) return
        commit(ed, 'stop')
      }}
      className="min-w-0 flex-1 rounded border border-primary/50 bg-background px-1.5 py-0.5 text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/40"
    />
  )

  const rootNote = notePreview(root.note)

  return (
    <div className="flex-1 overflow-y-auto bg-background">
      <div className="mx-auto max-w-3xl px-4 py-6 sm:px-8">
        {/* map title — double-click to rename */}
        <div className="mb-4 border-b border-border/60 pb-3">
          {rootDraft !== null ? (
            <input
              autoFocus
              value={rootDraft}
              onChange={(e) => setRootDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  renameRoot(rootDraft)
                  setRootDraft(null)
                  focusTree()
                } else if (e.key === 'Escape') {
                  setRootDraft(null)
                  focusTree()
                }
              }}
              onBlur={() => {
                renameRoot(rootDraft)
                setRootDraft(null)
              }}
              aria-label={t.renameRootAria}
              className="w-full rounded border border-primary/50 bg-background px-2 py-1 text-xl font-semibold outline-none focus:ring-2 focus:ring-primary/40"
            />
          ) : (
            <h2
              className="cursor-text text-xl font-semibold tracking-tight text-foreground"
              onDoubleClick={() => setRootDraft(root.title)}
              title={t.renameRootAria}
            >
              {root.title || t.outlineUntitled}
            </h2>
          )}
          {rootNote && <p className="mt-1 text-sm text-muted-foreground">{rootNote}</p>}
        </div>

        <div
          ref={treeRef}
          role="tree"
          aria-label={t.outlineAria}
          tabIndex={0}
          className="outline-none"
        >
          {rows.map((r) => {
            if (r.kind === 'new' && editing?.kind === 'new') {
              return (
                <div
                  key="new"
                  className="flex items-center gap-2 py-1 pr-2"
                  style={{ paddingLeft: r.depth * 22 + 22 }}
                >
                  {editInput(editing, t.graphAddChildPlaceholder)}
                </div>
              )
            }
            if (r.kind !== 'node') return null
            const key = r.path.join(',')
            const selected = key === selKey
            const color = branchColorForPath(r.path)
            const ed = editing?.kind === 'node' && samePath(editing.path, r.path) ? editing : null
            const snippet = ed ? '' : notePreview(r.node.note)
            return (
              <div
                key={r.node.id}
                role="treeitem"
                aria-selected={selected}
                aria-expanded={r.node.children.length > 0 ? r.open : undefined}
                aria-level={r.depth + 1}
                data-outline-path={key}
                onClick={() => {
                  navTo(r.path)
                  if (!editing) treeRef.current?.focus()
                }}
                onDoubleClick={() => startEdit({ kind: 'node', path: r.path, draft: r.node.title })}
                className={cn(
                  'group relative flex min-h-8 cursor-default items-center gap-1.5 rounded-md py-1 pr-2 transition-colors',
                  selected ? 'bg-primary/10 ring-1 ring-primary/30' : 'hover:bg-muted/50'
                )}
                style={{ paddingLeft: r.depth * 22 }}
              >
                {/* indentation guides */}
                {Array.from({ length: r.depth }, (_, d) => (
                  <span
                    key={d}
                    aria-hidden
                    className="absolute inset-y-0 w-px bg-border/60"
                    style={{ left: d * 22 + 10 }}
                  />
                ))}
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={(e) => {
                    e.stopPropagation()
                    if (r.node.children.length > 0) setOpen(r.node, !r.open)
                  }}
                  aria-label={r.open ? t.outlineCollapse : t.outlineExpand}
                  className={cn(
                    'flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground',
                    r.node.children.length === 0 && 'invisible'
                  )}
                >
                  <ChevronRight
                    className={cn('h-3.5 w-3.5 transition-transform', r.open && 'rotate-90')}
                  />
                </button>
                <span
                  aria-hidden
                  className="h-4 w-1 shrink-0 rounded-full"
                  style={{ background: color ?? 'transparent' }}
                />
                {ed ? (
                  editInput(ed, t.graphRenamePlaceholder)
                ) : (
                  <span className="flex min-w-0 flex-1 items-baseline gap-2">
                    <span
                      className={cn(
                        'shrink-0 truncate text-sm',
                        r.depth === 0 ? 'font-semibold text-foreground' : 'text-foreground/90',
                        'max-w-[60%]'
                      )}
                    >
                      {r.node.title || t.outlineUntitled}
                    </span>
                    {snippet && (
                      <span className="min-w-0 truncate text-xs text-muted-foreground/70">
                        {snippet}
                      </span>
                    )}
                  </span>
                )}
                {!ed && r.node.children.length > 0 && (
                  <span className="ml-auto shrink-0 rounded bg-muted px-1.5 text-[10px] font-medium text-muted-foreground">
                    {r.node.children.length}
                  </span>
                )}
              </div>
            )
          })}

          {root.children.length === 0 && editing?.kind !== 'new' && (
            <div className="py-10 text-center">
              <p className="text-sm text-muted-foreground">{t.outlineEmpty}</p>
              <button
                type="button"
                onClick={() => startEdit({ kind: 'new', parentPath: [], index: 0, draft: '' })}
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-dashed border-border px-3 py-1.5 text-sm text-muted-foreground hover:border-primary/50 hover:text-foreground"
              >
                <Plus className="h-3.5 w-3.5" />
                {t.outlineAddFirst}
              </button>
            </div>
          )}
        </div>

        <p className="mt-6 text-[11px] text-muted-foreground/70">{t.outlineHint}</p>
      </div>
    </div>
  )
}

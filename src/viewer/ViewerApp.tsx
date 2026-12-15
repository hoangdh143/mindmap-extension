import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronsDownUp,
  ChevronsUpDown,
  Maximize,
  Moon,
  Search,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { findPathByTitle, getPathTitles } from '@/models/MindMap'
import { searchNode, type Node } from '@/models/Node'
import { branchColor, branchColorForPath } from '@/lib/branchColors'
import { useT } from '@/lib/useTranslation'
import { cn } from '@/lib/utils'
import {
  CARD_H,
  foldableKeys,
  layoutCards,
  pathKey,
  revealPath,
  type PlacedCard,
} from '@/lib/viewerLayout'
import { CardPanel } from './CardPanel'
import { usePanZoom } from './usePanZoom'

const MAX_CARD_W = 280
/** Maps with more cards than this open showing only their first two levels. */
const FOLD_ABOVE = 60
const MAX_RESULTS = 50

const countCards = (n: Node): number => n.children.reduce((sum, c) => sum + countCards(c), 1)
const hasDetails = (n: Node): boolean => n.note.trim() !== '' || n.attachments.length > 0

/** Card widths from their titles, in the fonts the cards use. */
function createWidthOf(): (node: Node, isRoot: boolean) => number {
  const ctx = document.createElement('canvas').getContext('2d')
  const family = getComputedStyle(document.body).fontFamily
  return (node, isRoot) => {
    if (!ctx) return MAX_CARD_W
    ctx.font = isRoot ? `600 15px ${family}` : `500 13px ${family}`
    // Padding, border and some slack (the page's font features draw a little
    // wider than the canvas), plus room for the note mark and the fold button.
    const extra = 36 + (hasDetails(node) ? 12 : 0) + (node.children.length ? 30 : 0)
    return Math.min(MAX_CARD_W, Math.ceil(ctx.measureText(node.title || 'Untitled').width) + extra)
  }
}

/** The exported map: pan, zoom, fold branches, search, and read any card. */
export function ViewerApp({ root }: { root: Node }) {
  const t = useT()
  const [widthOf] = useState(createWidthOf)
  const [folded, setFolded] = useState<ReadonlySet<string>>(() =>
    countCards(root) > FOLD_ABOVE ? foldableKeys(root, 1) : new Set<string>()
  )
  const [selected, setSelected] = useState<number[] | null>(null)
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const canvasRef = useRef<HTMLDivElement>(null)
  const { view, animate, fit, zoomBy, show } = usePanZoom(canvasRef)

  const layout = useMemo(() => layoutCards(root, folded, widthOf), [root, folded, widthOf])
  const byKey = useMemo(() => new Map(layout.cards.map((c) => [c.key, c])), [layout])
  const selectedKey = selected && pathKey(selected)

  // What to bring into view once it is laid out: one card, or the whole map
  // (null). Each request is a new object and is answered once, so folding a
  // branch by hand afterwards leaves the view alone.
  const [target, setTarget] = useState<{ key: string | null }>({ key: null })
  const answered = useRef<object | null>(null)
  useEffect(() => {
    if (answered.current === target) return
    const frame = requestAnimationFrame(() => {
      answered.current = target
      const card = target.key === null ? null : byKey.get(target.key)
      if (card) show(card)
      else fit(layout.bounds)
    })
    return () => cancelAnimationFrame(frame)
  }, [target, layout, byKey, fit, show])

  /** Select a card, unfolding the branches above it, and bring it into view. */
  const goTo = useCallback((path: number[]) => {
    setTarget({ key: pathKey(path) })
    setFolded((f) => revealPath(f, path))
    setSelected(path)
  }, [])

  const foldTo = (keys: Set<string>) => {
    setTarget({ key: null })
    setFolded(keys)
    setSelected(null)
  }

  const toggleFold = (key: string) =>
    setFolded((f) => {
      const next = new Set(f)
      if (!next.delete(key)) next.add(key)
      return next
    })

  const results = useMemo(
    () => (query.trim() ? searchNode(root, query).slice(0, MAX_RESULTS) : []),
    [root, query]
  )

  const followLink = (term: string) => {
    const isRoot = term.trim().toLowerCase() === root.title.trim().toLowerCase()
    const path = isRoot ? [] : findPathByTitle(root, term)
    if (path) goTo(path)
  }

  // Arrow keys walk the map, / searches, Esc closes the card.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLVideoElement) return
      if (document.querySelector('[role="dialog"]')) return // a picture is open
      if (e.key === '/') {
        e.preventDefault()
        searchRef.current?.focus()
        return
      }
      if (e.key === 'Escape') {
        setSelected(null)
        return
      }
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return
      e.preventDefault()
      if (!selected) {
        goTo([])
        return
      }
      const parent = selected.slice(0, -1)
      const index = selected.at(-1) ?? 0
      const next =
        e.key === 'ArrowLeft'
          ? parent
          : e.key === 'ArrowRight'
            ? [...selected, 0]
            : [...parent, e.key === 'ArrowUp' ? index - 1 : index + 1]
      // The root has no siblings, and not every card has a neighbor that way.
      if (!selected.length && e.key !== 'ArrowRight') return
      if (hasCardAt(root, next)) goTo(next)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [root, selected, goTo])

  const controls = [
    { label: t.viewerExpandAll, icon: ChevronsUpDown, run: () => foldTo(new Set()) },
    { label: t.viewerCollapseAll, icon: ChevronsDownUp, run: () => foldTo(foldableKeys(root, 1)) },
    { label: t.graphZoomIn, icon: ZoomIn, run: () => zoomBy(1.3) },
    { label: t.graphZoomOut, icon: ZoomOut, run: () => zoomBy(1 / 1.3) },
    { label: t.graphFitScreen, icon: Maximize, run: () => fit(layout.bounds) },
    {
      label: t.paletteToggleDark,
      icon: Moon,
      run: () => document.documentElement.classList.toggle('dark'),
    },
  ]

  return (
    <div className="flex h-full flex-col">
      <header className="relative z-20 flex flex-wrap items-center gap-2 border-b border-border bg-card px-3 py-2">
        <h1 className="min-w-0 flex-1 truncate text-sm font-semibold">
          {root.title || t.outlineUntitled}
        </h1>
        <div className="relative w-64 max-sm:order-last max-sm:w-full">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              const first = results[0]
              if (e.key === 'Enter' && first) goTo(first.path)
              else if (e.key !== 'Escape') return
              setQuery('')
              e.currentTarget.blur()
            }}
            placeholder={t.searchPlaceholderLong}
            aria-label={t.searchLabel}
            className="h-8 w-full rounded-md border border-input bg-background pl-8 pr-2 text-sm"
          />
          {query.trim() && (
            <ul className="absolute right-0 top-full mt-1 max-h-80 w-80 max-w-full overflow-y-auto rounded-lg border border-border bg-popover py-1 shadow-lg sm:max-w-none">
              {results.length === 0 && (
                <li className="px-3 py-1.5 text-sm text-muted-foreground">{t.searchNoMatches}</li>
              )}
              {results.map((r) => (
                <li key={pathKey(r.path)}>
                  <button
                    type="button"
                    onClick={() => {
                      goTo(r.path)
                      setQuery('')
                    }}
                    className="block w-full cursor-pointer px-3 py-1.5 text-left hover:bg-muted"
                  >
                    <span className="block truncate text-sm">{r.title || t.outlineUntitled}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {getPathTitles(root, r.path).slice(0, -1).join(' › ')}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex items-center">
          {controls.map(({ label, icon: Icon, run }) => (
            <button
              key={label}
              type="button"
              onClick={run}
              title={label}
              aria-label={label}
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <Icon className="h-4 w-4" />
            </button>
          ))}
        </div>
      </header>

      <div className="flex min-h-0 flex-1 max-md:flex-col">
        <div
          ref={canvasRef}
          className="relative min-h-0 min-w-0 flex-1 cursor-grab touch-none select-none overflow-hidden active:cursor-grabbing"
        >
          <div
            className={cn(
              'absolute left-0 top-0 origin-top-left',
              animate && 'transition-transform duration-200'
            )}
            style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}
          >
            <svg
              className="pointer-events-none absolute left-0 top-0 h-px w-px overflow-visible"
              aria-hidden
            >
              {layout.links.map((l) => (
                <path
                  key={l.key}
                  d={l.d}
                  fill="none"
                  stroke={branchColor(l.branch)}
                  strokeOpacity={0.55}
                  strokeWidth={1.5}
                />
              ))}
            </svg>
            {layout.cards.map((c) => (
              <MapCard
                key={c.key}
                card={c}
                selected={c.key === selectedKey}
                onSelect={() => goTo(c.path)}
                onToggle={() => toggleFold(c.key)}
              />
            ))}
          </div>
        </div>
        {selected && (
          <CardPanel
            key={selectedKey}
            root={root}
            path={selected}
            onGoTo={goTo}
            onCardLink={followLink}
            onClose={() => setSelected(null)}
          />
        )}
      </div>
    </div>
  )
}

function hasCardAt(root: Node, path: number[]): boolean {
  let node: Node | undefined = root
  for (const i of path) node = node?.children[i]
  return node !== undefined
}

function MapCard({
  card: { node, path, x, y, width, folded },
  selected,
  onSelect,
  onToggle,
}: {
  card: PlacedCard
  selected: boolean
  onSelect: () => void
  onToggle: () => void
}) {
  const t = useT()
  const title = node.title || t.outlineUntitled
  return (
    <div
      className={cn(
        'absolute flex items-center rounded-lg border bg-card shadow-sm',
        path.length ? 'text-[13px] font-medium' : 'text-[15px] font-semibold',
        selected && 'ring-2 ring-ring'
      )}
      style={{
        left: x,
        top: y - CARD_H / 2,
        width,
        height: CARD_H,
        borderColor: branchColorForPath(path) ?? 'hsl(var(--primary))',
      }}
    >
      <button
        type="button"
        onClick={onSelect}
        title={title}
        aria-pressed={selected}
        className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 px-3 text-left"
      >
        <span className="truncate">{title}</span>
        {hasDetails(node) && (
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-muted-foreground/50" aria-hidden />
        )}
      </button>
      {node.children.length > 0 && (
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={!folded}
          aria-label={`${folded ? t.outlineExpand : t.outlineCollapse}: ${title}`}
          className="mr-1 flex h-6 min-w-6 shrink-0 cursor-pointer items-center justify-center rounded-md px-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          {folded ? `+${node.children.length}` : '−'}
        </button>
      )}
    </div>
  )
}

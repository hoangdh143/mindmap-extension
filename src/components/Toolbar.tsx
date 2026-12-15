import { useRef, useEffect, useState, useMemo } from 'react'
import { toast } from 'sonner'
import { useNavigate } from 'react-router-dom'
import { useApp } from '@/state/useApp'
import { useUiStore, type ViewMode } from '@/state/uiStore'
import { useSyncStore } from '@/state/syncStore'
import { currentNode, findNodeAtPath, findPathById, getPathTitles } from '@/models/MindMap'
import { countDueForReview, countScheduledForReview, searchNode } from '@/models/Node'
import { searchAllMaps, type FolderSearchHit } from '@/lib/localFolder'
import { downloadHtml, downloadMarkdown, downloadPng, printMap } from '@/lib/exportMap'
import { useT } from '@/lib/useTranslation'
import type { T } from '@/lib/i18n'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  Search,
  Settings,
  BookOpen,
  Bookmark,
  ChevronRight,
  ChevronLeft,
  Network,
  X,
  Trash2,
  FileUp,
  FileDown,
  FileText,
  Globe,
  Image as ImageIcon,
  Printer,
  LayoutGrid,
  Columns3,
  ListTree,
  MoreHorizontal,
  Undo2,
  Redo2,
  Command,
  HelpCircle,
  Sparkles,
  Check,
} from 'lucide-react'
import { isMac, MOD } from '@/lib/platform'
import { cn, errorName } from '@/lib/utils'

/** A tooltip label with its keyboard shortcut. */
function Hint({ label, keys }: { label: string; keys?: string | undefined }) {
  return (
    <span className="flex items-center gap-2">
      {label}
      {keys && (
        <kbd className="rounded border border-border/60 bg-muted px-1 font-mono text-[10px] text-muted-foreground">
          {keys}
        </kbd>
      )}
    </span>
  )
}

function formatRelativeTime(ms: number, t: T): string {
  const seconds = Math.floor((Date.now() - ms) / 1000)
  if (seconds < 10) return t.justNow
  if (seconds < 60) return t.secondsAgo(seconds)
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return t.minutesAgo(minutes)
  return t.hoursAgo(Math.floor(minutes / 60))
}

/** Close a popover when the user clicks outside it or presses Escape. */
function useDismiss(open: boolean, ref: React.RefObject<HTMLElement | null>, close: () => void) {
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, ref, close])
}

function MenuItem({
  icon: Icon,
  label,
  hint,
  onClick,
  disabled,
}: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  hint?: string | undefined
  onClick: () => void
  disabled?: boolean
}) {
  return (
    <button
      role="menuitem"
      onClick={onClick}
      disabled={disabled}
      className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-sm transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-40"
    >
      <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      <span className="flex-1">{label}</span>
      {hint && <span className="font-mono text-[10px] text-muted-foreground">{hint}</span>}
    </button>
  )
}

const VIEWS: { mode: ViewMode; icon: React.ComponentType<{ className?: string }> }[] = [
  { mode: 'columns', icon: Columns3 },
  { mode: 'outline', icon: ListTree },
  { mode: 'graph', icon: Network },
]

interface ToolbarProps {
  onHelpClick?: () => void
  onCommandPalette?: () => void
}

export function Toolbar({ onHelpClick, onCommandPalette }: ToolbarProps) {
  const {
    state,
    startReview,
    startSearch,
    cancelInput,
    importFile,
    exportFile,
    openSettings,
    navRoot,
    navTo,
    renameRoot,
    setInput,
    removeBookmark,
    goToBookmark,
    goToCard,
    undo,
    redo,
  } = useApp()
  const t = useT()
  const navigate = useNavigate()
  const { viewMode, setViewMode } = useUiStore()
  const { savedAt, savedBy } = useSyncStore()
  const { mindMap, mode, inputText } = state
  const node = currentNode(mindMap)
  const sel = node.children[mindMap.selectedChild]
  const dueCount = countDueForReview(mindMap.root)
  const upcomingCount = countScheduledForReview(mindMap.root) - dueCount
  const viewLabel: Record<ViewMode, string> = {
    columns: t.viewColumns,
    outline: t.viewOutline,
    graph: t.viewGraph,
  }

  const fileInputRef = useRef<HTMLInputElement>(null)
  const searchRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const moreMenuRef = useRef<HTMLDivElement>(null)
  const bookmarkMenuRef = useRef<HTMLDivElement>(null)

  const [showMore, setShowMore] = useState(false)
  const [showBookmarks, setShowBookmarks] = useState(false)
  const [bookmarkQuery, setBookmarkQuery] = useState('')
  const [editingRootTitle, setEditingRootTitle] = useState(false)
  const [rootTitleDraft, setRootTitleDraft] = useState('')
  const rootTitleInputRef = useRef<HTMLInputElement>(null)
  const [, setTick] = useState(0)

  useDismiss(showMore, moreMenuRef, () => setShowMore(false))
  useDismiss(showBookmarks, bookmarkMenuRef, () => setShowBookmarks(false))

  // Keep the "saved … ago" label fresh.
  useEffect(() => {
    const interval = setInterval(() => setTick((n) => n + 1), 10_000)
    return () => clearInterval(interval)
  }, [])

  // ---------------------------------------------------------------------------
  // Search: live results in this map, then matches in the other maps
  // ---------------------------------------------------------------------------

  const query = mode === 'search' ? inputText.trim() : ''
  const localHits = useMemo(() => {
    if (!query) return []
    const q = query.toLowerCase()
    return searchNode(mindMap.root, query)
      .filter((r) => r.path.length > 0)
      .sort((a, b) => {
        const at = a.title.toLowerCase().includes(q)
        const bt = b.title.toLowerCase().includes(q)
        return at === bt ? 0 : at ? -1 : 1
      })
      .slice(0, 30)
  }, [query, mindMap.root])

  const [otherHits, setOtherHits] = useState<{ query: string; hits: FolderSearchHit[] }>({
    query: '',
    hits: [],
  })
  useEffect(() => {
    if (!query) return
    const status = { cancelled: false }
    const timer = setTimeout(() => {
      searchAllMaps(query, 20)
        .then((hits) => {
          if (!status.cancelled) setOtherHits({ query, hits })
        })
        .catch(() => {
          // The folder isn't reachable: show this map's results only.
        })
    }, 250)
    return () => {
      status.cancelled = true
      clearTimeout(timer)
    }
  }, [query])
  const remoteHits =
    otherHits.query === query ? otherHits.hits.filter((h) => h.mapId !== mindMap.root.id) : []

  type Hit =
    | { kind: 'local'; key: string; title: string; trail: string; snippet: string; path: number[] }
    | {
        kind: 'remote'
        key: string
        title: string
        trail: string
        snippet: string
        hit: FolderSearchHit
      }
  const hits: Hit[] = [
    ...localHits.map((r): Hit => {
      const titles = getPathTitles(mindMap.root, r.path)
      return {
        kind: 'local',
        key: `l:${r.path.join('.')}`,
        title: r.title,
        trail: titles.slice(0, -1).join(' › '),
        snippet: r.snippet === r.title ? '' : r.snippet,
        path: r.path,
      }
    }),
    ...remoteHits.map((h): Hit => ({
      kind: 'remote',
      key: `r:${h.mapId}:${h.nodeId}`,
      title: h.title,
      trail: [h.mapTitle, ...h.path].join(' › '),
      snippet: h.snippet,
      hit: h,
    })),
  ]
  const [activeHit, setActiveHit] = useState(0)
  const [activeFor, setActiveFor] = useState(query)
  if (activeFor !== query) {
    setActiveFor(query)
    setActiveHit(0)
  }

  useEffect(() => {
    if (mode === 'search') searchInputRef.current?.focus()
  }, [mode])

  const openHit = (hit: Hit) => {
    if (hit.kind === 'local') {
      goToCard(hit.path)
    } else {
      void navigate(
        `/dashboard?id=${encodeURIComponent(hit.hit.mapId)}&card=${encodeURIComponent(hit.hit.nodeId)}`
      )
    }
    cancelInput()
  }

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      cancelInput()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveHit((i) => Math.min(i + 1, hits.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveHit((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      e.stopPropagation()
      const hit = hits[activeHit]
      if (hit) openHit(hit)
    }
  }

  // Scroll the highlighted result into view as the arrows move it.
  useEffect(() => {
    searchRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [activeHit])

  // ---------------------------------------------------------------------------
  // Files
  // ---------------------------------------------------------------------------

  const importFromDisk = () => {
    setShowMore(false)
    fileInputRef.current?.click()
  }

  const handleFileChosen = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const reader = new FileReader()
    reader.onload = (ev) => {
      const data = ev.target?.result
      if (typeof data === 'string' || data instanceof ArrayBuffer) void importFile(data)
    }
    if (file.name.endsWith('.zip')) reader.readAsArrayBuffer(file)
    else reader.readAsText(file)
  }

  const saveCopy = async () => {
    setShowMore(false)
    const name = `${mindMap.root.title || 'mindmap'}.mindmap.zip`
    const blob = await exportFile()
    if ('showSaveFilePicker' in window) {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName: name,
          types: [{ description: 'MindMap ZIP', accept: { 'application/zip': ['.zip'] } }],
        })
        const writable = await handle.createWritable()
        await writable.write(blob)
        await writable.close()
        toast.success(t.savedAs((await handle.getFile()).name))
        return
      } catch (e: unknown) {
        if (errorName(e) === 'AbortError') return
        // Fall back to a plain download below.
      }
    }
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = name
    a.click()
    URL.revokeObjectURL(url)
  }

  const runExport = (fn: () => void | Promise<void>) => {
    setShowMore(false)
    Promise.resolve()
      .then(fn)
      .catch((e: unknown) => toast.error(t.exportFailed(String(e))))
  }

  // ---------------------------------------------------------------------------
  // Breadcrumb and bookmarks
  // ---------------------------------------------------------------------------

  const crumbs = [
    { label: mindMap.root.title || t.root, onClick: navRoot },
    ...mindMap.stack.map((_, i) => {
      const pathToHere = mindMap.stack.slice(0, i + 1)
      const n = findNodeAtPath(mindMap.root, pathToHere)
      return { label: n?.title ?? '', onClick: () => navTo(pathToHere) }
    }),
  ]

  const bookmarks = mindMap.bookmarks ?? []
  const bookmarkItems = bookmarks
    .map((b) => {
      const path = findPathById(mindMap.root, b.nodeId)
      const titles = path ? getPathTitles(mindMap.root, path) : null
      const title = titles?.at(-1) ?? b.title
      const breadcrumb = titles ? titles.slice(0, -1).join(' › ') : ''
      return { ...b, exists: !!path, title, breadcrumb }
    })
    .filter((b) => {
      const q = bookmarkQuery.trim().toLowerCase()
      if (!q) return true
      return b.title.toLowerCase().includes(q) || b.breadcrumb.toLowerCase().includes(q)
    })
    .reverse()

  const iconButton = 'h-8 w-8 rounded-lg'

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  return (
    <div className="mm-toolbar relative z-30 shrink-0 border-b border-border/60 bg-background/80 backdrop-blur-xl">
      <div className="flex h-12 items-center gap-2 px-2 md:gap-3 md:px-4">
        {/* Phones: back to the maps list. Larger screens: the brand. */}
        <Button
          variant="ghost"
          size="icon"
          className={cn(iconButton, 'md:hidden')}
          onClick={() => navigate('/maps')}
          aria-label={t.allMaps}
        >
          <ChevronLeft className="h-5 w-5" />
        </Button>
        <button
          onClick={() => navigate('/maps')}
          className="hidden shrink-0 items-center gap-2 rounded-lg md:flex"
          title={t.myMapsTooltip}
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-primary to-violet-500 text-primary-foreground shadow-sm">
            <Network className="h-4 w-4" />
          </span>
          <span className="text-sm font-semibold tracking-tight text-foreground">{t.appName}</span>
        </button>

        <Separator orientation="vertical" className="h-5 max-md:hidden" />

        {/* Phones: just the card you're on. */}
        <div className="min-w-0 flex-1 md:hidden">
          <p className="truncate text-sm font-medium text-foreground">
            {sel?.title ?? (mindMap.root.title || t.root)}
          </p>
          {mindMap.stack.length > 0 || sel ? (
            <p className="truncate text-[11px] text-muted-foreground">
              {crumbs.map((c) => c.label).join(' › ')}
            </p>
          ) : null}
        </div>

        {/* Breadcrumb */}
        <nav className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden text-xs text-muted-foreground max-md:hidden">
          {crumbs.map((crumb, i) => (
            <span key={i} className="flex shrink-0 items-center gap-1">
              {i > 0 && <ChevronRight className="h-3 w-3 opacity-40" />}
              {i === 0 && editingRootTitle ? (
                <input
                  ref={rootTitleInputRef}
                  value={rootTitleDraft}
                  onChange={(e) => setRootTitleDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      renameRoot(rootTitleDraft)
                      setEditingRootTitle(false)
                    } else if (e.key === 'Escape') {
                      setEditingRootTitle(false)
                    }
                  }}
                  onBlur={() => {
                    renameRoot(rootTitleDraft)
                    setEditingRootTitle(false)
                  }}
                  className="w-28 rounded border border-primary/60 bg-background px-1.5 py-0.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/70"
                  aria-label={t.renameRootAria}
                />
              ) : (
                <button
                  onClick={crumb.onClick}
                  onDoubleClick={
                    i === 0
                      ? () => {
                          setRootTitleDraft(mindMap.root.title)
                          setEditingRootTitle(true)
                          setTimeout(() => rootTitleInputRef.current?.select(), 0)
                        }
                      : undefined
                  }
                  title={i === 0 ? t.renameRootHint : undefined}
                  className="max-w-[140px] truncate rounded px-1.5 py-0.5 transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/70"
                >
                  {crumb.label}
                </button>
              )}
            </span>
          ))}
          {sel && (
            <span className="flex min-w-0 items-center gap-1 truncate text-foreground/80">
              <ChevronRight className="h-3 w-3 shrink-0 opacity-40" />
              <span className="truncate font-medium">{sel.title}</span>
            </span>
          )}
        </nav>

        <div className="flex shrink-0 items-center gap-1">
          {dueCount > 0 && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  data-testid="review-button"
                  size="sm"
                  onClick={startReview}
                  className="h-8 gap-1.5 border-0 bg-gradient-to-r from-rose-500 to-orange-500 text-xs text-white shadow-sm hover:from-rose-500/90 hover:to-orange-500/90"
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  <span className="max-sm:hidden">{t.review}</span>
                  <Badge className="ml-0.5 h-4 border-0 bg-white/25 px-1.5 text-[10px] text-white hover:bg-white/25">
                    {dueCount}
                  </Badge>
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {t.dueReviewCount(dueCount)}
                {upcomingCount > 0 ? ` · ${t.upcomingReview(upcomingCount)}` : ''}
              </TooltipContent>
            </Tooltip>
          )}

          {/* Where the map stands: saved by you, or just updated by Claude. */}
          {savedAt !== null && (
            <span
              className={cn(
                'hidden items-center gap-1 px-1 text-[11px] select-none lg:flex',
                savedBy === 'claude' ? 'text-primary' : 'text-muted-foreground/70'
              )}
              title={t.lastSavedLocal}
            >
              {savedBy === 'claude' ? (
                <Sparkles className="h-3 w-3" />
              ) : (
                <Check className="h-3 w-3" />
              )}
              {savedBy === 'claude'
                ? t.updatedByClaude(formatRelativeTime(savedAt, t))
                : t.savedStatus(formatRelativeTime(savedAt, t))}
            </span>
          )}

          {/* View switcher */}
          <div
            role="radiogroup"
            aria-label={t.viewSwitcher}
            className="flex items-center rounded-lg border border-border/60 bg-muted/40 p-0.5 max-md:hidden"
          >
            {VIEWS.map(({ mode: m, icon: Icon }) => (
              <Tooltip key={m}>
                <TooltipTrigger asChild>
                  <button
                    role="radio"
                    aria-checked={viewMode === m}
                    aria-label={viewLabel[m]}
                    onClick={() => setViewMode(m)}
                    className={cn(
                      'flex h-7 items-center gap-1.5 rounded-md px-2 text-xs transition-colors',
                      viewMode === m
                        ? 'bg-background text-foreground shadow-sm'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span className="max-xl:hidden">{viewLabel[m]}</span>
                  </button>
                </TooltipTrigger>
                <TooltipContent>
                  <Hint label={viewLabel[m]} keys={m === 'outline' ? 'O' : 'G'} />
                </TooltipContent>
              </Tooltip>
            ))}
          </div>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className={cn(iconButton, mode === 'search' && 'bg-primary/10 text-primary')}
                onClick={mode === 'search' ? cancelInput : startSearch}
                aria-label={t.searchLabel}
              >
                <Search className="h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              <Hint label={t.searchLabel} keys="/" />
            </TooltipContent>
          </Tooltip>

          {/* Bookmarks */}
          <div className="relative flex items-center max-md:hidden" ref={bookmarkMenuRef}>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className={cn(
                    iconButton,
                    'relative',
                    showBookmarks && 'bg-primary/10 text-primary'
                  )}
                  onClick={() => {
                    setBookmarkQuery('')
                    setShowBookmarks((v) => !v)
                  }}
                  aria-label={t.bookmarksTooltip}
                  aria-haspopup="menu"
                  aria-expanded={showBookmarks}
                >
                  <Bookmark className="h-4 w-4" />
                  {bookmarks.length > 0 && (
                    <span className="absolute -right-0.5 -top-0.5 flex h-[15px] min-w-[15px] items-center justify-center rounded-full bg-primary px-0.5 text-[9px] font-semibold leading-none text-primary-foreground">
                      {bookmarks.length}
                    </span>
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t.bookmarksTooltip}</TooltipContent>
            </Tooltip>
            {showBookmarks && (
              <div
                role="menu"
                className="absolute right-0 top-full z-50 mt-1 w-[280px] overflow-hidden rounded-lg border border-border bg-popover shadow-md"
              >
                <div className="border-b border-border/60 p-2">
                  <div className="flex items-center gap-2 rounded-md border border-border bg-background px-2 py-1">
                    <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <input
                      autoFocus
                      value={bookmarkQuery}
                      onChange={(e) => setBookmarkQuery(e.target.value)}
                      placeholder={t.bookmarksSearchPlaceholder}
                      aria-label={t.bookmarksSearchPlaceholder}
                      className="min-w-0 flex-1 border-0 bg-transparent text-sm outline-none placeholder:text-muted-foreground/60"
                    />
                  </div>
                </div>
                <div className="max-h-72 overflow-y-auto py-1">
                  {bookmarks.length === 0 ? (
                    <div className="px-3 py-6 text-center">
                      <Bookmark className="mx-auto mb-2 h-5 w-5 text-muted-foreground/40" />
                      <p className="text-sm text-muted-foreground">{t.bookmarksEmpty}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground/60">
                        {t.bookmarksEmptyHint}
                      </p>
                    </div>
                  ) : bookmarkItems.length === 0 ? (
                    <div className="px-3 py-5 text-center text-sm text-muted-foreground">
                      {t.bookmarksNoMatch}
                    </div>
                  ) : (
                    bookmarkItems.map((b) => (
                      <div
                        key={b.nodeId}
                        className="group flex items-center gap-1 px-1.5 transition-colors hover:bg-muted/60"
                      >
                        <button
                          role="menuitem"
                          onClick={() => {
                            setShowBookmarks(false)
                            goToBookmark(b.nodeId)
                          }}
                          className="flex min-w-0 flex-1 items-center gap-2 px-1.5 py-1.5 text-left"
                        >
                          <Bookmark className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                          <span className="flex min-w-0 flex-col">
                            <span
                              className={cn(
                                'truncate text-sm',
                                !b.exists && 'text-muted-foreground line-through'
                              )}
                            >
                              {b.title}
                            </span>
                            {b.breadcrumb && (
                              <span className="truncate text-[11px] text-muted-foreground/70">
                                {b.breadcrumb}
                              </span>
                            )}
                          </span>
                        </button>
                        <button
                          onClick={() => removeBookmark(b.nodeId)}
                          aria-label={t.bookmarkRemove}
                          title={t.bookmarkRemove}
                          className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground/50 opacity-0 transition-all hover:bg-destructive/10 hover:text-destructive focus:opacity-100 group-hover:opacity-100"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Everything else */}
          <div className="relative flex items-center" ref={moreMenuRef}>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className={cn(iconButton, showMore && 'bg-primary/10 text-primary')}
                  onClick={() => setShowMore((v) => !v)}
                  aria-label={t.moreMenu}
                  aria-haspopup="menu"
                  aria-expanded={showMore}
                >
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t.moreMenu}</TooltipContent>
            </Tooltip>
            {showMore && (
              <div
                role="menu"
                className="absolute right-0 top-full z-50 mt-1 w-64 rounded-lg border border-border bg-popover py-1 shadow-md"
              >
                <div className="md:hidden">
                  {VIEWS.map(({ mode: m, icon }) => (
                    <MenuItem
                      key={m}
                      icon={viewMode === m ? Check : icon}
                      label={viewLabel[m]}
                      onClick={() => {
                        setViewMode(m)
                        setShowMore(false)
                      }}
                    />
                  ))}
                  <MenuItem
                    icon={Bookmark}
                    label={t.bookmarksTooltip}
                    onClick={() => {
                      setShowMore(false)
                      setBookmarkQuery('')
                      setShowBookmarks(true)
                    }}
                  />
                  <div className="mx-2 my-1 h-px bg-border/60" />
                </div>
                <MenuItem
                  icon={Command}
                  label={t.commandPalette}
                  hint={`${MOD}K`}
                  onClick={() => {
                    setShowMore(false)
                    onCommandPalette?.()
                  }}
                />
                <MenuItem
                  icon={Undo2}
                  label={t.undo}
                  hint={`${MOD}Z`}
                  disabled={state.past.length === 0}
                  onClick={() => {
                    setShowMore(false)
                    undo()
                  }}
                />
                <MenuItem
                  icon={Redo2}
                  label={t.redo}
                  hint={isMac ? '⇧⌘Z' : 'Ctrl+Y'}
                  disabled={state.future.length === 0}
                  onClick={() => {
                    setShowMore(false)
                    redo()
                  }}
                />
                <div className="mx-2 my-1 h-px bg-border/60" />
                <MenuItem
                  icon={FileText}
                  label={t.exportMarkdown}
                  onClick={() => runExport(() => downloadMarkdown(mindMap.root))}
                />
                <MenuItem
                  icon={Globe}
                  label={t.exportHtml}
                  onClick={() =>
                    runExport(() =>
                      downloadHtml(mindMap.root, {
                        lang: state.settings.language,
                        colorTheme: state.settings.colorTheme,
                      })
                    )
                  }
                />
                <MenuItem
                  icon={ImageIcon}
                  label={t.exportPng}
                  onClick={() =>
                    runExport(() =>
                      downloadPng(mindMap.root, {
                        dark: document.documentElement.classList.contains('dark'),
                      })
                    )
                  }
                />
                <MenuItem
                  icon={Printer}
                  label={t.printPdf}
                  onClick={() => runExport(() => printMap(mindMap.root))}
                />
                <MenuItem icon={FileDown} label={t.saveCopy} onClick={() => void saveCopy()} />
                <MenuItem icon={FileUp} label={t.importMapFile} onClick={importFromDisk} />
                <div className="mx-2 my-1 h-px bg-border/60" />
                <MenuItem icon={LayoutGrid} label={t.allMaps} onClick={() => navigate('/maps')} />
                <MenuItem
                  icon={Settings}
                  label={t.settingsTooltip}
                  onClick={() => {
                    setShowMore(false)
                    openSettings()
                  }}
                />
                <MenuItem
                  icon={HelpCircle}
                  label={t.helpAndShortcuts}
                  hint="?"
                  onClick={() => {
                    setShowMore(false)
                    onHelpClick?.()
                  }}
                />
              </div>
            )}
          </div>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".json,.zip"
          className="hidden"
          onChange={handleFileChosen}
        />
      </div>

      {/* Search: results appear as you type */}
      {mode === 'search' && (
        <div className="relative px-2 pb-3 md:px-4" ref={searchRef}>
          <div className="flex items-center gap-2 rounded-xl border border-primary/30 bg-card px-3 py-1.5 shadow-sm ring-1 ring-primary/10">
            <Search className="h-4 w-4 shrink-0 text-primary" />
            <input
              ref={searchInputRef}
              value={inputText}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder={t.searchPlaceholderLong}
              aria-label={t.searchLabel}
              role="combobox"
              aria-expanded={hits.length > 0}
              aria-controls="search-results"
              aria-activedescendant={hits[activeHit] ? `hit-${activeHit}` : undefined}
              className="min-w-0 flex-1 border-0 bg-transparent text-sm outline-none placeholder:text-muted-foreground/60"
            />
            {query && (
              <span className="shrink-0 rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                {t.searchResultCount(hits.length)}
              </span>
            )}
            <Button
              size="icon"
              variant="ghost"
              className="h-7 w-7 rounded-lg"
              onClick={cancelInput}
              aria-label={t.closeSearch}
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          </div>
          {query && (
            <div
              id="search-results"
              role="listbox"
              className="absolute inset-x-2 top-full z-50 -mt-1 max-h-[60vh] overflow-y-auto rounded-xl border border-border bg-popover py-1 shadow-lg md:inset-x-4"
            >
              {hits.length === 0 ? (
                <p className="px-4 py-6 text-center text-sm text-muted-foreground">
                  {t.searchNoMatches}
                </p>
              ) : (
                hits.map((hit, i) => {
                  const firstOfGroup = i === 0 || hits[i - 1]?.kind !== hit.kind
                  return (
                    <div key={hit.key}>
                      {firstOfGroup && (
                        <p className="px-4 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/70">
                          {hit.kind === 'local' ? t.searchInThisMap : t.searchInOtherMaps}
                        </p>
                      )}
                      <button
                        id={`hit-${i}`}
                        role="option"
                        aria-selected={i === activeHit}
                        data-active={i === activeHit}
                        onMouseEnter={() => setActiveHit(i)}
                        onClick={() => openHit(hit)}
                        className={cn(
                          'flex w-full flex-col items-start gap-0.5 px-4 py-2 text-left',
                          i === activeHit && 'bg-muted'
                        )}
                      >
                        <span className="text-sm font-medium text-foreground">
                          <Highlight text={hit.title} query={query} />
                        </span>
                        <span className="w-full truncate text-[11px] text-muted-foreground">
                          {hit.trail}
                        </span>
                        {hit.snippet && (
                          <span className="line-clamp-1 w-full text-xs text-muted-foreground/80">
                            <Highlight text={hit.snippet} query={query} />
                          </span>
                        )}
                      </button>
                    </div>
                  )
                })
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** `text` with the parts that match `query` marked. */
function Highlight({ text, query }: { text: string; query: string }) {
  const q = query
    .replace(/^#|^tag:/, '')
    .trim()
    .toLowerCase()
  if (!q) return <>{text}</>
  const parts: React.ReactNode[] = []
  const lower = text.toLowerCase()
  let from = 0
  let at = lower.indexOf(q)
  while (at >= 0) {
    if (at > from) parts.push(text.slice(from, at))
    parts.push(
      <mark key={at} className="rounded-sm bg-primary/20 px-0.5 text-foreground">
        {text.slice(at, at + q.length)}
      </mark>
    )
    from = at + q.length
    at = lower.indexOf(q, from)
  }
  if (from < text.length) parts.push(text.slice(from))
  return <>{parts}</>
}

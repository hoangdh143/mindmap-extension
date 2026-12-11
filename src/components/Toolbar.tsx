import { useRef, useEffect, useState, useCallback } from 'react'
import { useMutation } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useSearchParams, useNavigate } from 'react-router-dom'
import { useApp } from '@/state/useApp'
import { currentNode, findNodeAtPath, findPathById, getPathTitles } from '@/models/MindMap'
import { countDueForReview, countScheduledForReview } from '@/models/Node'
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
  Network,
  X,
  Trash2,
  FolderOpen,
  Save,
  SaveAll,
  ChevronDown,
  RotateCcw,
  ArrowUp,
  ArrowDown,
  LayoutGrid,
} from 'lucide-react'
import { cn, errorName } from '@/lib/utils'

interface ToolbarProps {
  onHelpClick?: () => void
  viewMode?: 'columns' | 'graph'
  onToggleView?: () => void
}

// Whether the File System Access API is available in this browser
const hasFileSystemAccess = 'showOpenFilePicker' in window

function formatRelativeTime(date: Date, t: T): string {
  const seconds = Math.floor((Date.now() - date.getTime()) / 1000)
  if (seconds < 10) return t.justNow
  if (seconds < 60) return t.secondsAgo(seconds)
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return t.minutesAgo(minutes)
  const hours = Math.floor(minutes / 60)
  return t.hoursAgo(hours)
}

export function Toolbar({ onHelpClick, viewMode = 'columns', onToggleView }: ToolbarProps) {
  const {
    state,
    startReview,
    startSearch,
    cancelInput,
    importFile,
    mergeImport,
    exportFile,
    openSettings,
    navRoot,
    navTo,
    renameRoot,
    setInput,
    doSearch,
    nextResult,
    prevResult,
    removeBookmark,
    goToBookmark,
  } = useApp()
  const t = useT()
  const navigate = useNavigate()
  const { mindMap, mode, inputText, searchResults, searchIndex } = state
  const node = currentNode(mindMap)
  const sel = node.children[mindMap.selectedChild]
  const dueCount = countDueForReview(mindMap.root)
  const scheduledCount = countScheduledForReview(mindMap.root)
  const upcomingCount = scheduledCount - dueCount

  // Fallback file input for browsers without File System Access API
  const fileInputRef = useRef<HTMLInputElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const saveMenuRef = useRef<HTMLDivElement>(null)

  const [hasSearched, setHasSearched] = useState(false)
  const [showBookmarks, setShowBookmarks] = useState(false)
  const [bookmarkQuery, setBookmarkQuery] = useState('')
  const bookmarkMenuRef = useRef<HTMLDivElement>(null)
  const [fileHandle, setFileHandle] = useState<FileSystemFileHandle | null>(null)
  const [openFileName, setOpenFileName] = useState<string | null>(null)
  const [showSaveMenu, setShowSaveMenu] = useState(false)
  const [editingRootTitle, setEditingRootTitle] = useState(false)
  const [rootTitleDraft, setRootTitleDraft] = useState('')
  const rootTitleInputRef = useRef<HTMLInputElement>(null)

  // Save state
  const [searchParams] = useSearchParams()
  const mindmapId = searchParams.get('id') ?? ''
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null)
  const [lastSaveSource, setLastSaveSource] = useState<'local' | 'file' | null>(null)
  const [, setTick] = useState(0)
  const reloadMutation = useMutation({
    mutationFn: async () => {
      if (fileHandle) {
        const file = await fileHandle.getFile()
        await mergeImport(await file.arrayBuffer())
        return { source: 'file' as const }
      }
      throw new Error('No file is available to reload')
    },
    onSuccess: () => toast.success(t.reloadedFromFile),
    onError: (error) => toast.error(t.reloadFailed(String(error))),
  })
  const reloading = reloadMutation.isPending

  // Mirror AppContext's 500ms auto-save debounce to track last local save time
  useEffect(() => {
    if (!mindmapId) return
    const timer = setTimeout(() => {
      setLastSavedAt(new Date())
      setLastSaveSource('local')
    }, 500)
    return () => clearTimeout(timer)
  }, [state.mindMap, mindmapId])

  // Tick every 10s so relative-time label stays fresh
  useEffect(() => {
    const interval = setInterval(() => setTick((t) => t + 1), 10_000)
    return () => clearInterval(interval)
  }, [])

  // Close the save menu when clicking outside
  useEffect(() => {
    if (!showSaveMenu) return
    const handler = (e: MouseEvent) => {
      if (saveMenuRef.current && !saveMenuRef.current.contains(e.target as Node)) {
        setShowSaveMenu(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [showSaveMenu])

  // Close the bookmarks menu when clicking outside
  useEffect(() => {
    if (!showBookmarks) return
    const handler = (e: MouseEvent) => {
      if (bookmarkMenuRef.current && !bookmarkMenuRef.current.contains(e.target as Node)) {
        setShowBookmarks(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [showBookmarks])

  // Reset the result counter whenever search mode opens (state derived from a
  // prop change is adjusted during render, not in an effect).
  const [searchModeSeen, setSearchModeSeen] = useState(mode)
  if (mode !== searchModeSeen) {
    setSearchModeSeen(mode)
    if (mode === 'search') setHasSearched(false)
  }
  useEffect(() => {
    if (mode === 'search') searchInputRef.current?.focus()
  }, [mode])

  // ---------------------------------------------------------------------------
  // Open
  // ---------------------------------------------------------------------------

  const loadFile = useCallback(
    (file: File, handle: FileSystemFileHandle | null) => {
      setOpenFileName(file.name)
      setFileHandle(handle)
      if (file.name.endsWith('.zip')) {
        const reader = new FileReader()
        reader.onload = (ev) => importFile(ev.target?.result as ArrayBuffer)
        reader.readAsArrayBuffer(file)
      } else {
        const reader = new FileReader()
        reader.onload = (ev) => importFile(ev.target?.result as string)
        reader.readAsText(file)
      }
    },
    [importFile]
  )

  const handleOpen = async () => {
    if (hasFileSystemAccess) {
      try {
        const [handle] = await window.showOpenFilePicker({
          types: [
            {
              description: 'MindMap files',
              accept: {
                'application/json': ['.json'],
                'application/zip': ['.zip'],
              },
            },
          ],
          multiple: false,
        })
        if (handle) loadFile(await handle.getFile(), handle)
      } catch (e: unknown) {
        if (errorName(e) !== 'AbortError') console.error(e)
      }
    } else {
      fileInputRef.current?.click()
    }
  }

  // Fallback: hidden input used when File System Access API is unavailable
  const handleFallbackOpen = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    loadFile(file, null)
    e.target.value = ''
  }

  // ---------------------------------------------------------------------------
  // Save helpers
  // ---------------------------------------------------------------------------

  const downloadBlob = async () => {
    const blob = await exportFile()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${mindMap.root.title || 'mindmap'}.mindmap.zip`
    a.click()
    URL.revokeObjectURL(url)
  }

  const writeToHandle = async (handle: FileSystemFileHandle) => {
    const blob = await exportFile()
    const writable = await handle.createWritable()
    await writable.write(blob)
    await writable.close()
  }

  // ---------------------------------------------------------------------------
  // Save
  // ---------------------------------------------------------------------------

  const handleSave = async () => {
    setShowSaveMenu(false)
    if (fileHandle) {
      // Last opened from a local file → save back to it
      try {
        await writeToHandle(fileHandle)
        setLastSavedAt(new Date())
        setLastSaveSource('file')
        toast.success(t.fileSaved)
      } catch (e: unknown) {
        // Permission may have been revoked — fall through to Save As
        if (errorName(e) === 'NotAllowedError') await handleSaveAs()
      }
    } else {
      // Nothing open yet — behave as Save As
      await handleSaveAs()
    }
  }

  // ---------------------------------------------------------------------------
  // Save As
  // ---------------------------------------------------------------------------

  const handleSaveAs = async () => {
    setShowSaveMenu(false)
    if ('showSaveFilePicker' in window) {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName: `${mindMap.root.title || 'mindmap'}.mindmap.zip`,
          types: [
            {
              description: 'MindMap ZIP',
              accept: { 'application/zip': ['.zip'] },
            },
          ],
        })
        await writeToHandle(handle)
        setFileHandle(handle)
        const file = await handle.getFile()
        setOpenFileName(file.name)
        setLastSavedAt(new Date())
        setLastSaveSource('file')
        toast.success(t.savedAs(file.name))
      } catch (e: unknown) {
        if (errorName(e) !== 'AbortError') {
          // API failed unexpectedly — fall back to download
          await downloadBlob()
        }
      }
    } else {
      await downloadBlob()
    }
  }

  // ---------------------------------------------------------------------------
  // Reload
  // ---------------------------------------------------------------------------

  const handleReload = async () => {
    setShowSaveMenu(false)
    await reloadMutation.mutateAsync().catch(() => undefined)
  }

  // ---------------------------------------------------------------------------
  // Search
  // ---------------------------------------------------------------------------

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      cancelInput()
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      e.stopPropagation()
      setHasSearched(true)
      doSearch(inputText)
    }
    if (e.key === 'F3') {
      e.preventDefault()
      e.stopPropagation()
      if (e.shiftKey) prevResult()
      else nextResult()
    }
  }

  // ---------------------------------------------------------------------------
  // Breadcrumb
  // ---------------------------------------------------------------------------

  const crumbs = [
    { label: mindMap.root.title || t.root, onClick: navRoot },
    ...mindMap.stack.map((_, i) => {
      const pathToHere = mindMap.stack.slice(0, i + 1)
      const n = findNodeAtPath(mindMap.root, pathToHere)
      return { label: n?.title ?? '', onClick: () => navTo(pathToHere) }
    }),
  ]

  // ---------------------------------------------------------------------------
  // Bookmarks
  // ---------------------------------------------------------------------------

  const bookmarks = mindMap.bookmarks ?? []
  const bookmarkItems = bookmarks
    .map((b) => {
      const path = findPathById(mindMap.root, b.nodeId)
      const titles = path ? getPathTitles(mindMap.root, path) : null
      // Prefer the live title (the node may have been renamed); fall back to the
      // snapshot taken when bookmarked if the node no longer exists.
      const title = titles?.at(-1) ?? b.title
      const breadcrumb = titles ? titles.slice(0, -1).join(' › ') : ''
      return { ...b, exists: !!path, title, breadcrumb }
    })
    .filter((b) => {
      const q = bookmarkQuery.trim().toLowerCase()
      if (!q) return true
      return b.title.toLowerCase().includes(q) || b.breadcrumb.toLowerCase().includes(q)
    })
    .reverse() // newest first

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  return (
    <div className="mm-toolbar relative z-10 shrink-0 border-b border-border/60 bg-background/80 backdrop-blur-xl">
      {/* Top row: brand + breadcrumb + utility */}
      <div className="flex items-center gap-3 px-4 h-12">
        <div className="flex items-center gap-2 shrink-0">
          <div className="h-7 w-7 rounded-lg bg-gradient-to-br from-primary to-violet-500 text-primary-foreground flex items-center justify-center shadow-sm">
            <Network className="h-4 w-4" />
          </div>
          <span className="font-semibold text-sm text-foreground tracking-tight hidden md:block">
            {t.appName}
          </span>
        </div>

        <Separator orientation="vertical" className="h-5" />

        {/* Breadcrumb — hidden on phones and narrow tablets, where it only
            truncates to a few pixels and the columns already show the path. */}
        <nav className="flex-1 flex items-center gap-1 text-xs text-muted-foreground overflow-hidden min-w-0 max-md:hidden">
          {crumbs.map((crumb, i) => (
            <span key={i} className="flex items-center gap-1 shrink-0">
              {i > 0 && <ChevronRight className="h-3 w-3 opacity-40" />}
              {/* Root crumb (i === 0): double-click to rename inline */}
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
                  className="w-28 px-1.5 py-0.5 text-xs rounded border border-primary/60 bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/70"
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
                  title={i === 0 ? 'Double-click to rename' : undefined}
                  className="hover:text-foreground hover:bg-muted px-1.5 py-0.5 rounded transition-colors truncate max-w-[140px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/70"
                >
                  {crumb.label}
                </button>
              )}
            </span>
          ))}
          {sel && (
            <span className="flex items-center gap-1 text-foreground/80 truncate min-w-0">
              <ChevronRight className="h-3 w-3 opacity-40 shrink-0" />
              <span className="truncate font-medium">{sel.title}</span>
            </span>
          )}
        </nav>

        {/* Right actions. On phones and narrow tablets the ~10 icon buttons
            can't all fit, so the cluster becomes a horizontally scrollable region
            (flex-1 + min-w-0 + overflow-x-auto) — every control stays reachable
            by swipe instead of bleeding off the right edge. On ≥md it keeps its
            natural right-aligned, shrink-0 layout. */}
        <div className="mm-toolbar-actions flex items-center gap-1 shrink-0 max-md:flex-1 max-md:min-w-0 max-md:overflow-x-auto max-md:pr-px max-md:no-scrollbar">
          {dueCount > 0 && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  data-testid="review-button"
                  variant="default"
                  size="sm"
                  onClick={startReview}
                  className="h-8 text-xs gap-1.5 bg-gradient-to-r from-rose-500 to-orange-500 hover:from-rose-500/90 hover:to-orange-500/90 text-white shadow-sm border-0"
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  {t.review}
                  <Badge className="ml-0.5 h-4 px-1.5 text-[10px] bg-white/25 text-white border-0 hover:bg-white/25">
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
          {upcomingCount > 0 && (
            <Tooltip>
              <TooltipTrigger asChild>
                <span
                  data-testid="upcoming-badge"
                  className="flex items-center gap-1 h-8 px-2.5 rounded-lg text-xs text-muted-foreground bg-muted/60 border border-border/50 select-none"
                >
                  <BookOpen className="h-3 w-3" />
                  {t.upcomingReview(upcomingCount)}
                </span>
              </TooltipTrigger>
              <TooltipContent>{t.upcomingScheduled(upcomingCount)}</TooltipContent>
            </Tooltip>
          )}

          {/* Last saved indicator */}
          {lastSavedAt && (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="hidden md:flex items-center gap-1 text-[11px] text-muted-foreground/60 select-none px-1">
                  {lastSaveSource === 'file' && <Save className="h-3 w-3" />}
                  {formatRelativeTime(lastSavedAt, t)}
                </span>
              </TooltipTrigger>
              <TooltipContent>
                {lastSaveSource === 'file' ? t.lastSavedFile : t.lastSavedLocal} ·{' '}
                {lastSavedAt.toLocaleTimeString()}
              </TooltipContent>
            </Tooltip>
          )}

          {/* Graph / Column view toggle */}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className={cn(
                  'h-8 w-8 rounded-lg',
                  viewMode === 'graph' && 'text-primary bg-primary/10'
                )}
                onClick={onToggleView}
                aria-label={t.toggleGraphAria}
              >
                <Network className="h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {viewMode === 'graph' ? t.viewColumnTooltip : t.viewGraphTooltip}
            </TooltipContent>
          </Tooltip>

          {/* Search */}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 rounded-lg"
                onClick={startSearch}
                aria-label={t.searchTooltip}
              >
                <Search className="h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t.searchTooltip}</TooltipContent>
          </Tooltip>

          {/* Bookmarks */}
          <div className="relative flex items-center" ref={bookmarkMenuRef}>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className={cn(
                    'h-8 w-8 rounded-lg relative',
                    showBookmarks && 'text-primary bg-primary/10'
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
                    <span className="absolute -top-0.5 -right-0.5 min-w-[15px] h-[15px] px-0.5 flex items-center justify-center rounded-full bg-primary text-primary-foreground text-[9px] font-semibold leading-none">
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
                className="absolute right-0 top-full mt-1 z-50 rounded-lg border border-border bg-popover shadow-md w-[280px] overflow-hidden"
              >
                <div className="p-2 border-b border-border/60">
                  <div className="flex items-center gap-2 rounded-md border border-border bg-background px-2 py-1">
                    <Search className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                    <input
                      autoFocus
                      value={bookmarkQuery}
                      onChange={(e) => setBookmarkQuery(e.target.value)}
                      placeholder={t.bookmarksSearchPlaceholder}
                      aria-label={t.bookmarksSearchPlaceholder}
                      className="flex-1 bg-transparent outline-none border-0 text-sm placeholder:text-muted-foreground/60 min-w-0"
                    />
                  </div>
                </div>
                <div className="max-h-72 overflow-y-auto py-1">
                  {bookmarks.length === 0 ? (
                    <div className="px-3 py-6 text-center">
                      <Bookmark className="h-5 w-5 mx-auto mb-2 text-muted-foreground/40" />
                      <p className="text-sm text-muted-foreground">{t.bookmarksEmpty}</p>
                      <p className="text-xs text-muted-foreground/60 mt-0.5">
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
                        className="group flex items-center gap-1 px-1.5 hover:bg-muted/60 transition-colors"
                      >
                        <button
                          role="menuitem"
                          onClick={() => {
                            setShowBookmarks(false)
                            goToBookmark(b.nodeId)
                          }}
                          className="flex-1 min-w-0 text-left px-1.5 py-1.5 flex items-center gap-2"
                        >
                          <Bookmark className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                          <span className="min-w-0 flex flex-col">
                            <span
                              className={cn(
                                'text-sm truncate',
                                !b.exists && 'text-muted-foreground line-through'
                              )}
                            >
                              {b.title}
                            </span>
                            {b.breadcrumb && (
                              <span className="text-[11px] text-muted-foreground/70 truncate">
                                {b.breadcrumb}
                              </span>
                            )}
                          </span>
                        </button>
                        <button
                          onClick={() => removeBookmark(b.nodeId)}
                          aria-label={t.bookmarkRemove}
                          title={t.bookmarkRemove}
                          className="shrink-0 h-6 w-6 flex items-center justify-center rounded text-muted-foreground/50 opacity-0 group-hover:opacity-100 hover:text-destructive hover:bg-destructive/10 transition-all focus:opacity-100"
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

          {/* My maps */}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 rounded-lg"
                onClick={() => navigate('/maps')}
                aria-label={t.myMaps}
              >
                <LayoutGrid className="h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t.myMapsTooltip}</TooltipContent>
          </Tooltip>

          {/* Open */}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 rounded-lg"
                onClick={handleOpen}
                aria-label={t.openTooltip}
              >
                <FolderOpen className="h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {t.openTooltip}
              {openFileName && (
                <span className="block text-xs text-muted-foreground/70">{openFileName}</span>
              )}
            </TooltipContent>
          </Tooltip>

          {/* Save — split button: icon saves directly, chevron opens menu */}
          <div className="relative flex items-center" ref={saveMenuRef}>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 rounded-l-lg rounded-r-none"
                  onClick={handleSave}
                  aria-label={t.saveTooltip}
                >
                  <Save className="h-4 w-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {t.saveTooltip}
                {fileHandle && openFileName && (
                  <span className="block text-xs text-muted-foreground/70">{openFileName}</span>
                )}
              </TooltipContent>
            </Tooltip>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-5 rounded-l-none rounded-r-lg border-l border-border/40 px-0"
              onClick={() => setShowSaveMenu((v) => !v)}
              aria-label={t.moreSaveOptions}
              aria-haspopup="menu"
              aria-expanded={showSaveMenu}
            >
              <ChevronDown className="h-3 w-3 opacity-60" />
            </Button>

            {showSaveMenu && (
              <div
                role="menu"
                className="absolute right-0 top-full mt-1 z-50 rounded-lg border border-border bg-popover shadow-md py-1 min-w-[180px]"
              >
                <button
                  role="menuitem"
                  onClick={handleSaveAs}
                  className="w-full text-left px-3 py-1.5 text-sm hover:bg-muted transition-colors flex items-center gap-2"
                >
                  <SaveAll className="h-3.5 w-3.5 shrink-0" />
                  {t.saveAsLabel}
                </button>
                {fileHandle && (
                  <>
                    <div className="h-px bg-border/60 mx-2 my-1" />
                    <button
                      role="menuitem"
                      onClick={handleReload}
                      disabled={reloading}
                      className="w-full text-left px-3 py-1.5 text-sm hover:bg-muted transition-colors flex items-center gap-2 disabled:opacity-50"
                    >
                      <RotateCcw
                        className={cn('h-3.5 w-3.5 shrink-0', reloading && 'animate-spin')}
                      />
                      {reloading ? t.reloadingEllipsis : t.reloadFromFile}
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          {/* Settings */}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 rounded-lg"
                onClick={openSettings}
                aria-label={t.settingsTooltip}
              >
                <Settings className="h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t.settingsTooltip}</TooltipContent>
          </Tooltip>

          {/* Help */}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 rounded-lg text-muted-foreground font-bold text-sm"
                onClick={onHelpClick}
                aria-label={t.keyboardShortcutsAria}
              >
                ?
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t.keyboardShortcutsTooltip}</TooltipContent>
          </Tooltip>
        </div>

        {/* Hidden fallback input for browsers without File System Access API */}
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,.zip"
          className="hidden"
          onChange={handleFallbackOpen}
        />
      </div>

      {/* Search bar */}
      {mode === 'search' && (
        <div className="px-4 pb-3">
          <div className="flex items-center gap-2 rounded-xl border border-primary/30 bg-card shadow-sm ring-1 ring-primary/10 px-3 py-1.5">
            <Search className="h-4 w-4 text-primary shrink-0" />
            <input
              ref={searchInputRef}
              value={inputText}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder={t.searchPlaceholder}
              aria-label={t.searchPlaceholder}
              className="flex-1 bg-transparent outline-none border-0 text-sm placeholder:text-muted-foreground/60 min-w-0"
            />
            {hasSearched && (
              <span className="text-muted-foreground text-xs shrink-0 px-2 py-0.5 rounded bg-muted">
                {searchResults.length > 0
                  ? `${searchIndex + 1}/${searchResults.length}`
                  : 'No results'}
              </span>
            )}
            <div className="flex gap-1 shrink-0">
              <Button
                size="sm"
                variant="secondary"
                className="h-7 rounded-lg text-xs"
                onClick={() => {
                  setHasSearched(true)
                  doSearch(inputText)
                }}
              >
                {t.find}
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7 rounded-lg"
                onClick={prevResult}
                aria-label={t.kbPrevResult}
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7 rounded-lg"
                onClick={nextResult}
                aria-label={t.kbNextResult}
              >
                <ArrowDown className="h-3.5 w-3.5" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7 rounded-lg"
                onClick={cancelInput}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useQuery } from '@tanstack/react-query'
import {
  BookOpen,
  Columns3,
  FileText,
  Globe,
  HelpCircle,
  Image as ImageIcon,
  LayoutGrid,
  ListTree,
  Map as MapIcon,
  Moon,
  Network,
  Plus,
  Printer,
  Redo2,
  Search,
  Settings,
  Sparkles,
  SquareStack,
  Undo2,
  CalendarCheck,
} from 'lucide-react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { useApp } from '@/state/useApp'
import { useUiStore } from '@/state/uiStore'
import { getPathTitles, selectedNode } from '@/models/MindMap'
import { searchNode } from '@/models/Node'
import { listFolderMaps } from '@/lib/localFolder'
import { downloadHtml, downloadMarkdown, downloadPng, printMap } from '@/lib/exportMap'
import { claudePrompts, copyClaudePrompt } from '@/lib/claudePrompts'
import { useT } from '@/lib/useTranslation'
import { isMac, MOD } from '@/lib/platform'
import { cn } from '@/lib/utils'

interface Item {
  id: string
  group: 'actions' | 'claude' | 'cards' | 'maps'
  label: string
  detail?: string
  hint?: string
  icon: React.ComponentType<{ className?: string }>
  run: () => void
}

/** Whether every word of the query appears in the text (case-insensitive). */
function matches(text: string, query: string): boolean {
  const lower = text.toLowerCase()
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => lower.includes(w))
}

/**
 * ⌘K / Ctrl+K: one box to run any action, jump to a card in this map, or open
 * another map.
 */
export function CommandPalette({
  open,
  onOpenChange,
  onHelp,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onHelp: () => void
}) {
  const app = useApp()
  const t = useT()
  const navigate = useNavigate()
  const { setViewMode } = useUiStore()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  const { mindMap, settings } = app.state

  // ⌘K / Ctrl+K anywhere, even while typing in a note.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        onOpenChange(!open)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onOpenChange])

  const maps = useQuery({
    queryKey: ['folder-maps'],
    queryFn: listFolderMaps,
    enabled: open,
    staleTime: 10_000,
  })

  const items = useMemo((): Item[] => {
    if (!open) return []
    const close = (fn: () => void) => () => {
      onOpenChange(false)
      fn()
    }
    const root = mindMap.root
    const actions: Omit<Item, 'group'>[] = [
      { id: 'new', label: t.paletteNewCard, hint: 'N', icon: Plus, run: close(app.startAddChild) },
      { id: 'search', label: t.searchLabel, hint: '/', icon: Search, run: close(app.startSearch) },
      {
        id: 'columns',
        label: t.viewColumns,
        icon: Columns3,
        run: close(() => setViewMode('columns')),
      },
      {
        id: 'outline',
        label: t.viewOutline,
        icon: ListTree,
        run: close(() => setViewMode('outline')),
      },
      {
        id: 'graph',
        label: t.viewGraph,
        hint: 'G',
        icon: Network,
        run: close(() => setViewMode('graph')),
      },
      { id: 'review', label: t.paletteStartReview, icon: BookOpen, run: close(app.startReview) },
      {
        id: 'daily',
        label: t.paletteDailyReview,
        icon: CalendarCheck,
        run: close(() => void navigate('/review')),
      },
      { id: 'undo', label: t.undo, hint: `${MOD}Z`, icon: Undo2, run: close(app.undo) },
      {
        id: 'redo',
        label: t.redo,
        hint: isMac ? '⇧⌘Z' : 'Ctrl+Y',
        icon: Redo2,
        run: close(app.redo),
      },
      {
        id: 'md',
        label: t.exportMarkdown,
        icon: FileText,
        run: close(() => downloadMarkdown(root)),
      },
      {
        id: 'html',
        label: t.exportHtml,
        icon: Globe,
        run: close(() => {
          const { language: lang, colorTheme } = settings
          downloadHtml(root, { lang, colorTheme }).catch((e: unknown) =>
            toast.error(t.exportFailed(String(e)))
          )
        }),
      },
      {
        id: 'png',
        label: t.exportPng,
        icon: ImageIcon,
        run: close(() => void downloadPng(root, { dark: settings.darkMode })),
      },
      { id: 'print', label: t.printPdf, icon: Printer, run: close(() => printMap(root)) },
      { id: 'maps', label: t.allMaps, icon: LayoutGrid, run: close(() => void navigate('/maps')) },
      {
        id: 'dark',
        label: t.paletteToggleDark,
        icon: Moon,
        run: close(() => app.updateSettings({ ...settings, darkMode: !settings.darkMode })),
      },
      { id: 'settings', label: t.settingsTooltip, icon: Settings, run: close(app.openSettings) },
      { id: 'help', label: t.helpAndShortcuts, hint: '?', icon: HelpCircle, run: close(onHelp) },
    ]

    const sel = selectedNode(mindMap)
    const selPath = [...mindMap.stack, mindMap.selectedChild]
    const claude: Item[] = sel
      ? claudePrompts(t, root.title, getPathTitles(root, selPath).slice(1)).map((p) => ({
          id: `claude-${p.id}`,
          group: 'claude' as const,
          label: `${t.askClaude}: ${p.label}`,
          detail: sel.title,
          icon: Sparkles,
          run: close(() => void copyClaudePrompt(t, p.prompt)),
        }))
      : []

    const q = query.trim()
    const cards: Item[] = q
      ? searchNode(root, q)
          .filter((r) => r.path.length > 0 && matches(r.title, q))
          .slice(0, 8)
          .map((r) => ({
            id: `card-${r.path.join('.')}`,
            group: 'cards' as const,
            label: r.title,
            detail: getPathTitles(root, r.path).slice(0, -1).join(' › ') || root.title,
            icon: SquareStack,
            run: close(() => app.goToCard(r.path)),
          }))
      : []

    const mapItems: Item[] = (maps.data ?? [])
      .filter((m) => m.id !== root.id && (!q || matches(m.title, q)))
      .slice(0, q ? 8 : 5)
      .map((m) => ({
        id: `map-${m.id}`,
        group: 'maps' as const,
        label: m.title,
        detail: m.topics.slice(0, 3).join(' · '),
        icon: MapIcon,
        run: close(() => void navigate(`/dashboard?id=${encodeURIComponent(m.id)}`)),
      }))

    return [
      ...actions
        .map((a) => ({ ...a, group: 'actions' as const }))
        .filter((a) => !q || matches(a.label, q)),
      ...claude.filter((c) => !q || matches(c.label, q)),
      ...cards,
      ...mapItems,
    ]
  }, [
    open,
    query,
    mindMap,
    settings,
    maps.data,
    t,
    app,
    navigate,
    setViewMode,
    onOpenChange,
    onHelp,
  ])

  const [activeFor, setActiveFor] = useState(query)
  if (activeFor !== query) {
    setActiveFor(query)
    setActive(0)
  }
  const current = Math.min(active, Math.max(0, items.length - 1))

  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [current])

  const groupLabel: Record<Item['group'], string> = {
    actions: t.paletteActions,
    claude: t.askClaude,
    cards: t.paletteCards,
    maps: t.paletteMaps,
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) setQuery('')
        onOpenChange(o)
      }}
    >
      <DialogContent
        hideClose
        className="top-[18%] max-w-xl translate-y-0 gap-0 overflow-hidden p-0"
      >
        <DialogTitle className="sr-only">{t.paletteTitle}</DialogTitle>
        <div className="flex items-center gap-2 border-b border-border px-4">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setActive(Math.min(current + 1, items.length - 1))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setActive(Math.max(current - 1, 0))
              } else if (e.key === 'Enter') {
                e.preventDefault()
                items[current]?.run()
              }
            }}
            placeholder={t.palettePlaceholder}
            aria-label={t.palettePlaceholder}
            role="combobox"
            aria-expanded
            aria-controls="palette-list"
            className="h-12 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground/60"
            style={{ outline: 'none' }}
          />
          <kbd className="rounded border border-border bg-muted px-1.5 font-mono text-[10px] text-muted-foreground">
            esc
          </kbd>
        </div>
        <div
          ref={listRef}
          id="palette-list"
          role="listbox"
          className="max-h-[50vh] overflow-y-auto py-1"
        >
          {items.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">
              {t.paletteNoResults}
            </p>
          ) : (
            items.map((item, i) => (
              <div key={item.id}>
                {(i === 0 || items[i - 1]?.group !== item.group) && (
                  <p className="px-4 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/70">
                    {groupLabel[item.group]}
                  </p>
                )}
                <button
                  role="option"
                  aria-selected={i === current}
                  data-active={i === current}
                  onMouseMove={() => setActive(i)}
                  onClick={item.run}
                  className={cn(
                    'flex w-full items-center gap-3 px-4 py-2 text-left text-sm',
                    i === current && 'bg-muted'
                  )}
                >
                  <item.icon
                    className={cn(
                      'h-4 w-4 shrink-0',
                      item.group === 'claude' ? 'text-primary' : 'text-muted-foreground'
                    )}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{item.label}</span>
                    {item.detail && (
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {item.detail}
                      </span>
                    )}
                  </span>
                  {item.hint && (
                    <kbd className="shrink-0 rounded border border-border/60 bg-muted px-1 font-mono text-[10px] text-muted-foreground">
                      {item.hint}
                    </kbd>
                  )}
                </button>
              </div>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

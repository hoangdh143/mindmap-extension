/**
 * Maps dashboard: every map in the extension's folder (served by the local
 * extension server). The folder is shared with Claude, so the list refreshes
 * while it is open. Any map can be opened, renamed, or deleted (moved to the
 * folder's .trash) from here.
 */
import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import {
  ArrowLeft,
  BookMarked,
  BookOpen,
  Check,
  Copy,
  FilePlus,
  GraduationCap,
  type LucideIcon,
  Network,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Target,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { usePageT } from '@/lib/useTranslation'
import { relativeTime } from '@/lib/relativeTime'
import { idbRenameMindMap, deleteMindMap } from '@/lib/mindmapStore'
import { listFolderMaps, renameFolderMap, deleteFolderMap, saveFolderMap } from '@/lib/localFolder'
import { buildTemplate, templateInfo, TEMPLATE_IDS, type TemplateId } from '@/lib/templates'
import { loadSettings } from '@/models/Settings'
import { LAST_SESSION_KEY } from '@/state/AppState'
import { OnboardingTour, ONBOARDING_KEY } from '@/components/OnboardingTour'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

interface MapEntry {
  id: string
  title: string
  /** File name in the folder. */
  file: string
  nodeCount: number
  updatedAt: string | null
  topics: string[]
  dueCount: number
}

async function loadFolderEntries(): Promise<MapEntry[]> {
  const maps = await listFolderMaps()
  return maps.map((m) => ({
    id: m.id,
    title: m.title,
    file: m.file,
    nodeCount: m.nodeCount,
    updatedAt: m.modified,
    topics: m.topics,
    dueCount: m.dueCount,
  }))
}

const mapsQueryKey = ['maps'] as const

type SortKey = 'recent' | 'name' | 'size'

/** Show the search box and sort control once the list is long enough to need them. */
const SEARCH_THRESHOLD = 6

function readLastSessionId(): string | null {
  try {
    return localStorage.getItem(LAST_SESSION_KEY)
  } catch {
    return null
  }
}

function readOnboardingSeen(): boolean {
  try {
    return localStorage.getItem(ONBOARDING_KEY) !== null
  } catch {
    return true
  }
}

export function MapsPage() {
  const t = usePageT()
  const lang = loadSettings().language
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const mapsQuery = useQuery({
    queryKey: mapsQueryKey,
    queryFn: loadFolderEntries,
    staleTime: 0,
    // The folder is shared with Claude, so keep the list current while it is open.
    refetchInterval: 3000,
  })
  const entries = mapsQuery.data ?? null
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [confirmingId, setConfirmingId] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<SortKey>('recent')
  const [pickingTemplate, setPickingTemplate] = useState(false)
  const [showTour, setShowTour] = useState(() => !readOnboardingSeen())
  const renameMutation = useMutation({
    mutationFn: async ({ entry, name }: { entry: MapEntry; name: string }) => {
      await renameFolderMap(entry.id, name)
      await idbRenameMindMap(entry.id, name).catch(() => undefined)
      return name
    },
    onSuccess: (name) => {
      toast.success(t.mapsRenamed(name))
      void queryClient.invalidateQueries({ queryKey: mapsQueryKey })
    },
    onError: (error) => toast.error(t.mapsRenameFailed(String(error))),
  })
  const deleteMutation = useMutation({
    mutationFn: async (entry: MapEntry) => {
      await deleteFolderMap(entry.id)
      await deleteMindMap(entry.id).catch(() => undefined)
      return entry
    },
    onSuccess: (entry) => {
      toast.success(t.mapsDeleted(entry.title || t.mapsUntitled))
      void queryClient.invalidateQueries({ queryKey: mapsQueryKey })
    },
    onError: (error) => toast.error(t.mapsDeleteFailed(String(error))),
  })
  const createMutation = useMutation({
    mutationFn: async (id: TemplateId) => {
      const root = buildTemplate(id, lang)
      if (!root) return null
      const result = await saveFolderMap(root.id, root, null)
      if (!result.ok) throw new Error('conflict')
      return root.id
    },
    onSuccess: (id) => {
      setPickingTemplate(false)
      if (!id) {
        void navigate('/dashboard')
        return
      }
      void queryClient.invalidateQueries({ queryKey: mapsQueryKey })
      void navigate(`/dashboard?id=${id}`)
    },
    onError: (error) => toast.error(t.templateCreateFailed(String(error))),
  })
  const busyId = renameMutation.isPending
    ? renameMutation.variables.entry.id
    : deleteMutation.isPending
      ? deleteMutation.variables.id
      : null

  // "Back to map" only makes sense when the last map opened is still in the folder.
  const lastSessionId = readLastSessionId()
  const lastMap = entries?.find((e) => e.id === lastSessionId) ?? null
  const anyDue = (entries ?? []).some((e) => e.dueCount > 0)

  const visible = useMemo(() => {
    if (!entries) return null
    const q = query.trim().toLowerCase()
    const filtered = q
      ? entries.filter(
          (e) =>
            e.title.toLowerCase().includes(q) ||
            e.topics.some((topic) => topic.toLowerCase().includes(q))
        )
      : entries
    const sorted = [...filtered]
    if (sort === 'name') sorted.sort((a, b) => a.title.localeCompare(b.title, lang))
    else if (sort === 'size') sorted.sort((a, b) => b.nodeCount - a.nodeCount)
    else sorted.sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))
    return sorted
  }, [entries, query, sort, lang])

  const openMap = (id: string) => navigate(`/dashboard?id=${id}`)

  const startRename = (e: MapEntry) => {
    setConfirmingId(null)
    setRenamingId(e.id)
    setRenameDraft(e.title || '')
  }

  const commitRename = (entry: MapEntry) => {
    const name = renameDraft.trim()
    setRenamingId(null)
    if (!name || name === entry.title) return
    renameMutation.mutate({ entry, name })
  }

  const doDelete = (entry: MapEntry) => {
    setConfirmingId(null)
    deleteMutation.mutate(entry)
  }

  const copyPrompt = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(t.mapsCopied)
    } catch {
      toast.error(t.mapsCopyFailed)
    }
  }

  const prompts = [t.mapsPromptFrench, t.mapsPromptNotes, t.mapsPromptQuiz]

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Header */}
      <div className="sticky top-0 z-10 border-b border-border/60 bg-background/80 backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-5xl items-center gap-2 px-4">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-primary to-violet-500 text-primary-foreground shadow-sm">
            <Network className="h-4 w-4" />
          </div>
          <h1 className="text-sm font-semibold tracking-tight">{t.myMaps}</h1>
          <span className="flex-1" />
          {lastMap && (
            <Button asChild variant="ghost" size="sm" className="h-8 gap-1.5 text-xs max-sm:hidden">
              <Link to={`/dashboard?id=${lastMap.id}`}>
                <ArrowLeft className="h-3.5 w-3.5" />
                <span className="max-w-[160px] truncate">
                  {t.mapsBackTo(lastMap.title || t.mapsUntitled)}
                </span>
              </Link>
            </Button>
          )}
          {anyDue && (
            <Button asChild variant="outline" size="sm" className="h-8 gap-1.5 text-xs">
              <Link to="/review">
                <BookOpen className="h-3.5 w-3.5 text-rose-500" />
                {t.mapsReviewBtn}
              </Link>
            </Button>
          )}
          <Button
            size="sm"
            className="h-8 gap-1.5 text-xs"
            onClick={() => setPickingTemplate(true)}
          >
            <Plus className="h-3.5 w-3.5" />
            {t.newMapBtn}
          </Button>
        </div>
      </div>

      <div className="mx-auto max-w-5xl px-4 py-6">
        {entries !== null && entries.length > 0 && (
          <div className="mb-5 flex flex-wrap items-center gap-3">
            <p className="flex-1 text-sm text-muted-foreground">{t.mapsFolderSubtitle}</p>
            {entries.length > SEARCH_THRESHOLD && (
              <div className="flex items-center gap-2">
                <div className="flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card/60 px-2 focus-within:border-primary/60 focus-within:ring-1 focus-within:ring-primary/40">
                  <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={t.mapsSearchPlaceholder}
                    aria-label={t.mapsSearchPlaceholder}
                    className="w-40 min-w-0 border-0 bg-transparent text-xs outline-none placeholder:text-muted-foreground/60"
                    // The wrapper shows focus instead (the global :focus-visible rule is unlayered).
                    style={{ outline: 'none' }}
                  />
                </div>
                <select
                  value={sort}
                  onChange={(e) => setSort(e.target.value as SortKey)}
                  aria-label={t.mapsSortLabel}
                  className="h-8 rounded-lg border border-border bg-card/60 px-2 text-xs outline-none"
                >
                  <option value="recent">{t.mapsSortRecent}</option>
                  <option value="name">{t.mapsSortName}</option>
                  <option value="size">{t.mapsSortSize}</option>
                </select>
              </div>
            )}
          </div>
        )}

        {visible === null ? (
          <div className="py-16 text-center text-sm text-muted-foreground">{t.mapsLoading}</div>
        ) : entries?.length === 0 ? (
          <div className="mx-auto max-w-xl rounded-2xl border border-border/60 bg-card/40 p-8">
            <h2 className="text-base font-semibold tracking-tight">{t.mapsEmptyTitle}</h2>
            <p className="mt-1.5 text-sm text-muted-foreground">{t.mapsEmptyBody}</p>
            <ul className="mt-5 space-y-2">
              {prompts.map((prompt) => (
                <li
                  key={prompt}
                  className="flex items-center gap-3 rounded-xl border border-border/60 bg-background/60 py-2 pl-3 pr-2"
                >
                  <Sparkles className="h-4 w-4 shrink-0 text-primary" />
                  <span className="flex-1 text-sm">{prompt}</span>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-7 gap-1 rounded-lg text-xs"
                    onClick={() => void copyPrompt(prompt)}
                  >
                    <Copy className="h-3 w-3" />
                    {t.mapsCopy}
                  </Button>
                </li>
              ))}
            </ul>
            <Button
              size="sm"
              className="mt-6 gap-1.5 text-xs"
              onClick={() => setPickingTemplate(true)}
            >
              <Plus className="h-3.5 w-3.5" />
              {t.newMapBtn}
            </Button>
          </div>
        ) : visible.length === 0 ? (
          <div className="py-16 text-center text-sm text-muted-foreground">{t.mapsNoMatch}</div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {visible.map((entry) => {
              const extraTopics = entry.topics.length - 4
              return (
                <div
                  key={entry.id}
                  className={cn(
                    'group relative flex flex-col gap-2 rounded-xl border border-border/50 bg-card/60 p-4 transition-all hover:border-border hover:bg-card hover:shadow-sm focus-within:border-primary/50',
                    busyId === entry.id && 'pointer-events-none opacity-50'
                  )}
                >
                  {/* Title / rename. The title button stretches over the whole
                      card (after:inset-0), so the card opens on click or Enter;
                      the controls below sit above it (relative z-10). */}
                  {renamingId === entry.id ? (
                    <div className="relative z-10 flex items-center gap-1">
                      <input
                        autoFocus
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitRename(entry)
                          if (e.key === 'Escape') setRenamingId(null)
                        }}
                        aria-label={t.mapsRename}
                        className="min-w-0 flex-1 rounded border border-primary/50 bg-background px-1.5 py-0.5 text-sm font-medium outline-none focus:ring-1 focus:ring-primary/50"
                      />
                      <button
                        onClick={() => commitRename(entry)}
                        aria-label={t.save}
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-primary hover:bg-primary/10"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => setRenamingId(null)}
                        aria-label={t.cancel}
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-start gap-2">
                      <button
                        onClick={() => openMap(entry.id)}
                        className="min-w-0 flex-1 truncate text-left text-[15px] font-medium outline-none after:absolute after:inset-0 after:rounded-xl after:content-['']"
                        title={`${entry.title || t.mapsUntitled}\n${t.mapsFileTooltip(entry.file)}`}
                      >
                        {entry.title || t.mapsUntitled}
                      </button>
                      {entry.dueCount > 0 && (
                        <Link
                          to={`/dashboard?id=${entry.id}&review=1`}
                          title={t.mapsDueTooltip(entry.dueCount)}
                          className="relative z-10 shrink-0 rounded-full bg-rose-500/15 px-2 py-0.5 text-[11px] font-medium text-rose-600 hover:bg-rose-500/25 dark:text-rose-400"
                        >
                          {t.mapsDue(entry.dueCount)}
                        </Link>
                      )}
                    </div>
                  )}

                  {/* Top-level topics, so maps can be told apart at a glance */}
                  {entry.topics.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {entry.topics.slice(0, 4).map((topic, i) => (
                        <span
                          key={i}
                          className="max-w-[140px] truncate rounded-md bg-muted/70 px-1.5 py-0.5 text-[11px] text-muted-foreground"
                        >
                          {topic}
                        </span>
                      ))}
                      {extraTopics > 0 && (
                        <span className="px-1 py-0.5 text-[11px] text-muted-foreground/60">
                          {t.mapsMoreTopics(extraTopics)}
                        </span>
                      )}
                    </div>
                  )}

                  {/* Meta + actions */}
                  <div className="mt-auto flex items-center gap-1 pt-1 text-[11px] text-muted-foreground/70">
                    <span className="truncate">
                      {t.mapsNodeCount(entry.nodeCount)}
                      {entry.updatedAt &&
                        ` · ${t.relTimeEdited(relativeTime(entry.updatedAt, lang))}`}
                    </span>
                    <span className="flex-1" />
                    {confirmingId === entry.id ? (
                      <span className="relative z-10 flex items-center gap-1 text-xs text-muted-foreground">
                        {t.confirmDelete}
                        <button
                          onClick={() => doDelete(entry)}
                          className="rounded px-1.5 py-0.5 font-medium text-destructive hover:bg-destructive/10"
                        >
                          {t.confirmYes}
                        </button>
                        <button
                          onClick={() => setConfirmingId(null)}
                          className="rounded px-1.5 py-0.5 hover:bg-muted"
                        >
                          {t.confirmNo}
                        </button>
                      </span>
                    ) : (
                      <span className="relative z-10 flex items-center opacity-60 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                        <button
                          onClick={() => startRename(entry)}
                          aria-label={t.mapsRename}
                          title={t.mapsRename}
                          className="flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => setConfirmingId(entry.id)}
                          aria-label={t.mapsDelete}
                          title={t.mapsDelete}
                          className="flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Template picker */}
      <Dialog open={pickingTemplate} onOpenChange={setPickingTemplate}>
        <DialogContent className="w-[92vw] max-w-lg">
          <DialogHeader>
            <DialogTitle>{t.templatePickTitle}</DialogTitle>
            <DialogDescription>{t.templatePickBody}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 sm:grid-cols-2">
            {TEMPLATE_IDS.map((id) => {
              const info = templateInfo(id, lang)
              const Icon = TEMPLATE_ICONS[id]
              return (
                <button
                  key={id}
                  data-testid={`template-${id}`}
                  disabled={createMutation.isPending}
                  onClick={() => createMutation.mutate(id)}
                  className="flex items-start gap-3 rounded-xl border border-border/60 p-3 text-left transition-colors hover:border-primary/50 hover:bg-primary/5 disabled:opacity-50"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">{info.name}</span>
                    <span className="block text-xs text-muted-foreground">{info.description}</span>
                  </span>
                </button>
              )
            })}
          </div>
        </DialogContent>
      </Dialog>

      {showTour && <OnboardingTour onClose={() => setShowTour(false)} />}
    </div>
  )
}

const TEMPLATE_ICONS: Record<TemplateId, LucideIcon> = {
  blank: FilePlus,
  study: GraduationCap,
  project: Target,
  reading: BookMarked,
  meeting: Users,
}

export default MapsPage

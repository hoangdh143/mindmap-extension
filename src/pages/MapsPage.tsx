/**
 * Maps dashboard: every map in the extension's folder (served by the local
 * extension server). The folder is shared with Claude, so the list refreshes
 * while it is open. Any map can be opened, renamed, or deleted (moved to the
 * folder's .trash) from here.
 */
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { usePageT } from '@/lib/useTranslation'
import { idbRenameMindMap, deleteMindMap } from '@/lib/mindmapStore'
import { listFolderMaps, renameFolderMap, deleteFolderMap } from '@/lib/localFolder'
import { LAST_SESSION_KEY } from '@/state/AppState'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { Network, Plus, Folder, Trash2, Pencil, ArrowLeft, Check, X } from 'lucide-react'

interface MapEntry {
  id: string
  title: string
  /** File name in the folder. */
  file: string
  nodeCount: number
  updatedAt: string | null
}

async function loadFolderEntries(): Promise<MapEntry[]> {
  const maps = await listFolderMaps()
  return maps.map((m) => ({
    id: m.id,
    title: m.title,
    file: m.file,
    nodeCount: m.nodeCount,
    updatedAt: m.modified,
  }))
}

const mapsQueryKey = ['maps'] as const

export function MapsPage() {
  const t = usePageT()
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
  const busyId = renameMutation.isPending
    ? renameMutation.variables.entry.id
    : deleteMutation.isPending
      ? deleteMutation.variables.id
      : null

  const lastSessionId = (() => {
    try {
      return localStorage.getItem(LAST_SESSION_KEY)
    } catch {
      return null
    }
  })()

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

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Header */}
      <div className="sticky top-0 z-10 border-b border-border/60 bg-background/80 backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-5xl items-center gap-3 px-4">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-primary to-violet-500 text-primary-foreground shadow-sm">
            <Network className="h-4 w-4" />
          </div>
          <h1 className="text-sm font-semibold tracking-tight">{t.myMaps}</h1>
          <span className="flex-1" />
          <Button asChild variant="ghost" size="sm" className="h-8 gap-1.5 text-xs">
            <Link to={lastSessionId ? `/dashboard?id=${lastSessionId}` : '/dashboard'}>
              <ArrowLeft className="h-3.5 w-3.5" />
              {t.backToMap}
            </Link>
          </Button>
          <Button size="sm" className="h-8 gap-1.5 text-xs" onClick={() => navigate('/dashboard')}>
            <Plus className="h-3.5 w-3.5" />
            {t.newMapBtn}
          </Button>
        </div>
      </div>

      <div className="mx-auto max-w-5xl px-4 py-6">
        <p className="mb-5 text-sm text-muted-foreground">{t.mapsFolderSubtitle}</p>

        {entries === null ? (
          <div className="py-16 text-center text-sm text-muted-foreground">{t.mapsLoading}</div>
        ) : entries.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border/60 py-16 text-center">
            <Network className="mx-auto mb-3 h-8 w-8 text-muted-foreground/40" />
            <p className="text-sm font-medium">{t.mapsEmpty}</p>
            <p className="mt-1 text-xs text-muted-foreground">{t.mapsEmptyHint}</p>
            <Button
              size="sm"
              className="mt-4 gap-1.5 text-xs"
              onClick={() => navigate('/dashboard')}
            >
              <Plus className="h-3.5 w-3.5" />
              {t.newMapBtn}
            </Button>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {entries.map((entry) => (
              <div
                key={entry.id}
                className={cn(
                  'group relative flex flex-col gap-2 rounded-xl border border-border/50 bg-card/60 p-4 transition-all hover:border-border hover:bg-card hover:shadow-sm',
                  busyId === entry.id && 'pointer-events-none opacity-50'
                )}
              >
                {/* Title / rename */}
                {renamingId === entry.id ? (
                  <div className="flex items-center gap-1">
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
                  <button
                    onClick={() => openMap(entry.id)}
                    className="truncate text-left text-sm font-medium hover:underline"
                    title={entry.title || t.mapsUntitled}
                  >
                    {entry.title || t.mapsUntitled}
                  </button>
                )}

                {/* Storage badges + meta */}
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                  <Badge
                    variant="secondary"
                    className="h-4.5 max-w-full gap-1 px-1.5 text-[10px]"
                    title={entry.file}
                  >
                    <Folder className="h-2.5 w-2.5 shrink-0" />
                    <span className="truncate">{entry.file}</span>
                  </Badge>
                  <span>{t.mapsNodeCount(entry.nodeCount)}</span>
                </div>
                {entry.updatedAt && (
                  <div className="text-[11px] text-muted-foreground/60">
                    {t.mapsUpdated(new Date(entry.updatedAt).toLocaleString())}
                  </div>
                )}

                {/* Actions */}
                <div className="mt-1 flex items-center gap-1 border-t border-border/40 pt-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-7 rounded-lg text-xs"
                    onClick={() => openMap(entry.id)}
                  >
                    {t.mapsOpen}
                  </Button>
                  <span className="flex-1" />
                  {confirmingId === entry.id ? (
                    <span className="flex items-center gap-1 text-xs text-muted-foreground">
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
                    <>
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
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

export default MapsPage

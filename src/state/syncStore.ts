import { create } from 'zustand'
import type { ChangeKind } from '@/lib/treeDiff'

/** How long cards Claude just changed stay highlighted. */
const HIGHLIGHT_MS = 12_000

interface SyncState {
  /** When the map last reached the folder, and who made that version. */
  savedAt: number | null
  savedBy: 'you' | 'claude' | null
  /** Cards Claude changed in its latest edit, highlighted for a while. */
  recent: ReadonlyMap<string, ChangeKind>
  markSaved: (by: 'you' | 'claude') => void
  showRecent: (changes: ReadonlyMap<string, ChangeKind>) => void
  clearRecent: () => void
}

let clearTimer: ReturnType<typeof setTimeout> | undefined

export const useSyncStore = create<SyncState>((set) => ({
  savedAt: null,
  savedBy: null,
  recent: new Map(),
  markSaved: (by) => set({ savedAt: Date.now(), savedBy: by }),
  showRecent: (changes) => {
    clearTimeout(clearTimer)
    set({ recent: changes })
    clearTimer = setTimeout(() => set({ recent: new Map() }), HIGHLIGHT_MS)
  },
  clearRecent: () => {
    clearTimeout(clearTimer)
    set({ recent: new Map() })
  },
}))

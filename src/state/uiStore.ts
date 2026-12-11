import { create } from 'zustand'

export type ViewMode = 'columns' | 'graph'

const VIEW_KEY = 'mindmap_view'

function initialViewMode(): ViewMode {
  if (typeof window === 'undefined') return 'columns'
  try {
    return localStorage.getItem(VIEW_KEY) === 'graph' ? 'graph' : 'columns'
  } catch {
    return 'columns'
  }
}

interface UiState {
  viewMode: ViewMode
  showHelp: boolean
  showOnboarding: boolean
  setViewMode: (viewMode: ViewMode) => void
  toggleView: () => void
  setShowHelp: (showHelp: boolean) => void
  setShowOnboarding: (showOnboarding: boolean) => void
}

export const useUiStore = create<UiState>((set, get) => ({
  viewMode: initialViewMode(),
  showHelp: false,
  showOnboarding: false,
  setViewMode: (viewMode) => {
    try {
      localStorage.setItem(VIEW_KEY, viewMode)
    } catch {
      // Storage may be unavailable; the in-memory preference still works.
    }
    set({ viewMode })
  },
  toggleView: () => get().setViewMode(get().viewMode === 'graph' ? 'columns' : 'graph'),
  setShowHelp: (showHelp) => set({ showHelp }),
  setShowOnboarding: (showOnboarding) => set({ showOnboarding }),
}))

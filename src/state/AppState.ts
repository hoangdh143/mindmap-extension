import { type MindMap, createMindMap } from '../models/MindMap'
import { type Settings, loadSettings } from '../models/Settings'
import type { SearchResult, DueNode, Node } from '../models/Node'
import { preloadMindMapSync } from '../lib/mindmapStore'

export type AppMode = 'normal' | 'rename' | 'search' | 'review' | 'settings'

export interface AppState {
  mindMap: MindMap
  mode: AppMode
  inputText: string
  settings: Settings
  searchResults: SearchResult[]
  searchIndex: number
  reviewQueue: DueNode[]
  reviewSessionTotal: number
  reviewRevealed: boolean
  addChildTrigger: number
  renameTrigger: number
  /** Earlier map trees, newest last, for undo; and undone ones, for redo. */
  past: Node[]
  future: Node[]
}

export const LAST_SESSION_KEY = 'mindmap_last_id'

function preloadMindMap(): MindMap {
  // Pre-seed from the browser copy based on the URL's ?id= so small maps render
  // instantly; the folder copy is loaded by the mount effect.
  try {
    const id = new URLSearchParams(window.location.search).get('id')
    if (id) {
      const preloaded = preloadMindMapSync(id)
      if (preloaded) return preloaded
    }
  } catch {
    /* storage unavailable */
  }
  return createMindMap()
}

export function createInitialState(): AppState {
  return {
    mindMap: preloadMindMap(),
    mode: 'normal',
    inputText: '',
    settings: loadSettings(),
    searchResults: [],
    searchIndex: 0,
    reviewQueue: [],
    reviewSessionTotal: 0,
    reviewRevealed: false,
    addChildTrigger: 0,
    renameTrigger: 0,
    past: [],
    future: [],
  }
}

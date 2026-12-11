/**
 * The app context and its hook, kept apart from AppProvider so that module
 * only exports components (React fast refresh needs that).
 */
import { createContext, useContext } from 'react'
import type { AppState, AppMode } from './AppState'
import type { Settings } from '../models/Settings'
import type { Attachment } from '../models/Attachment'
import type { Lang } from '@/lib/i18n'

export interface AppContextValue {
  state: AppState
  /** Undo / redo the last change to the map (yours or Claude's). */
  undo: () => void
  redo: () => void
  /** Select the card at `path` (child indexes from the root), showing its column. */
  goToCard: (path: number[]) => void
  // Navigation
  navDown: () => void
  navUp: () => void
  navEnter: () => void
  navBack: () => void
  navRoot: () => void
  navFirst: () => void
  navLast: () => void
  navPageUp: () => void
  navPageDown: () => void
  navTo: (path: number[]) => void
  clickNode: (path: number[], childIndex: number) => void
  // Editing
  renameRoot: (title: string) => void
  startAddChild: () => void
  startRename: () => void
  startEditNode: () => void
  confirmInput: () => void
  cancelInput: () => void
  deleteNode: () => void
  saveNodeEdit: (title: string, note: string, attachments: Attachment[]) => void
  // Direct node actions (by path — no prior selection needed)
  addChildToNode: (parentPath: number[], index: number) => void
  editNodeAtPath: (parentPath: number[], index: number) => void
  deleteNodeAtPath: (parentPath: number[], index: number) => void
  addNodeAtLevel: (parentPath: number[]) => void
  saveNodeAtPath: (path: number[], title: string, note: string, attachments: Attachment[]) => void
  addNodeAtPath: (
    parentPath: number[],
    title: string,
    note?: string,
    attachments?: Attachment[]
  ) => void
  reorderNode: (parentPath: number[], fromIndex: number, toIndex: number) => void
  moveNode: (
    fromParentPath: number[],
    fromIndex: number,
    toParentPath: number[],
    toIndex: number
  ) => void
  setNodeTags: (path: number[], tags: string[]) => void
  openOrCreateCard: (term: string, parentPath: number[]) => void
  // Review
  startReview: () => void
  reviewRate: (quality: number) => void
  toggleReveal: () => void
  markAsLearned: () => void
  // Search
  startSearch: () => void
  doSearch: (query: string) => void
  nextResult: () => void
  prevResult: () => void
  // Bookmarks
  toggleBookmark: (nodeId: string, title: string) => void
  removeBookmark: (nodeId: string) => void
  goToBookmark: (nodeId: string) => void
  // File
  importFile: (data: string | ArrayBuffer) => Promise<void>
  mergeImport: (data: string | ArrayBuffer) => Promise<void>
  exportFile: () => Promise<Blob>
  // Settings
  openSettings: () => void
  updateSettings: (s: Settings) => void
  previewLang: Lang | null
  setPreviewLang: (lang: Lang | null) => void
  // Mode
  setMode: (mode: AppMode) => void
  setInput: (text: string) => void
}

export const AppContext = createContext<AppContextValue | null>(null)

/** App state and actions. Only valid inside <AppProvider>. */
export function useApp(): AppContextValue {
  const value = useContext(AppContext)
  if (!value) throw new Error('useApp must be used inside <AppProvider>')
  return value
}

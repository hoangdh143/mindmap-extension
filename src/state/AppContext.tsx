import type React from 'react'
import { useCallback, useRef, useEffect, useState } from 'react'
import { useStore } from 'zustand'
import { createStore, type StoreApi } from 'zustand/vanilla'
import { useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { getT, type Lang } from '@/lib/i18n'
import { mergeMindMapTrees, trimStack } from '@/lib/mergeMindMap'
import { type AppState, createInitialState, type AppMode, LAST_SESSION_KEY } from './AppState'
import { AppContext, type AppContextValue } from './useApp'
import { persistMindMap, idbGetMindMap, preloadMindMapSync } from '@/lib/mindmapStore'
import {
  type MindMap,
  createMindMap,
  enterChild,
  goUp,
  goToRoot,
  setSelectedChild,
  renameSelected,
  updateSelectedNode,
  deleteSelected,
  navigateToPath,
  updateNodeOnPath,
  reorderChild,
  moveNode as moveNodeInMindMap,
  currentNode,
  selectedNode,
  getNodeAtPath,
  findPathByTitle,
  findPathById,
  toggleBookmark as toggleBookmarkInMindMap,
  removeBookmark as removeBookmarkInMindMap,
} from '../models/MindMap'
import {
  type SearchResult,
  type DueNode,
  searchNode,
  collectDueNodes,
  reviewNode,
  createNode,
} from '../models/Node'
import { type Settings, saveSettings, applyTheme } from '../models/Settings'
import type { Attachment } from '../models/Attachment'
import { normalizeTag } from '@/lib/tags'
import { mindMapRootToZip, parseMindMapFile } from '@/lib/mindmapZip'
import { folderMapVersion, loadFolderMap, saveFolderMap } from '@/lib/localFolder'
import { diffTrees } from '@/lib/treeDiff'
import { useSyncStore } from './syncStore'

const MAX_REVIEW_SESSION = 50
const MAX_HISTORY = 100
/** Days with at least one review, as YYYY-MM-DD (read by the review page's streak). */
const REVIEW_DAYS_KEY = 'mindmap_review_days'

function recordReviewDay() {
  try {
    const today = new Date().toLocaleDateString('en-CA') // YYYY-MM-DD, local time
    const raw: unknown = JSON.parse(localStorage.getItem(REVIEW_DAYS_KEY) ?? '[]')
    const days = Array.isArray(raw) ? raw.filter((d): d is string => typeof d === 'string') : []
    if (days.includes(today)) return
    localStorage.setItem(REVIEW_DAYS_KEY, JSON.stringify([...days, today].slice(-400)))
  } catch {
    // Storage unavailable: the streak just isn't kept.
  }
}

/** The map with a different tree, keeping the selection where it still exists. */
function withRoot(mm: MindMap, root: MindMap['root']): MindMap {
  const stack = trimStack(root, mm.stack)
  const parent = getNodeAtPath(root, stack)
  return {
    ...mm,
    root,
    stack,
    selectedChild: Math.min(mm.selectedChild, Math.max(0, parent.children.length - 1)),
  }
}

type Action =
  /** `history: false` for changes that aren't edits (loading, merging). */
  | { type: 'SET_MINDMAP'; mindMap: MindMap; history?: false }
  | { type: 'UNDO' }
  /** A different map is opening: start from `mindMap` with no history or modes. */
  | { type: 'RESET_SESSION'; mindMap: MindMap }
  | { type: 'REDO' }
  | { type: 'SET_MODE'; mode: AppMode }
  | { type: 'SET_INPUT'; text: string }
  | { type: 'INCREMENT_ADD_CHILD_TRIGGER' }
  | { type: 'INCREMENT_RENAME_TRIGGER' }
  | { type: 'SET_SETTINGS'; settings: Settings }
  | { type: 'SET_SEARCH_RESULTS'; results: SearchResult[]; index: number }
  | { type: 'SET_SEARCH_INDEX'; index: number }
  | { type: 'START_REVIEW'; queue: DueNode[]; sessionTotal: number }
  | { type: 'REVIEW_PASS'; mindMap: MindMap }
  | { type: 'REQUEUE_REVIEW' }
  | { type: 'SET_REVIEW_REVEALED'; revealed: boolean }

function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'SET_MINDMAP': {
      const changed = action.mindMap.root !== state.mindMap.root
      if (!changed || action.history === false) return { ...state, mindMap: action.mindMap }
      return {
        ...state,
        mindMap: action.mindMap,
        past: [...state.past, state.mindMap.root].slice(-MAX_HISTORY),
        future: [],
      }
    }
    case 'RESET_SESSION':
      return {
        ...state,
        mindMap: action.mindMap,
        mode: 'normal',
        inputText: '',
        searchResults: [],
        searchIndex: 0,
        reviewQueue: [],
        reviewSessionTotal: 0,
        reviewRevealed: false,
        past: [],
        future: [],
      }
    case 'UNDO': {
      const root = state.past.at(-1)
      if (!root) return state
      return {
        ...state,
        mindMap: withRoot(state.mindMap, root),
        past: state.past.slice(0, -1),
        future: [...state.future, state.mindMap.root],
      }
    }
    case 'REDO': {
      const root = state.future.at(-1)
      if (!root) return state
      return {
        ...state,
        mindMap: withRoot(state.mindMap, root),
        past: [...state.past, state.mindMap.root],
        future: state.future.slice(0, -1),
      }
    }
    case 'SET_MODE':
      return { ...state, mode: action.mode, inputText: '' }
    case 'SET_INPUT':
      return { ...state, inputText: action.text }
    case 'INCREMENT_ADD_CHILD_TRIGGER':
      return { ...state, addChildTrigger: state.addChildTrigger + 1 }
    case 'INCREMENT_RENAME_TRIGGER':
      return { ...state, renameTrigger: state.renameTrigger + 1 }
    case 'SET_SETTINGS':
      return { ...state, settings: action.settings }
    case 'SET_SEARCH_RESULTS':
      return { ...state, searchResults: action.results, searchIndex: action.index }
    case 'SET_SEARCH_INDEX':
      return { ...state, searchIndex: action.index }
    case 'START_REVIEW':
      return {
        ...state,
        reviewQueue: action.queue,
        reviewSessionTotal: action.sessionTotal,
        reviewRevealed: false,
        mode: 'review',
      }
    case 'REVIEW_PASS': {
      const next = state.reviewQueue.slice(1)
      return {
        ...state,
        mindMap: action.mindMap,
        reviewQueue: next,
        reviewRevealed: false,
        mode: next.length === 0 ? 'normal' : state.mode,
      }
    }
    case 'REQUEUE_REVIEW': {
      const [head, ...rest] = state.reviewQueue
      if (!head) return state
      return { ...state, reviewQueue: [...rest, head], reviewRevealed: false }
    }
    case 'SET_REVIEW_REVEALED':
      return { ...state, reviewRevealed: action.revealed }
    default:
      return state
  }
}

interface AppStore {
  state: AppState
  dispatch: (action: Action) => void
}

function createAppStore(): StoreApi<AppStore> {
  return createStore<AppStore>((set) => ({
    state: createInitialState(),
    dispatch: (action) => set((store) => ({ state: reducer(store.state, action) })),
  }))
}

const appStore = createAppStore()
const dispatch = appStore.getState().dispatch
/** The latest app state, for callbacks (never stale, unlike a render-time closure). */
const getState = (): AppState => appStore.getState().state

// Tell the user what Claude changed, highlight those cards, and offer to
// undo the edit or go to it.
function announceExternalEdit(before: MindMap['root'], after: MindMap['root']) {
  const t = getT(getState().settings.language)
  const { changes, removed } = diffTrees(before, after)
  useSyncStore.getState().showRecent(changes)
  let added = 0
  for (const kind of changes.values()) if (kind === 'added') added++
  const edited = changes.size - added
  const first = changes.keys().next()
  const firstPath = first.done ? null : findPathById(after, first.value)
  toast(t.claudeUpdatedTitle, {
    description: t.claudeUpdatedSummary(added, edited, removed),
    duration: 10_000,
    action: firstPath
      ? {
          label: t.claudeShowMe,
          onClick: () => {
            const mm = getState().mindMap
            const path = findPathById(mm.root, first.done ? '' : first.value)
            if (path) dispatch({ type: 'SET_MINDMAP', mindMap: navigateToPath(mm, path) })
          },
        }
      : undefined,
    cancel: {
      label: t.undo,
      onClick: () => {
        if (getState().mindMap.root === after) {
          dispatch({ type: 'UNDO' })
          useSyncStore.getState().clearRecent()
        }
      },
    },
  })
}

/** Start a review session over the cards due in the open map. */
function beginReview() {
  const s = getState()
  const due = collectDueNodes(s.mindMap.root)
  if (due.length === 0) {
    toast(getT(s.settings.language).noReviewItems)
    return
  }
  // Shuffle so order can't be gamed by positional memory
  const shuffled = [...due].sort(() => Math.random() - 0.5)
  // Cap session size to prevent queue overwhelm
  const queue = shuffled.slice(0, MAX_REVIEW_SESSION)
  dispatch({ type: 'START_REVIEW', queue, sessionTotal: queue.length })
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const state = useStore(appStore, (store) => store.state)
  const [previewLang, setPreviewLang] = useState<Lang | null>(null)

  // ── Mindmap URL persistence ────────────────────────────────────────────────
  // Each mindmap session gets a UUID in the URL (?id=<uuid>). The mindmap is
  // auto-saved (IndexedDB, authoritative; localStorage as a small-map fast-path)
  // under the id and restored on revisit.
  const [searchParams, setSearchParams] = useSearchParams()
  const mindmapIdRef = useRef<string>('')
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Guards the auto-save effect from persisting the empty initial state before
  // the asynchronous IndexedDB restore has had a chance to hydrate it.
  const hydratedRef = useRef(false)
  // Local app (extension build) only: the folder file's version as last loaded
  // or saved, and the root object that version holds. A root that is still the
  // same object has nothing new to write.
  const folderVersionRef = useRef<string | null>(null)
  const folderRootRef = useRef<MindMap['root'] | null>(null)
  const folderSaveRef = useRef<Promise<void>>(Promise.resolve())

  // Effect: Assign a unique ID to this mindmap session via the URL ?id= param.
  // If the URL already has an ID (a shared/bookmarked link, or a reload of an
  // active session), restore that saved mindmap from localStorage/IndexedDB.
  // If not (a bare visit to /dashboard — e.g. opening mindmap.run fresh), always
  // start a brand-new empty mindmap under a fresh UUID. We intentionally do NOT
  // reopen the last active session here.
  useEffect(() => {
    const status = { cancelled: false }
    const existing = searchParams.get('id')

    // The store outlives this component: drop whatever map was open before.
    if (getState().mindMap.root.id !== existing) {
      dispatch({
        type: 'RESET_SESSION',
        mindMap: (existing ? preloadMindMapSync(existing) : null) ?? createMindMap(),
      })
    }
    useSyncStore.getState().clearRecent()

    if (!existing) {
      // Fresh visit with no id → clean, empty mindmap under a new session id.
      const id = crypto.randomUUID()
      setSearchParams({ id }, { replace: true })
      mindmapIdRef.current = id
      localStorage.setItem(LAST_SESSION_KEY, id)
      // No stored data to restore — the initial empty state is already correct,
      // so allow the auto-save effect to start persisting immediately.
      hydratedRef.current = true
      return () => {
        status.cancelled = true
      }
    }

    const id = existing
    mindmapIdRef.current = id
    localStorage.setItem(LAST_SESSION_KEY, id)

    const cardId = new URLSearchParams(window.location.search).get('card')
    const focus = (mm: MindMap): MindMap => {
      const path = cardId ? findPathById(mm.root, cardId) : null
      return path ? navigateToPath(mm, path) : mm
    }
    void (async () => {
      try {
        const [fromFolder, fromBrowser] = await Promise.all([
          loadFolderMap(id),
          idbGetMindMap(id).catch(() => null),
        ])
        if (status.cancelled) return
        if (fromFolder) {
          folderVersionRef.current = fromFolder.version
          // A browser copy newer than the file holds edits that never reached
          // the folder (the tab closed inside the save delay): keep those, and
          // the save effect writes them out.
          const browserTime = Date.parse(fromBrowser?.updatedAt ?? '') || 0
          if (fromBrowser?.root && browserTime > Number(fromFolder.version)) {
            dispatch({ type: 'SET_MINDMAP', mindMap: focus(fromBrowser), history: false })
          } else {
            folderRootRef.current = fromFolder.mindMap.root
            dispatch({ type: 'SET_MINDMAP', mindMap: focus(fromFolder.mindMap), history: false })
          }
        } else if (fromBrowser?.root) {
          dispatch({ type: 'SET_MINDMAP', mindMap: focus(fromBrowser), history: false })
        }
      } catch (e) {
        if (!status.cancelled)
          toast.error(getT(getState().settings.language).localFolderLoadFailed(String(e)))
      } finally {
        if (!status.cancelled) {
          hydratedRef.current = true
          // `?review=1` (from the maps or review page): start reviewing right away.
          if (new URLSearchParams(window.location.search).get('review') === '1') {
            // Through the router, so its copy of the URL drops the flag too.
            setSearchParams(
              (prev) => {
                const next = new URLSearchParams(prev)
                next.delete('review')
                return next
              },
              { replace: true }
            )
            beginReview()
          }
          // Write out anything the folder doesn't have yet (a newer browser
          // copy, or a map the folder lost).
          if (
            getState().mindMap.root !== folderRootRef.current &&
            getState().mindMap.root.children.length > 0
          ) {
            void saveToFolder()
          }
        }
      }
    })()
    return () => {
      status.cancelled = true
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Effect: Auto-save the mindmap on every change (debounced 500 ms) to IndexedDB
  // (authoritative) plus a localStorage fast-path copy when small enough.
  // Also flush on page unload so a quick reload never loses pending changes.
  useEffect(() => {
    const id = mindmapIdRef.current
    if (!id) return
    // Don't persist until the initial async restore has finished — otherwise the
    // empty initial state could clobber a large map still loading from IndexedDB.
    if (!hydratedRef.current) return
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(() => {
      void persistMindMap(id, getState().mindMap)
    }, 500)

    const handleBeforeUnload = () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
      }
      // The localStorage portion of persistMindMap runs synchronously, so small
      // maps still flush here; large maps rely on the debounced IndexedDB write.
      // Read from the ref instead of this effect's render-time closure. A user
      // can save an inline edit and immediately reload before the new effect has
      // installed its listener; the ref already points at the latest render.
      void persistMindMap(id, getState().mindMap)
    }
    window.addEventListener('beforeunload', handleBeforeUnload)

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload)
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
      }
    }
  }, [state.mindMap])

  // ── Folder sync (local app only) ───────────────────────────────────────────
  // Every change to the tree is written to the extension's folder (debounced),
  // and changes made there by Claude are pulled in while the map is open.
  const saveToFolder = useCallback((): Promise<void> => {
    const run = async () => {
      const id = mindmapIdRef.current
      const root = getState().mindMap.root
      if (!id || root === folderRootRef.current) return
      const t = getT(getState().settings.language)
      try {
        let saved = root
        let result = await saveFolderMap(id, saved, folderVersionRef.current)
        if (!result.ok) {
          // The file changed since we loaded it (Claude edited it). Fold our
          // edits into its version, keeping both, and write the result.
          const fresh = await loadFolderMap(id)
          if (!fresh) {
            folderVersionRef.current = null
          } else {
            const s = getState()
            const merged = mergeMindMapTrees(fresh.mindMap.root, s.mindMap.root)
            const stack = trimStack(merged, s.mindMap.stack)
            const parent = getNodeAtPath(merged, stack)
            dispatch({
              type: 'SET_MINDMAP',
              history: false,
              mindMap: {
                ...s.mindMap,
                root: merged,
                stack,
                selectedChild: Math.min(
                  s.mindMap.selectedChild,
                  Math.max(0, parent.children.length - 1)
                ),
              },
            })
            folderVersionRef.current = fresh.version
            toast.message(t.localFolderMerged)
          }
          saved = getState().mindMap.root
          result = await saveFolderMap(id, saved, folderVersionRef.current)
          if (!result.ok) return
        }
        folderVersionRef.current = result.version
        folderRootRef.current = saved
        useSyncStore.getState().markSaved('you')
      } catch (e) {
        toast.error(t.localFolderSaveFailed(String(e)))
      }
    }
    // One save at a time, in order, so versions never cross.
    folderSaveRef.current = folderSaveRef.current.then(run, run)
    return folderSaveRef.current
  }, [])

  useEffect(() => {
    if (!hydratedRef.current) return
    if (state.mindMap.root === folderRootRef.current) return
    const timer = setTimeout(() => void saveToFolder(), 800)
    return () => clearTimeout(timer)
  }, [state.mindMap.root, saveToFolder])

  useEffect(() => {
    let busy = false
    const poll = async () => {
      const id = mindmapIdRef.current
      if (busy || !id || !hydratedRef.current || document.hidden) return
      // Unsaved local edits: the next save reconciles with the file instead.
      if (getState().mindMap.root !== folderRootRef.current) return
      busy = true
      try {
        const version = await folderMapVersion(id)
        if (!version || version === folderVersionRef.current) return
        await folderSaveRef.current
        const fresh = await loadFolderMap(id)
        if (!fresh || getState().mindMap.root !== folderRootRef.current) return
        const s = getState()
        const before = s.mindMap.root
        folderVersionRef.current = fresh.version
        folderRootRef.current = fresh.mindMap.root
        // Recorded in the undo history, so Claude's edit can be undone.
        dispatch({ type: 'SET_MINDMAP', mindMap: withRoot(s.mindMap, fresh.mindMap.root) })
        useSyncStore.getState().markSaved('claude')
        announceExternalEdit(before, fresh.mindMap.root)
      } catch {
        // Extension not reachable right now; try again on the next tick.
      } finally {
        busy = false
      }
    }
    const timer = setInterval(() => void poll(), 2500)
    return () => clearInterval(timer)
  }, [])

  // ── Focused-card ↔ URL sync ────────────────────────────────────────────────
  // The selected card's id is mirrored into the URL as ?card=<id>. Normal
  // navigation (arrows, clicks) updates it with `replace` so it never floods
  // history; subscript clicks push a new entry (see openOrCreateCard) so the
  // browser Back button returns to the previously focused card.
  const selectedCardId = selectedNode(state.mindMap)?.id ?? null

  // State → URL (replace): keep ?card current as the selection moves.
  useEffect(() => {
    if (!hydratedRef.current) return
    const id = mindmapIdRef.current
    if (!id) return
    if (searchParams.get('card') === (selectedCardId ?? null)) return
    const next = new URLSearchParams(searchParams)
    next.delete('review') // a one-time request, handled on load
    next.set('id', id)
    if (selectedCardId) next.set('card', selectedCardId)
    else next.delete('card')
    setSearchParams(next, { replace: true })
  }, [selectedCardId]) // eslint-disable-line react-hooks/exhaustive-deps

  // URL → State: the browser Back/Forward buttons fire `popstate` (pushState /
  // replaceState do not), so a dedicated listener is the reliable way to re-focus
  // the card the URL now points at. Guarded by id equality so it can't loop with
  // the effect above.
  useEffect(() => {
    const onPopState = () => {
      if (!hydratedRef.current) return
      const card = new URLSearchParams(window.location.search).get('card')
      if (!card) return
      const mm = getState().mindMap
      if (selectedNode(mm)?.id === card) return
      const path = findPathById(mm.root, card)
      if (path) dispatch({ type: 'SET_MINDMAP', mindMap: navigateToPath(mm, path) })
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  const navDown = useCallback(() => {
    const s = getState()
    dispatch({
      type: 'SET_MINDMAP',
      mindMap: setSelectedChild(s.mindMap, s.mindMap.selectedChild + 1),
    })
  }, [])

  const navUp = useCallback(() => {
    const s = getState()
    dispatch({
      type: 'SET_MINDMAP',
      mindMap: setSelectedChild(s.mindMap, s.mindMap.selectedChild - 1),
    })
  }, [])

  const navEnter = useCallback(() => {
    const s = getState()
    dispatch({ type: 'SET_MINDMAP', mindMap: enterChild(s.mindMap) })
  }, [])

  const navBack = useCallback(() => {
    const s = getState()
    dispatch({ type: 'SET_MINDMAP', mindMap: goUp(s.mindMap) })
  }, [])

  const navRoot = useCallback(() => {
    const s = getState()
    dispatch({ type: 'SET_MINDMAP', mindMap: goToRoot(s.mindMap) })
  }, [])

  const navFirst = useCallback(() => {
    const s = getState()
    dispatch({ type: 'SET_MINDMAP', mindMap: setSelectedChild(s.mindMap, 0) })
  }, [])

  const navLast = useCallback(() => {
    const s = getState()
    const node = currentNode(s.mindMap)
    dispatch({
      type: 'SET_MINDMAP',
      mindMap: setSelectedChild(s.mindMap, node.children.length - 1),
    })
  }, [])

  const navPageUp = useCallback(() => {
    const s = getState()
    dispatch({
      type: 'SET_MINDMAP',
      mindMap: setSelectedChild(s.mindMap, s.mindMap.selectedChild - 10),
    })
  }, [])

  const navPageDown = useCallback(() => {
    const s = getState()
    dispatch({
      type: 'SET_MINDMAP',
      mindMap: setSelectedChild(s.mindMap, s.mindMap.selectedChild + 10),
    })
  }, [])

  const navTo = useCallback((path: number[]) => {
    const s = getState()
    dispatch({ type: 'SET_MINDMAP', mindMap: navigateToPath(s.mindMap, path) })
  }, [])

  const clickNode = useCallback((parentPath: number[], childIndex: number) => {
    const s = getState()
    const mm = navigateToPath(s.mindMap, [...parentPath, childIndex])
    dispatch({ type: 'SET_MINDMAP', mindMap: mm })
  }, [])

  // Push a new history entry pointing at `cardId` so the browser Back button
  // returns to the card the user was on before following a cross-link.
  const pushCardUrl = useCallback(
    (cardId: string) => {
      const id = mindmapIdRef.current
      if (!id) return
      setSearchParams({ id, card: cardId }, { replace: false })
    },
    [setSearchParams]
  )

  // Follow a [[term]] cross-link: navigate to the card titled `term` if one
  // exists anywhere in the tree, otherwise create it as a child of `parentPath`
  // (the card whose note contains the link) and navigate there. The jump is
  // pushed onto history so Back returns to the originating card.
  const openOrCreateCard = useCallback(
    (term: string, parentPath: number[]) => {
      const s = getState()
      const existing = findPathByTitle(s.mindMap.root, term)
      if (existing) {
        dispatch({ type: 'SET_MINDMAP', mindMap: navigateToPath(s.mindMap, existing) })
        pushCardUrl(getNodeAtPath(s.mindMap.root, existing).id)
        return
      }
      const parent = getNodeAtPath(s.mindMap.root, parentPath)
      const newIndex = parent.children.length
      const newNode = createNode(term.trim())
      const withChild = updateNodeOnPath(s.mindMap, parentPath, (p) => ({
        ...p,
        children: [...p.children, newNode],
      }))
      dispatch({
        type: 'SET_MINDMAP',
        mindMap: navigateToPath(withChild, [...parentPath, newIndex]),
      })
      pushCardUrl(newNode.id)
    },
    [pushCardUrl]
  )

  const startAddChild = useCallback(() => {
    dispatch({ type: 'INCREMENT_ADD_CHILD_TRIGGER' })
  }, [])

  const renameRoot = useCallback((title: string) => {
    const s = getState()
    const trimmed = title.trim()
    if (!trimmed) return
    dispatch({
      type: 'SET_MINDMAP',
      mindMap: { ...s.mindMap, root: { ...s.mindMap.root, title: trimmed } },
    })
  }, [])

  const startRename = useCallback(() => {
    const s = getState()
    const node = currentNode(s.mindMap)
    const sel = node.children[s.mindMap.selectedChild]
    if (!sel) return
    dispatch({ type: 'INCREMENT_RENAME_TRIGGER' })
  }, [])

  const startEditNode = useCallback(() => {
    // editing is now fully inline in the node card
  }, [])

  const saveNodeEdit = useCallback((title: string, note: string, attachments: Attachment[]) => {
    const s = getState()
    if (!title.trim()) return
    dispatch({
      type: 'SET_MINDMAP',
      mindMap: updateSelectedNode(s.mindMap, title.trim(), note, attachments),
    })
    dispatch({ type: 'SET_MODE', mode: 'normal' })
  }, [])

  const confirmInput = useCallback(() => {
    const s = getState()
    const text = s.inputText.trim()
    if (!text) {
      dispatch({ type: 'SET_MODE', mode: 'normal' })
      return
    }
    if (s.mode === 'rename') {
      dispatch({ type: 'SET_MINDMAP', mindMap: renameSelected(s.mindMap, text) })
    }
    dispatch({ type: 'SET_MODE', mode: 'normal' })
  }, [])

  const cancelInput = useCallback(() => {
    dispatch({ type: 'SET_MODE', mode: 'normal' })
  }, [])

  const deleteNode = useCallback(() => {
    const s = getState()
    const node = currentNode(s.mindMap)
    if (node.children.length === 0) return
    const toDelete = node.children[s.mindMap.selectedChild]
    if (!toDelete) return
    dispatch({ type: 'SET_MINDMAP', mindMap: deleteSelected(s.mindMap) })
    toast(`Deleted "${toDelete.title}"`, {
      action: {
        label: getT(getState().settings.language).undo,
        onClick: () => dispatch({ type: 'UNDO' }),
      },
    })
  }, [])

  const startReview = useCallback(() => beginReview(), [])

  const reviewRate = useCallback((quality: number) => {
    const s = getState()
    const item = s.reviewQueue[0]
    if (!item) return
    if (quality < 3) {
      // "Again" — keep the node unchanged, requeue at the back for this session
      dispatch({ type: 'REQUEUE_REVIEW' })
    } else {
      // Success — update SRS data and retire from queue
      const updated = updateNodeOnPath(s.mindMap, item.path, (n) => reviewNode(n, quality))
      dispatch({ type: 'REVIEW_PASS', mindMap: updated })
    }
    recordReviewDay()
  }, [])

  const toggleReveal = useCallback(() => {
    const s = getState()
    dispatch({ type: 'SET_REVIEW_REVEALED', revealed: !s.reviewRevealed })
  }, [])

  const markAsLearned = useCallback(() => {
    const s = getState()
    const selPath = [...s.mindMap.stack, s.mindMap.selectedChild]
    const updated = updateNodeOnPath(s.mindMap, selPath, (n) => ({
      ...n,
      lastReviewed: new Date().toISOString(),
      interval: 1,
      reviewCount: 0,
    }))
    dispatch({ type: 'SET_MINDMAP', mindMap: updated })
    toast(getT(s.settings.language).markedAsLearned)
  }, [])

  const goToCard = useCallback((path: number[]) => {
    dispatch({ type: 'SET_MINDMAP', mindMap: navigateToPath(getState().mindMap, path) })
  }, [])

  const undo = useCallback(() => dispatch({ type: 'UNDO' }), [])
  const redo = useCallback(() => dispatch({ type: 'REDO' }), [])

  const startSearch = useCallback(() => {
    dispatch({ type: 'SET_MODE', mode: 'search' })
  }, [])

  const doSearch = useCallback((query: string) => {
    const s = getState()
    if (!query.trim()) return
    const q = query.toLowerCase()
    const results = searchNode(s.mindMap.root, query)
    // Title matches rise to the top; note-only matches follow in tree order
    results.sort((a, b) => {
      const aTitle = a.title.toLowerCase().includes(q)
      const bTitle = b.title.toLowerCase().includes(q)
      return aTitle === bTitle ? 0 : aTitle ? -1 : 1
    })
    dispatch({ type: 'SET_SEARCH_RESULTS', results, index: 0 })
    const first = results[0]
    if (first) dispatch({ type: 'SET_MINDMAP', mindMap: navigateToPath(s.mindMap, first.path) })
  }, [])

  const nextResult = useCallback(() => {
    const s = getState()
    if (s.searchResults.length === 0) return
    const next = (s.searchIndex + 1) % s.searchResults.length
    const result = s.searchResults[next]
    if (!result) return
    dispatch({ type: 'SET_SEARCH_INDEX', index: next })
    dispatch({ type: 'SET_MINDMAP', mindMap: navigateToPath(s.mindMap, result.path) })
  }, [])

  const prevResult = useCallback(() => {
    const s = getState()
    if (s.searchResults.length === 0) return
    const prev = (s.searchIndex - 1 + s.searchResults.length) % s.searchResults.length
    const result = s.searchResults[prev]
    if (!result) return
    dispatch({ type: 'SET_SEARCH_INDEX', index: prev })
    dispatch({ type: 'SET_MINDMAP', mindMap: navigateToPath(s.mindMap, result.path) })
  }, [])

  const toggleBookmark = useCallback((nodeId: string, title: string) => {
    const s = getState()
    const wasBookmarked = (s.mindMap.bookmarks ?? []).some((b) => b.nodeId === nodeId)
    dispatch({ type: 'SET_MINDMAP', mindMap: toggleBookmarkInMindMap(s.mindMap, nodeId, title) })
    const tr = getT(s.settings.language)
    toast(wasBookmarked ? tr.bookmarkRemoved : tr.bookmarkAdded(title))
  }, [])

  const removeBookmark = useCallback((nodeId: string) => {
    const s = getState()
    dispatch({ type: 'SET_MINDMAP', mindMap: removeBookmarkInMindMap(s.mindMap, nodeId) })
  }, [])

  // Jump to a bookmarked card by its node id. If the node was deleted since it
  // was bookmarked, tell the user and drop the dangling bookmark.
  const goToBookmark = useCallback((nodeId: string) => {
    const s = getState()
    const path = findPathById(s.mindMap.root, nodeId)
    if (!path) {
      toast(getT(s.settings.language).bookmarkMissing)
      dispatch({ type: 'SET_MINDMAP', mindMap: removeBookmarkInMindMap(s.mindMap, nodeId) })
      return
    }
    dispatch({ type: 'SET_MINDMAP', mindMap: navigateToPath(s.mindMap, path) })
  }, [])

  const importFile = useCallback(async (data: string | ArrayBuffer): Promise<void> => {
    try {
      const root = await parseMindMapFile(data)
      const newMindMap: MindMap = {
        root,
        stack: [],
        selectedChild: 0,
        cursorHistory: {},
      }
      dispatch({ type: 'SET_MINDMAP', mindMap: newMindMap })
      dispatch({ type: 'SET_MODE', mode: 'normal' })
      // Persist immediately (IndexedDB-backed, so large maps with image attachments
      // are stored even though they exceed the localStorage quota) so a browser
      // reload right after loading always restores this mindmap.
      hydratedRef.current = true
      const id = mindmapIdRef.current
      if (id) {
        try {
          await persistMindMap(id, newMindMap)
        } catch {
          /* IndexedDB unavailable */
        }
      }
    } catch {
      toast.error(getT(getState().settings.language).invalidJson)
    }
  }, [])

  const mergeImport = useCallback(async (data: string | ArrayBuffer): Promise<void> => {
    try {
      const remoteRoot = await parseMindMapFile(data)
      const s = getState()
      const mergedRoot = mergeMindMapTrees(remoteRoot, s.mindMap.root)
      const validStack = trimStack(mergedRoot, s.mindMap.stack)
      const nodeAtStack = getNodeAtPath(mergedRoot, validStack)
      const safeSelected = Math.min(
        s.mindMap.selectedChild,
        Math.max(0, nodeAtStack.children.length - 1)
      )

      const mergedMindMap: MindMap = {
        ...s.mindMap,
        root: mergedRoot,
        stack: validStack,
        selectedChild: safeSelected,
      }
      dispatch({ type: 'SET_MINDMAP', mindMap: mergedMindMap })
      hydratedRef.current = true
      const id = mindmapIdRef.current
      if (id) {
        try {
          await persistMindMap(id, mergedMindMap)
        } catch {
          /* IndexedDB unavailable */
        }
      }
    } catch {
      toast.error(getT(getState().settings.language).invalidJson)
    }
  }, [])

  const exportFile = useCallback(async (): Promise<Blob> => {
    return mindMapRootToZip(getState().mindMap.root)
  }, [])

  const openSettings = useCallback(() => {
    dispatch({ type: 'SET_MODE', mode: 'settings' })
  }, [])

  const updateSettings = useCallback((s: Settings) => {
    saveSettings(s)
    dispatch({ type: 'SET_SETTINGS', settings: s })
    applyTheme(s)
  }, [])

  const setMode = useCallback((mode: AppMode) => {
    dispatch({ type: 'SET_MODE', mode })
  }, [])

  const setInput = useCallback((text: string) => {
    dispatch({ type: 'SET_INPUT', text })
  }, [])

  const addChildToNode = useCallback((parentPath: number[], index: number) => {
    const s = getState()
    const nodePath = [...parentPath, index]
    const remembered = s.mindMap.cursorHistory[nodePath.join(',')]
    dispatch({
      type: 'SET_MINDMAP',
      mindMap: {
        ...s.mindMap,
        stack: nodePath,
        selectedChild: remembered ?? 0,
        cursorHistory: { ...s.mindMap.cursorHistory, [parentPath.join(',')]: index },
      },
    })
    dispatch({ type: 'INCREMENT_ADD_CHILD_TRIGGER' })
  }, [])

  const editNodeAtPath = useCallback((parentPath: number[], index: number) => {
    const s = getState()
    dispatch({ type: 'SET_MINDMAP', mindMap: navigateToPath(s.mindMap, [...parentPath, index]) })
  }, [])

  const deleteNodeAtPath = useCallback((parentPath: number[], index: number) => {
    const s = getState()
    const mm = navigateToPath(s.mindMap, [...parentPath, index])
    const node = currentNode(mm)
    const toDelete = node.children[mm.selectedChild]
    if (!toDelete) return
    dispatch({ type: 'SET_MINDMAP', mindMap: deleteSelected(mm) })
    toast(`Deleted "${toDelete.title}"`, {
      action: {
        label: getT(getState().settings.language).undo,
        onClick: () => dispatch({ type: 'UNDO' }),
      },
    })
  }, [])

  const addNodeAtLevel = useCallback((parentPath: number[]) => {
    const s = getState()
    dispatch({ type: 'SET_MINDMAP', mindMap: { ...s.mindMap, stack: parentPath } })
    dispatch({ type: 'INCREMENT_ADD_CHILD_TRIGGER' })
  }, [])

  const saveNodeAtPath = useCallback(
    (path: number[], title: string, note: string, attachments: Attachment[]) => {
      if (!title.trim()) return
      dispatch({
        type: 'SET_MINDMAP',
        mindMap: updateNodeOnPath(getState().mindMap, path, (n) => ({
          ...n,
          title: title.trim(),
          note,
          attachments,
        })),
      })
    },
    []
  )

  const addNodeAtPath = useCallback(
    (parentPath: number[], title: string, note?: string, attachments?: Attachment[]) => {
      if (!title.trim()) return
      const newNode = {
        ...createNode(title.trim()),
        note: note ?? '',
        attachments: attachments ?? [],
      }
      const currentMM = getState().mindMap
      const newIndex = getNodeAtPath(currentMM.root, parentPath).children.length
      const updatedMM = updateNodeOnPath(currentMM, parentPath, (parent) => ({
        ...parent,
        children: [...parent.children, newNode],
      }))
      // Move selection to the newly added node when adding to the currently focused parent
      const isCurrentParent = currentMM.stack.join(',') === parentPath.join(',')
      dispatch({
        type: 'SET_MINDMAP',
        mindMap: isCurrentParent ? { ...updatedMM, selectedChild: newIndex } : updatedMM,
      })
    },
    []
  )

  const reorderNode = useCallback((parentPath: number[], fromIndex: number, toIndex: number) => {
    dispatch({
      type: 'SET_MINDMAP',
      mindMap: reorderChild(getState().mindMap, parentPath, fromIndex, toIndex),
    })
  }, [])

  const moveNode = useCallback(
    (fromParentPath: number[], fromIndex: number, toParentPath: number[], toIndex: number) => {
      dispatch({
        type: 'SET_MINDMAP',
        mindMap: moveNodeInMindMap(
          getState().mindMap,
          fromParentPath,
          fromIndex,
          toParentPath,
          toIndex
        ),
      })
    },
    []
  )

  const setNodeTags = useCallback((path: number[], tags: string[]) => {
    const cleaned = [...new Set(tags.map(normalizeTag).filter(Boolean))]
    dispatch({
      type: 'SET_MINDMAP',
      mindMap: updateNodeOnPath(getState().mindMap, path, (n) => ({ ...n, tags: cleaned })),
    })
  }, [])

  const value: AppContextValue = {
    state,
    undo,
    redo,
    goToCard,
    navDown,
    navUp,
    navEnter,
    navBack,
    navRoot,
    navFirst,
    navLast,
    navPageUp,
    navPageDown,
    navTo,
    clickNode,
    openOrCreateCard,
    renameRoot,
    startAddChild,
    startRename,
    startEditNode,
    confirmInput,
    cancelInput,
    deleteNode,
    saveNodeEdit,
    addChildToNode,
    editNodeAtPath,
    deleteNodeAtPath,
    addNodeAtLevel,
    saveNodeAtPath,
    addNodeAtPath,
    reorderNode,
    moveNode,
    setNodeTags,
    startReview,
    reviewRate,
    toggleReveal,
    markAsLearned,
    startSearch,
    doSearch,
    nextResult,
    prevResult,
    toggleBookmark,
    removeBookmark,
    goToBookmark,
    importFile,
    mergeImport,
    exportFile,
    openSettings,
    updateSettings,
    previewLang,
    setPreviewLang,
    setMode,
    setInput,
  }

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

import { useEffect, useCallback, useState, lazy, Suspense } from 'react'
import { useApp } from './state/useApp'
import { currentNode } from './models/MindMap'
import { Columns } from './components/Columns'
import { OutlineView } from './components/OutlineView'
import { Toolbar } from './components/Toolbar'
import { CommandPalette } from './components/CommandPalette'
import { ReviewDialog } from './components/ReviewDialog'
const SettingsDialog = lazy(() =>
  import('./components/SettingsDialog').then((m) => ({ default: m.SettingsDialog }))
)
// Lazy: the graph view pulls in d3-hierarchy/d3-quadtree. Keep it out of the
// startup bundle so e-readers and low-power devices that never open it boot fast.
const GraphView = lazy(() =>
  import('./components/GraphView').then((m) => ({ default: m.GraphView }))
)

import { KeyboardHelpModal } from './components/KeyboardHelpModal'
import { OnboardingTour, ONBOARDING_KEY } from './components/OnboardingTour'
import { useUiStore } from './state/uiStore'

// Fixes A1–A4: only treat a keypress as a global shortcut if focus is
// on the body / map area, never on a control that has its own meaning.
function isTextEditable(el: HTMLElement | null): boolean {
  if (!el) return false
  if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true
  if (el.isContentEditable) return true
  return false
}

function isInteractiveControl(el: HTMLElement | null): boolean {
  if (!el) return false
  // Buttons/links shouldn't have shortcuts like "R" / Backspace hijacked away from them.
  return el.closest('button, a, [role="button"], [role="menuitem"], [role="tab"]') !== null
}

export function App() {
  const {
    state,
    navDown,
    navUp,
    navEnter,
    navBack,
    navRoot,
    navFirst,
    navLast,
    navPageUp,
    navPageDown,
    startAddChild,
    startRename,
    deleteNode,
    startSearch,
    nextResult,
    prevResult,
    undo,
    redo,
  } = useApp()
  const { mode, mindMap } = state
  const {
    viewMode,
    showHelp,
    showOnboarding,
    setViewMode,
    toggleView,
    setShowHelp,
    setShowOnboarding,
  } = useUiStore()

  const [showPalette, setShowPalette] = useState(false)

  useEffect(() => {
    if (localStorage.getItem(ONBOARDING_KEY)) return
    // Skip the welcome tour under automation unless a test explicitly opts in.
    if (navigator.webdriver && !localStorage.getItem('mindmap_show_tour')) return
    setShowOnboarding(true)
  }, [setShowOnboarding])

  const hasSelection = currentNode(mindMap).children.length > 0 && mindMap.selectedChild >= 0

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (isTextEditable(target)) return

      const isModal = mode === 'settings' || mode === 'review'
      const isInput = mode === 'rename' || mode === 'search'
      if (isModal || isInput) return
      if (showHelp || showOnboarding) {
        // Let dialog handle its own keys
        if (e.key === '?') return
        return
      }

      const key = e.key
      const ctrl = e.ctrlKey || e.metaKey

      // Global combos
      if (ctrl && (key === 'z' || key === 'Z')) {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
        return
      }
      if (ctrl && key === 'y') {
        e.preventDefault()
        redo()
        return
      }
      if (ctrl && key === 'f') {
        e.preventDefault()
        startSearch()
        return
      }
      // "/" opens search (documented alias for Ctrl+F)
      if (key === '/' && !ctrl && !isInteractiveControl(target)) {
        e.preventDefault()
        startSearch()
        return
      }
      if (ctrl && key === 'Home') {
        e.preventDefault()
        navRoot()
        return
      }
      if (key === 'F3') {
        e.preventDefault()
        if (e.shiftKey) prevResult()
        else nextResult()
        return
      }
      if (key === '?') {
        e.preventDefault()
        setShowHelp(true)
        return
      }
      // N adds a node to the focused column (works on an empty map too — no selection required)
      if ((key === 'n' || key === 'N') && !isInteractiveControl(target)) {
        e.preventDefault()
        startAddChild()
        return
      }
      // O toggles the outline view
      if ((key === 'o' || key === 'O') && !ctrl && !isInteractiveControl(target)) {
        e.preventDefault()
        setViewMode(useUiStore.getState().viewMode === 'outline' ? 'columns' : 'outline')
        return
      }
      // G toggles between the column view and the graph view
      if ((key === 'g' || key === 'G') && !ctrl && !isInteractiveControl(target)) {
        e.preventDefault()
        toggleView()
        return
      }

      // Navigation keys (arrows + vim h/j/k/l)
      switch (key) {
        case 'ArrowDown':
        case 'j':
          e.preventDefault()
          navDown()
          return
        case 'ArrowUp':
        case 'k':
          e.preventDefault()
          navUp()
          return
        case 'ArrowRight':
        case 'l':
          e.preventDefault()
          navEnter()
          return
        case 'ArrowLeft':
        case 'h':
          e.preventDefault()
          navBack()
          return
        case 'Enter':
          e.preventDefault()
          navEnter()
          return
        case 'Home':
          e.preventDefault()
          navFirst()
          return
        case 'End':
          e.preventDefault()
          navLast()
          return
        case 'PageUp':
          e.preventDefault()
          navPageUp()
          return
        case 'PageDown':
          e.preventDefault()
          navPageDown()
          return
        case 'Escape':
          e.preventDefault()
          navBack()
          return
        case 'Tab':
          if (!isInteractiveControl(target)) {
            e.preventDefault()
            if (e.shiftKey) navUp()
            else navDown()
          }
          return
      }

      // Action shortcuts — only when a node is selected
      if (!hasSelection || isInteractiveControl(target)) return

      switch (key) {
        case 'F2':
        case 'r':
        case 'R':
          e.preventDefault()
          startRename()
          break
        case 'Delete':
        case 'Backspace':
          e.preventDefault()
          deleteNode()
          break
      }
    },
    [
      mode,
      hasSelection,
      showHelp,
      showOnboarding,
      navDown,
      navUp,
      navEnter,
      navBack,
      navRoot,
      navFirst,
      navLast,
      navPageUp,
      navPageDown,
      startAddChild,
      startRename,
      deleteNode,
      startSearch,
      nextResult,
      prevResult,
      undo,
      redo,
      toggleView,
      setViewMode,
      setShowHelp,
    ]
  )

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [handleKeyDown])

  useEffect(() => {
    const open = () => setShowHelp(true)
    window.addEventListener('mindmap:open-help', open)
    return () => window.removeEventListener('mindmap:open-help', open)
  }, [setShowHelp])

  // Update browser tab title to reflect the root node's title
  useEffect(() => {
    const rootTitle = mindMap.root.title.trim()
    document.title = rootTitle ? `${rootTitle} — MindMap` : 'MindMap'
  }, [mindMap.root.title])

  return (
    <div className="h-screen h-[100dvh] flex flex-col bg-background text-foreground overflow-hidden">
      <Toolbar
        onHelpClick={() => setShowHelp(true)}
        onCommandPalette={() => setShowPalette(true)}
      />
      <CommandPalette
        open={showPalette}
        onOpenChange={setShowPalette}
        onHelp={() => setShowHelp(true)}
      />
      {viewMode === 'graph' ? (
        <Suspense
          fallback={
            <div className="flex-1 grid place-items-center text-sm text-muted-foreground">
              Loading graph…
            </div>
          }
        >
          <GraphView onNavigated={() => setViewMode('columns')} />
        </Suspense>
      ) : viewMode === 'outline' ? (
        <OutlineView />
      ) : (
        <Columns />
      )}

      {mode === 'review' && <ReviewDialog />}
      {mode === 'settings' && (
        <Suspense fallback={null}>
          <SettingsDialog />
        </Suspense>
      )}
      {showHelp && (
        <KeyboardHelpModal
          onClose={() => setShowHelp(false)}
          onRestartTour={() => setShowOnboarding(true)}
        />
      )}
      {showOnboarding && <OnboardingTour onClose={() => setShowOnboarding(false)} />}
    </div>
  )
}

export default App

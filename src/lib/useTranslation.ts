import { createContext, useContext, useState, useEffect } from 'react'
import { AppContext } from '@/state/useApp'
import { getT, type Lang, type T } from '@/lib/i18n'
import { loadSettings } from '@/models/Settings'

/** Sets the language where there is no app around: in an exported page. */
export const LangContext = createContext<Lang | null>(null)

export function useT(): T {
  const fixed = useContext(LangContext)
  const app = useContext(AppContext)
  if (fixed) return getT(fixed)
  if (!app) throw new Error('useT must be used inside <AppProvider> or <LangContext>')
  return getT(app.previewLang ?? app.state.settings.language)
}

// For pages outside AppContext (auth pages) — reads from localStorage
export function usePageT(): T {
  const [t, setT] = useState<T>(() => getT(loadSettings().language))

  useEffect(() => {
    function handleStorage() {
      setT(getT(loadSettings().language))
    }
    window.addEventListener('storage', handleStorage)
    return () => window.removeEventListener('storage', handleStorage)
  }, [])

  return t
}

import { useState, useEffect } from 'react'
import { useApp } from '@/state/useApp'
import { getT, type T } from '@/lib/i18n'
import { loadSettings } from '@/models/Settings'

export function useT(): T {
  const { state, previewLang } = useApp()
  return getT(previewLang ?? state.settings.language)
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

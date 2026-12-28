import type { Lang } from '@/lib/i18n'

export type ColorTheme =
  'lagoon' | 'grove' | 'plum' | 'ink' | 'violet' | 'ocean' | 'forest' | 'sunset' | 'rose'
export type FontTheme = 'inter' | 'serif' | 'mono' | 'rounded'

/** App preferences. Stored in the browser (localStorage) for this address. */
export interface Settings {
  darkMode: boolean
  /** High-contrast monochrome + no animations, for e-paper / low-refresh displays. */
  einkMode: boolean
  language: Lang
  colorTheme: ColorTheme
  fontTheme: FontTheme
}

const COLOR_THEMES: readonly ColorTheme[] = [
  'lagoon',
  'grove',
  'plum',
  'ink',
  'violet',
  'ocean',
  'forest',
  'sunset',
  'rose',
]
const FONT_THEMES: readonly FontTheme[] = ['inter', 'serif', 'mono', 'rounded']
const LANGS: readonly Lang[] = ['en', 'vi']

function oneOf<T extends string>(options: readonly T[], value: unknown, fallback: T): T {
  return options.find((o) => o === value) ?? fallback
}

/** Settings from localStorage, each field checked and defaulted. */
export function loadSettings(): Settings {
  const d = defaultSettings()
  let saved: unknown = null
  try {
    saved = JSON.parse(localStorage.getItem('mindmap_settings') ?? 'null')
  } catch {
    /* corrupt or unavailable storage: use defaults */
  }
  if (typeof saved !== 'object' || saved === null) return d
  const r = saved as Record<string, unknown>
  return {
    darkMode: typeof r['darkMode'] === 'boolean' ? r['darkMode'] : d.darkMode,
    einkMode: typeof r['einkMode'] === 'boolean' ? r['einkMode'] : d.einkMode,
    language: oneOf(LANGS, r['language'], d.language),
    colorTheme: oneOf(COLOR_THEMES, r['colorTheme'], d.colorTheme),
    fontTheme: oneOf(FONT_THEMES, r['fontTheme'], d.fontTheme),
  }
}

export function saveSettings(settings: Settings): void {
  localStorage.setItem('mindmap_settings', JSON.stringify(settings))
}

export function defaultSettings(): Settings {
  return {
    darkMode: true,
    einkMode: false,
    language: 'en',
    colorTheme: 'lagoon',
    fontTheme: 'inter',
  }
}

export function applyTheme(
  s: Pick<Settings, 'colorTheme' | 'fontTheme' | 'darkMode' | 'einkMode'>
) {
  const root = document.documentElement
  root.classList.toggle('dark', s.darkMode)
  root.classList.toggle('eink', s.einkMode)
  root.setAttribute('data-color-theme', s.colorTheme)
  root.setAttribute('data-font-theme', s.fontTheme)
}

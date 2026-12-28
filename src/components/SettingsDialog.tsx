import { useEffect, useState } from 'react'
import { useApp } from '@/state/useApp'
import { useT } from '@/lib/useTranslation'
import { type Settings, type ColorTheme, type FontTheme, applyTheme } from '@/models/Settings'
import type { Lang, T } from '@/lib/i18n'

/** Keys of the translation table that hold plain strings. */
type StringKey = { [K in keyof T]: T[K] extends string ? K : never }[keyof T]

import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Separator } from '@/components/ui/separator'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

const COLOR_THEMES: {
  key: ColorTheme
  label: string
  lightColor: string
  darkColor: string
  descKey: StringKey
}[] = [
  {
    key: 'lagoon',
    label: 'Lagoon',
    lightColor: '#0f6b74',
    darkColor: '#5cc9c6',
    descKey: 'themeLagoonDesc',
  },
  {
    key: 'grove',
    label: 'Grove',
    lightColor: '#3a6b42',
    darkColor: '#92cc8f',
    descKey: 'themeGroveDesc',
  },
  {
    key: 'plum',
    label: 'Plum',
    lightColor: '#8a2f5d',
    darkColor: '#f09abf',
    descKey: 'themePlumDesc',
  },
  {
    key: 'ink',
    label: 'Ink',
    lightColor: '#26418f',
    darkColor: '#ffd24a',
    descKey: 'themeInkDesc',
  },
  {
    key: 'violet',
    label: 'Violet',
    lightColor: '#7c3aed',
    darkColor: '#a78bfa',
    descKey: 'themeVioletDesc',
  },
  {
    key: 'ocean',
    label: 'Ocean',
    lightColor: '#2563eb',
    darkColor: '#60a5fa',
    descKey: 'themeOceanDesc',
  },
  {
    key: 'forest',
    label: 'Forest',
    lightColor: '#16a34a',
    darkColor: '#4ade80',
    descKey: 'themeForestDesc',
  },
  {
    key: 'sunset',
    label: 'Sunset',
    lightColor: '#ea6c0a',
    darkColor: '#fb923c',
    descKey: 'themeSunsetDesc',
  },
  {
    key: 'rose',
    label: 'Rose',
    lightColor: '#db2777',
    darkColor: '#f472b6',
    descKey: 'themeRoseDesc',
  },
]

const FONT_THEMES: { key: FontTheme; label: string; family: string; descKey: StringKey }[] = [
  { key: 'inter', label: 'Inter', family: "'Inter', sans-serif", descKey: 'fontInterDesc' },
  { key: 'serif', label: 'Lora', family: "'Lora', Georgia, serif", descKey: 'fontSerifDesc' },
  {
    key: 'mono',
    label: 'Mono (Dev)',
    family: "'JetBrains Mono', monospace",
    descKey: 'fontMonoDesc',
  },
  { key: 'rounded', label: 'Nunito', family: "'Nunito', sans-serif", descKey: 'fontRoundedDesc' },
]

const LANGUAGES: { key: Lang; label: string }[] = [
  { key: 'en', label: 'English' },
  { key: 'vi', label: 'Tiếng Việt' },
]

export function SettingsDialog() {
  const { state, updateSettings, setMode, setPreviewLang } = useApp()
  const t = useT()
  const [settings, setSettings] = useState<Settings>({ ...state.settings })

  const set = (key: keyof Settings, value: string | boolean) =>
    setSettings((s) => ({ ...s, [key]: value }))

  // Live-preview appearance changes without saving
  useEffect(() => {
    applyTheme(settings)
  }, [settings.colorTheme, settings.fontTheme, settings.darkMode, settings.einkMode]) // eslint-disable-line react-hooks/exhaustive-deps

  const handleCancel = () => {
    applyTheme(state.settings)
    setPreviewLang(null)
    setMode('normal')
  }

  const handleSave = () => {
    updateSettings(settings)
    setPreviewLang(null)
    setMode('normal')
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) handleCancel()
      }}
    >
      <DialogContent className="max-w-md max-h-[90vh] flex flex-col gap-0 p-0">
        <DialogHeader className="px-6 py-4 border-b border-border shrink-0">
          <DialogTitle>{t.settingsTitle}</DialogTitle>
          <DialogDescription className="sr-only">
            Configure appearance and language
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 overflow-y-auto">
          <div className="px-6 py-4 flex flex-col gap-5">
            {/* Appearance */}
            <div className="flex flex-col gap-4">
              {/* Dark mode toggle */}
              <div className="flex items-center justify-between">
                <Label htmlFor="dark-mode">{t.darkMode}</Label>
                <Switch
                  id="dark-mode"
                  checked={settings.darkMode}
                  onCheckedChange={(v) => set('darkMode', v)}
                />
              </div>

              {/* E-ink mode toggle */}
              <div className="flex items-center justify-between gap-3">
                <div className="flex flex-col">
                  <Label htmlFor="eink-mode">{t.einkMode}</Label>
                  <span className="text-xs text-muted-foreground">{t.einkModeDesc}</span>
                </div>
                <Switch
                  id="eink-mode"
                  checked={settings.einkMode}
                  onCheckedChange={(v) => set('einkMode', v)}
                />
              </div>

              {/* Color theme */}
              <div className="flex flex-col gap-2">
                <Label>{t.colorTheme}</Label>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                  {COLOR_THEMES.map((theme) => {
                    const isActive = settings.colorTheme === theme.key
                    const swatch = settings.darkMode ? theme.darkColor : theme.lightColor
                    const desc = t[theme.descKey]
                    return (
                      <button
                        key={theme.key}
                        title={`${theme.label} — ${desc}`}
                        onClick={() => set('colorTheme', theme.key)}
                        className={cn(
                          'flex flex-col items-center gap-1.5 rounded-lg p-2 border transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/70',
                          isActive
                            ? 'border-primary bg-primary/8 shadow-sm'
                            : 'border-border/50 hover:border-border hover:bg-muted/40'
                        )}
                      >
                        <span
                          className="h-6 w-6 rounded-full shadow-sm ring-1 ring-black/10"
                          style={{ background: swatch }}
                        />
                        <span
                          className={cn(
                            'text-[10px] font-medium leading-none',
                            isActive ? 'text-primary' : 'text-muted-foreground'
                          )}
                        >
                          {theme.label}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Font theme */}
              <div className="flex flex-col gap-2">
                <Label>{t.fontLabel}</Label>
                <div className="grid grid-cols-2 gap-2">
                  {FONT_THEMES.map((font) => {
                    const isActive = settings.fontTheme === font.key
                    const desc = t[font.descKey]
                    return (
                      <button
                        key={font.key}
                        onClick={() => set('fontTheme', font.key)}
                        className={cn(
                          'flex flex-col items-start gap-0.5 rounded-lg px-3 py-2.5 border text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/70',
                          isActive
                            ? 'border-primary bg-primary/8 shadow-sm'
                            : 'border-border/50 hover:border-border hover:bg-muted/40'
                        )}
                      >
                        <span
                          className={cn(
                            'text-base font-semibold leading-none',
                            isActive ? 'text-primary' : 'text-foreground'
                          )}
                          style={{ fontFamily: font.family }}
                        >
                          {font.label}
                        </span>
                        <span className="text-[10px] text-muted-foreground mt-1">{desc}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>

            <Separator />

            {/* Language */}
            <div className="flex flex-col gap-2">
              <Label id="lang-label">{t.language}</Label>
              {/* S1: radio-group semantics so AT/screen readers expose mutually-exclusive choices. */}
              <div className="flex gap-2" role="radiogroup" aria-labelledby="lang-label">
                {LANGUAGES.map((lang) => (
                  <button
                    key={lang.key}
                    role="radio"
                    aria-checked={settings.language === lang.key}
                    onClick={() => {
                      set('language', lang.key)
                      setPreviewLang(lang.key)
                    }}
                    className={cn(
                      'flex-1 py-2 px-3 rounded-md text-sm text-left border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/70',
                      settings.language === lang.key
                        ? 'bg-primary text-primary-foreground border-primary'
                        : 'bg-background border-border text-muted-foreground hover:border-ring hover:text-foreground'
                    )}
                  >
                    {lang.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        <DialogFooter className="px-6 py-4 border-t border-border shrink-0">
          <Button variant="ghost" onClick={handleCancel}>
            {t.cancel}
          </Button>
          <Button onClick={handleSave}>{t.save}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

import { describe, expect, it } from 'vitest'
import { applyTheme, defaultSettings, loadSettings, saveSettings } from './Settings'

describe('settings', () => {
  it('uses the defaults when nothing is stored, or storage is corrupt', () => {
    expect(loadSettings()).toEqual(defaultSettings())
    localStorage.setItem('mindmap_settings', '{not json')
    expect(loadSettings()).toEqual(defaultSettings())
    localStorage.setItem('mindmap_settings', '42')
    expect(loadSettings()).toEqual(defaultSettings())
  })
  it('round-trips saved settings', () => {
    const s = {
      darkMode: false,
      einkMode: true,
      language: 'vi',
      colorTheme: 'rose',
      fontTheme: 'mono',
    } as const
    saveSettings(s)
    expect(loadSettings()).toEqual(s)
  })
  it('replaces each invalid field with its default', () => {
    localStorage.setItem(
      'mindmap_settings',
      JSON.stringify({ darkMode: 'yes', language: 'fr', colorTheme: 'ocean', fontTheme: 1 })
    )
    expect(loadSettings()).toEqual({ ...defaultSettings(), colorTheme: 'ocean' })
  })
  it('applies the theme to the document', () => {
    applyTheme({ darkMode: true, einkMode: false, colorTheme: 'forest', fontTheme: 'serif' })
    const root = document.documentElement
    expect(root.classList.contains('dark')).toBe(true)
    expect(root.classList.contains('eink')).toBe(false)
    expect(root.dataset['colorTheme']).toBe('forest')
    expect(root.dataset['fontTheme']).toBe('serif')
    applyTheme({ darkMode: false, einkMode: true, colorTheme: 'violet', fontTheme: 'inter' })
    expect(root.classList.contains('dark')).toBe(false)
    expect(root.classList.contains('eink')).toBe(true)
  })
})

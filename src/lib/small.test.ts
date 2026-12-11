import { describe, expect, it } from 'vitest'
import { cn, errorName } from './utils'
import { isMac, MOD } from './platform'
import { branchColor, branchColorForPath } from './branchColors'
import { relativeTime } from './relativeTime'

describe('utils', () => {
  it('merges class names, later Tailwind classes winning', () => {
    expect(cn('p-2', false, 'p-4', ['text-sm'])).toBe('p-4 text-sm')
  })
  it('reads error names', () => {
    const abort = new Error('x')
    abort.name = 'AbortError'
    expect(errorName(abort)).toBe('AbortError')
    expect(errorName('nope')).toBeUndefined()
  })
})

describe('platform', () => {
  it('names the shortcut modifier for this platform', () => {
    expect(MOD).toBe(isMac ? '⌘' : 'Ctrl+')
  })
})

describe('branch colors', () => {
  it('cycles through the palette by top-level index', () => {
    expect(branchColor(0)).toBe(branchColor(8))
    expect(branchColor(-1)).toBe(branchColor(7))
    expect(branchColor(0)).not.toBe(branchColor(1))
  })
  it('colors a card by its top-level ancestor; the root has none', () => {
    expect(branchColorForPath([2, 5, 1])).toBe(branchColor(2))
    expect(branchColorForPath([])).toBeNull()
  })
})

describe('relativeTime', () => {
  const now = Date.parse('2026-06-15T12:00:00Z')
  const ago = (s: number) => new Date(now - s * 1000).toISOString()
  it('picks the largest fitting unit', () => {
    expect(relativeTime(ago(5), 'en', now)).toBe('now')
    expect(relativeTime(ago(120), 'en', now)).toBe('2 minutes ago')
    expect(relativeTime(ago(3 * 3600), 'en', now)).toBe('3 hours ago')
    expect(relativeTime(ago(86_400), 'en', now)).toBe('yesterday')
    expect(relativeTime(ago(14 * 86_400), 'en', now)).toBe('2 weeks ago')
    expect(relativeTime(ago(60 * 86_400), 'en', now)).toBe('2 months ago')
    expect(relativeTime(ago(400 * 86_400), 'en', now)).toBe('last year')
  })
  it('speaks the app language', () => {
    expect(relativeTime(ago(86_400), 'vi', now)).toMatch(/^hôm qua$/i)
  })
})

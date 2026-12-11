import { describe, expect, it } from 'vitest'
import { getT } from './i18n'

describe('translations', () => {
  const en = getT('en')
  const vi = getT('vi')
  it('have the same keys and kinds of value in every language', () => {
    expect(Object.keys(vi).sort()).toEqual(Object.keys(en).sort())
    for (const [key, value] of Object.entries(en)) {
      expect(typeof (vi as Record<string, unknown>)[key], key).toBe(typeof value)
    }
  })
  it('have no empty strings', () => {
    for (const t of [en, vi]) {
      for (const [key, value] of Object.entries(t)) {
        if (typeof value === 'string') expect(value.trim(), key).not.toBe('')
      }
    }
  })
  it('produce text from every parameterized string, for singular and plural counts', () => {
    for (const t of [en, vi]) {
      for (const [key, value] of Object.entries(t)) {
        if (typeof value !== 'function') continue
        const fn = value as (...args: unknown[]) => unknown
        for (const n of [0, 1, 2]) {
          // Every parameter is a string or a number; a number reads fine as either.
          const out = fn(...Array.from({ length: fn.length }, () => n))
          expect(typeof out, key).toBe('string')
          expect(String(out).trim(), key).not.toBe('')
        }
      }
    }
  })
  it('fill parameters in', () => {
    expect(en.mediaPlayVideo('YouTube')).toBe('Play YouTube video')
    expect(vi.mediaOpenOn('Vimeo')).toBe('Mở trên Vimeo')
  })
})

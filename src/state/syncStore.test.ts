import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSyncStore } from './syncStore'

beforeEach(() => {
  vi.useFakeTimers()
  useSyncStore.setState({ savedAt: null, savedBy: null, recent: new Map() })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('useSyncStore', () => {
  it('records who saved and when', () => {
    vi.setSystemTime(1_000)
    useSyncStore.getState().markSaved('claude')
    expect(useSyncStore.getState()).toMatchObject({ savedAt: 1_000, savedBy: 'claude' })
  })
  it('highlights changed cards for 12 seconds', () => {
    const { showRecent } = useSyncStore.getState()
    showRecent(new Map([['a', 'added']]))
    expect(useSyncStore.getState().recent.get('a')).toBe('added')
    vi.advanceTimersByTime(11_999)
    expect(useSyncStore.getState().recent.size).toBe(1)
    vi.advanceTimersByTime(1)
    expect(useSyncStore.getState().recent.size).toBe(0)
  })
  it('restarts the timer on a newer edit, and clears on demand', () => {
    const { showRecent, clearRecent } = useSyncStore.getState()
    showRecent(new Map([['a', 'added']]))
    vi.advanceTimersByTime(10_000)
    showRecent(new Map([['b', 'changed']]))
    vi.advanceTimersByTime(10_000)
    expect([...useSyncStore.getState().recent.keys()]).toEqual(['b'])
    clearRecent()
    expect(useSyncStore.getState().recent.size).toBe(0)
    vi.advanceTimersByTime(20_000)
    expect(useSyncStore.getState().recent.size).toBe(0)
  })
})

import { describe, expect, it, vi } from 'vitest'
import { createAppControl } from './appControl.js'
import type { AppServer } from './http.js'

const URL = 'http://127.0.0.1:1234'

function fakeServer(shared = false) {
  const close = vi.fn(() => Promise.resolve())
  const server: AppServer = { url: URL, shared, close }
  return { server, close }
}

describe('createAppControl', () => {
  it('starts once when asked twice at the same time', async () => {
    const { server } = fakeServer()
    const open = vi.fn(() => Promise.resolve(server))
    const app = createAppControl(() => URL, open)
    await Promise.all([app.start(), app.start()])
    expect(open).toHaveBeenCalledTimes(1)
    expect(app.status()).toEqual({ state: 'on', url: URL })
  })

  it('a stop during a start wins: the app ends up off', async () => {
    const { server, close } = fakeServer()
    let finish!: (s: AppServer) => void
    const app = createAppControl(
      () => URL,
      () =>
        new Promise<AppServer>((r) => {
          finish = r
        })
    )
    const started = app.start()
    const stopped = app.stop()
    finish(server)
    await started
    expect(await stopped).toBe('on')
    expect(close).toHaveBeenCalledTimes(1)
    expect(app.status().state).toBe('off')
  })

  it('remembers a failed start until the next one succeeds', async () => {
    const { server } = fakeServer()
    const open = vi
      .fn<() => Promise<AppServer>>()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce(server)
    const app = createAppControl(() => URL, open)
    await expect(app.start()).rejects.toThrow('boom')
    expect(app.status()).toEqual({ state: 'off', url: URL, error: 'boom' })
    expect(await app.stop()).toBe('off')
    await app.start()
    expect(app.status()).toEqual({ state: 'on', url: URL })
  })

  it('reports an app served by another copy as shared', async () => {
    const { server } = fakeServer(true)
    const app = createAppControl(
      () => URL,
      () => Promise.resolve(server)
    )
    expect(await app.start()).toEqual({ url: URL, shared: true })
    expect(app.status().state).toBe('shared')
    expect(await app.stop()).toBe('shared')
    expect(app.status().state).toBe('off')
  })
})

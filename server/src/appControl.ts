/**
 * Turns the bundled MindMap web app on and off. One instance per process;
 * start() and stop() are safe to call in any order and at the same time.
 */
import type { AppServer } from './http.js'

type AppState =
  /** Served by this process. */
  | 'on'
  /** Served by another copy of the extension or plugin on the same port. */
  | 'shared'
  | 'off'

interface AppStatus {
  state: AppState
  url: string
  /** Why the last start failed, while the app is off. */
  error?: string
}

export interface AppControl {
  /** Turn the app on (or reuse a running one); resolves to its base URL. */
  start(): Promise<{ url: string; shared: boolean }>
  /** Turn the app off. Returns the state it was in. */
  stop(): Promise<AppState>
  status(): AppStatus
}

/** url gives the app address for the current port; open starts serving there. */
export function createAppControl(url: () => string, open: () => Promise<AppServer>): AppControl {
  let server: AppServer | null = null
  let starting: Promise<AppServer> | null = null
  let error: string | undefined

  const state = (): AppState => (server ? (server.shared ? 'shared' : 'on') : 'off')

  return {
    async start() {
      if (!server) {
        starting ??= open().finally(() => {
          starting = null
        })
        try {
          server = await starting
          error = undefined
        } catch (e) {
          error = e instanceof Error ? e.message : String(e)
          throw e
        }
      }
      return { url: server.url, shared: server.shared }
    },
    async stop() {
      // Let a start in progress finish, so it cannot bring the app back after.
      if (starting) await starting.catch(() => undefined)
      const was = state()
      const s = server
      server = null
      if (s) await s.close()
      return was
    },
    status() {
      const st = state()
      return { state: st, url: server?.url ?? url(), ...(st === 'off' && error ? { error } : {}) }
    },
  }
}

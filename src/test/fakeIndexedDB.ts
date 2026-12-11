/**
 * Just enough of IndexedDB for mindmapStore: one database, key/value object
 * stores, get/put/delete, and the success/complete/error callbacks fired
 * asynchronously as a browser would. Values are structured-cloned, like real
 * IndexedDB. Set `failNext` to make the next request or transaction fail.
 */
type Handler = (() => void) | null

interface FakeRequest<R> {
  result: R
  error: DOMException | null
  onsuccess: Handler
  onerror: Handler
  onupgradeneeded?: Handler
}

export interface FakeIndexedDB {
  factory: Pick<IDBFactory, 'open'>
  stores: Map<string, Map<string, unknown>>
  failNext: 'open' | 'request' | 'transaction' | null
}

export function createFakeIndexedDB(): FakeIndexedDB {
  const stores = new Map<string, Map<string, unknown>>()
  const state: FakeIndexedDB = { factory: { open }, stores, failNext: null }
  const fail = () => new DOMException('fake failure', 'UnknownError')

  function request<R>(run: () => R): FakeRequest<R | undefined> {
    const req: FakeRequest<R | undefined> = {
      result: undefined,
      error: null,
      onsuccess: null,
      onerror: null,
    }
    const failing = state.failNext === 'request'
    if (failing) state.failNext = null
    setTimeout(() => {
      if (failing) {
        req.error = fail()
        req.onerror?.()
      } else {
        req.result = run()
        req.onsuccess?.()
      }
    })
    return req
  }

  const db = {
    objectStoreNames: { contains: (name: string) => stores.has(name) },
    createObjectStore(name: string) {
      stores.set(name, new Map())
    },
    transaction(name: string) {
      const store = stores.get(name)
      if (!store) throw new DOMException(`No store ${name}`, 'NotFoundError')
      const failing = state.failNext === 'transaction'
      if (failing) state.failNext = null
      const tx = {
        error: null as DOMException | null,
        oncomplete: null as Handler,
        onerror: null as Handler,
        onabort: null as Handler,
        objectStore: () => ({
          get: (key: string) => request(() => structuredClone(store.get(key))),
          put: (value: unknown, key: string) => {
            if (!failing) store.set(key, structuredClone(value))
            return request(() => key)
          },
          delete: (key: string) => {
            if (!failing) store.delete(key)
            return request(() => undefined)
          },
        }),
      }
      setTimeout(() => {
        setTimeout(() => {
          if (failing) {
            tx.error = fail()
            tx.onerror?.()
          } else {
            tx.oncomplete?.()
          }
        })
      })
      return tx
    },
  }

  function open(): IDBOpenDBRequest {
    const req: FakeRequest<typeof db> = {
      result: db,
      error: null,
      onsuccess: null,
      onerror: null,
      onupgradeneeded: null,
    }
    const failing = state.failNext === 'open'
    if (failing) state.failNext = null
    setTimeout(() => {
      if (failing) {
        req.error = fail()
        req.onerror?.()
        return
      }
      req.onupgradeneeded?.()
      req.onsuccess?.()
    })
    return req as unknown as IDBOpenDBRequest
  }

  return state
}

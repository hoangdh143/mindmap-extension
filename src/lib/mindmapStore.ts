/**
 * Local persistence for mindmap bodies.
 *
 * Mindmaps can contain base64-encoded image attachments, which easily push a
 * serialized mindmap past localStorage's ~5MB per-origin quota. When that
 * happens localStorage.setItem throws QuotaExceededError and the data is lost,
 * so a reload shows an empty mindmap.
 *
 * IndexedDB has a far larger quota (typically hundreds of MB to GB) and is the
 * correct place for this data. We keep a *best-effort* localStorage copy only
 * as a fast-path cache so the first paint after a reload is instant for small
 * maps — IndexedDB remains the authoritative store.
 */
import type { MindMap } from '@/models/MindMap'
import type { Node } from '@/models/Node'
import { normalizeMindMap } from '@/models/normalize'

const DB_NAME = 'mindmap'
const STORE = 'mindmaps'
const DB_VERSION = 1

// Only mirror to localStorage when comfortably under the quota. Above this we
// rely solely on IndexedDB and clear any stale localStorage copy so the
// synchronous preload never serves an outdated (smaller) version.
const LS_FASTPATH_MAX = 2_000_000 // ~2 MB

// A mindmap fast-path cache key: `mindmap_<uuid>`. Used to distinguish body
// caches from other `mindmap_*` keys (settings, onboarding flags, …) so we only
// ever evict map bodies.
const FASTPATH_KEY_RE = /^mindmap_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Evict every fast-path body cache except `keepId`. Each cached map can be up to
 * ~2 MB, so without this they accumulate across maps and exhaust the ~5 MB
 * localStorage quota — which then breaks unrelated small writes (bookmarks,
 * settings). IndexedDB stays authoritative, so dropping these caches is safe.
 */
function pruneFastPathCaches(keepId: string): void {
  try {
    const keep = `mindmap_${keepId}`
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i)
      if (k && k !== keep && FASTPATH_KEY_RE.test(k)) localStorage.removeItem(k)
    }
  } catch {
    /* best-effort */
  }
}

/**
 * Cheap upper-bound estimate of a mindmap's serialized size in bytes, computed
 * by walking the tree instead of allocating a full JSON string.
 *
 * Image/file attachments (base64 data URLs) dominate the payload, so summing
 * their `data` lengths plus a small per-node overhead is enough to decide
 * whether a map can use the localStorage fast-path. This lets `persistMindMap`
 * skip a multi-hundred-MB `JSON.stringify` on every debounced save for
 * image-heavy maps — that stringify was the main source of save-time jank and
 * transient memory pressure on large maps.
 */
function estimateSerializedSize(n: Node): number {
  // Rough fixed overhead per node for ids, spaced-repetition fields and JSON
  // structural characters. Exact accuracy doesn't matter — we only compare
  // against a threshold with comfortable margin.
  let bytes = 200 + n.title.length + n.note.length
  for (const a of n.attachments) bytes += a.data.length + 120
  for (const child of n.children) bytes += estimateSerializedSize(child)
  return bytes
}

let dbPromise: Promise<IDBDatabase> | null = null

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(idbError(req.error))
  })
  return dbPromise
}

/** Read a mindmap from IndexedDB. Returns null on miss or any failure. */
export async function idbGetMindMap(id: string): Promise<MindMap | null> {
  try {
    const db = await openDB()
    return await new Promise<MindMap | null>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly')
      const req = tx.objectStore(STORE).get(id)
      req.onsuccess = () => resolve(normalizeMindMap(req.result))
      req.onerror = () => reject(idbError(req.error))
    })
  } catch {
    return null
  }
}

/** IndexedDB reports failures as a nullable DOMException; turn them into Errors. */
function idbError(e: DOMException | null): Error {
  return e ?? new Error('IndexedDB request failed')
}

/** Write a mindmap to IndexedDB. */
async function idbSetMindMap(id: string, mindMap: MindMap): Promise<void> {
  const db = await openDB()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).put(mindMap, id)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(idbError(tx.error))
    tx.onabort = () => reject(idbError(tx.error))
  })
}

/** Delete a mindmap from both stores. Best-effort. */
export async function deleteMindMap(id: string): Promise<void> {
  try {
    localStorage.removeItem(`mindmap_${id}`)
  } catch {
    /* best-effort */
  }
  try {
    const db = await openDB()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).delete(id)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(idbError(tx.error))
    })
  } catch {
    /* best-effort */
  }
}

/** Rename a locally stored mindmap by rewriting its root title. No-op on miss. */
export async function idbRenameMindMap(id: string, title: string): Promise<void> {
  const mm = await idbGetMindMap(id)
  if (!mm) return
  await persistMindMap(id, { ...mm, root: { ...mm.root, title } })
}

/**
 * Synchronous fast-path read for the initial render — returns the localStorage
 * copy if present and small. Large maps return null here and are loaded
 * asynchronously from IndexedDB by the caller.
 */
export function preloadMindMapSync(id: string): MindMap | null {
  try {
    const raw = localStorage.getItem(`mindmap_${id}`)
    if (!raw) return null
    return normalizeMindMap(JSON.parse(raw))
  } catch {
    return null
  }
}

/**
 * Persist a mindmap: IndexedDB is authoritative; localStorage is a best-effort
 * fast-path cache used only when the payload is small enough to fit safely.
 *
 * The localStorage portion runs synchronously (before the first await), so
 * calling this from a `beforeunload` handler still flushes the small-map cache.
 */
export async function persistMindMap(id: string, mindMap: MindMap): Promise<void> {
  // Stamp the save time so the maps page can show "last edited" per map.
  mindMap = { ...mindMap, updatedAt: new Date().toISOString() }
  try {
    // Keep only the active map's fast-path cache so stale copies of other maps
    // can't pile up and exhaust the localStorage quota.
    pruneFastPathCaches(id)
    // Decide whether the map can use the localStorage fast-path *without*
    // stringifying the whole (possibly huge) map. For image-heavy maps the full
    // JSON can be hundreds of MB, and serializing it on every debounced save
    // froze the UI and spiked memory. The cheap tree-walk estimate avoids that;
    // we only allocate the JSON string once we know the map is small enough.
    if (estimateSerializedSize(mindMap.root) <= LS_FASTPATH_MAX) {
      const json = JSON.stringify(mindMap)
      if (json.length <= LS_FASTPATH_MAX) {
        localStorage.setItem(`mindmap_${id}`, json)
      } else {
        localStorage.removeItem(`mindmap_${id}`)
      }
    } else {
      // Too big for the fast-path — drop any stale copy so preload won't serve it.
      localStorage.removeItem(`mindmap_${id}`)
    }
  } catch {
    // Quota or serialization error — clear stale copy, rely on IndexedDB.
    try {
      localStorage.removeItem(`mindmap_${id}`)
    } catch {
      /* storage unavailable */
    }
  }
  await idbSetMindMap(id, mindMap)
}

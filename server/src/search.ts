/**
 * Card search across the maps folder, shared by the search_mindmaps tool and
 * the app's folder API.
 */
import type { MapStore } from './store.js'
import type { MapNode } from './tree.js'

export interface SearchHit {
  file: string
  mapId: string
  mapTitle: string
  nodeId: string
  title: string
  /** Ancestor titles from the root down, excluding the card itself. */
  path: string[]
  /** Note excerpt around the match, or '' when the note does not match. */
  snippet: string
}

export interface SearchResult {
  hits: SearchHit[]
  /** Every match, including the ones past the limit. */
  total: number
}

/**
 * Cards whose title, note or tags contain `query` (case-insensitive). A query
 * starting with `#` matches tags only.
 */
export async function searchMaps(
  store: MapStore,
  query: string,
  opts: { file?: string | undefined; limit: number }
): Promise<SearchResult> {
  const files = opts.file ? [opts.file] : (await store.list()).map((m) => m.file)
  const raw = query.trim().toLowerCase()
  const tagOnly = raw.startsWith('#') ? raw.slice(1) : null
  const hits: SearchHit[] = []
  let total = 0
  if (!raw) return { hits, total }
  for (const file of files) {
    const map = await store.load(file)
    const visit = (n: MapNode, trail: string[]) => {
      const match = tagOnly
        ? n.tags.some((t) => t.includes(tagOnly))
        : n.title.toLowerCase().includes(raw) ||
          n.note.toLowerCase().includes(raw) ||
          n.tags.some((t) => t.includes(raw))
      if (match) {
        total++
        if (hits.length < opts.limit) {
          const idx = tagOnly ? -1 : n.note.toLowerCase().indexOf(raw)
          const snippet =
            idx >= 0
              ? `${idx > 40 ? '…' : ''}${n.note
                  .slice(Math.max(0, idx - 40), idx + 80)
                  .replace(/\s+/g, ' ')
                  .trim()}${idx + 80 < n.note.length ? '…' : ''}`
              : ''
          hits.push({
            file,
            mapId: map.root.id,
            mapTitle: map.root.title,
            nodeId: n.id,
            title: n.title,
            path: trail,
            snippet,
          })
        }
      }
      for (const c of n.children) visit(c, [...trail, n.title])
    }
    visit(map.root, [])
  }
  return { hits, total }
}

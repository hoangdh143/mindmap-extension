/**
 * Validation for maps read from outside the type system: files, the folder
 * API, and browser storage written by older versions. Each field is checked
 * and defaulted, so the rest of the app can rely on the `Node` and `MindMap`
 * types. Unknown node fields are kept, so newer maps round-trip intact.
 */
import type { Node } from './Node'
import type { Attachment } from './Attachment'
import type { Bookmark, MindMap } from './MindMap'

type JsonObject = Record<string, unknown>

export function isObject(v: unknown): v is JsonObject {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

export const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback)
export const num = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback
export const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

function normalizeAttachment(raw: unknown): Attachment | null {
  if (!isObject(raw)) return null
  const data = raw['data']
  if (typeof data !== 'string') return null
  return {
    id: str(raw['id'], crypto.randomUUID()),
    name: str(raw['name'], 'file'),
    mimeType: str(raw['mimeType'], 'application/octet-stream'),
    data,
    size: num(raw['size'], 0),
  }
}

/**
 * Turn an untrusted node from a file into a `Node`, filling defaults for
 * fields older maps lack. Unknown fields are kept, so a map written by a newer
 * version round-trips without losing data.
 */
export function normalizeNode(raw: unknown): Node {
  const n = isObject(raw) ? raw : {}
  const id = str(n['id'])
  return {
    ...n,
    id: id || crypto.randomUUID(),
    title: str(n['title']),
    note: str(n['note']),
    children: list(n['children']).map(normalizeNode),
    lastReviewed: typeof n['lastReviewed'] === 'string' ? n['lastReviewed'] : null,
    reviewCount: num(n['reviewCount'], 0),
    easinessFactor: num(n['easinessFactor'], 2.5),
    interval: num(n['interval'], 0),
    feynmanExplanation:
      typeof n['feynmanExplanation'] === 'string' ? n['feynmanExplanation'] : null,
    attachments: list(n['attachments'])
      .map(normalizeAttachment)
      .filter((a): a is Attachment => a !== null),
    tags: list(n['tags']).filter((t): t is string => typeof t === 'string'),
  }
}

function normalizeBookmark(raw: unknown): Bookmark | null {
  if (!isObject(raw) || typeof raw['nodeId'] !== 'string') return null
  return { nodeId: raw['nodeId'], title: str(raw['title']), createdAt: str(raw['createdAt']) }
}

const isIndex = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0

/** A stored MindMap (browser storage), or null when `raw` has no root node. */
export function normalizeMindMap(raw: unknown): MindMap | null {
  if (!isObject(raw) || !isObject(raw['root'])) return null
  const history = isObject(raw['cursorHistory']) ? raw['cursorHistory'] : {}
  const mm: MindMap = {
    root: normalizeNode(raw['root']),
    stack: list(raw['stack']).filter(isIndex),
    selectedChild: isIndex(raw['selectedChild']) ? raw['selectedChild'] : 0,
    cursorHistory: Object.fromEntries(
      Object.entries(history).filter((e): e is [string, number] => isIndex(e[1]))
    ),
    bookmarks: list(raw['bookmarks'])
      .map(normalizeBookmark)
      .filter((b): b is Bookmark => b !== null),
  }
  if (typeof raw['updatedAt'] === 'string') mm.updatedAt = raw['updatedAt']
  return mm
}

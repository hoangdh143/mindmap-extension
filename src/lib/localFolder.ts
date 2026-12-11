/**
 * Client for the Claude Desktop extension's folder API (served next to the
 * local build on 127.0.0.1). A map is addressed by its root node id, which in
 * the local app is also the `?id=` session id. Versions are opaque strings
 * (the file's modification time); a save carries the version it was based on,
 * and the server refuses it with 409 when the file changed meanwhile — for
 * instance because Claude edited it.
 */
import type { MindMap } from '@/models/MindMap'
import { mindMapRootToZip, parseMindMapZip } from '@/lib/mindmapZip'

const API = '/api/local'
// A custom header forces a CORS preflight, which the server never grants, so
// other web pages cannot drive this API from the user's browser.
const HEADERS = { 'X-MindMap-Local': '1' }

export interface FolderMap {
  id: string
  file: string
  title: string
  nodeCount: number
  modified: string
  version: string
  /** Titles of the first top-level cards (at most 5). */
  topics: string[]
  /** Cards due for review now. */
  dueCount: number
}

/** A card matching a folder-wide search. */
export interface FolderSearchHit {
  mapId: string
  mapTitle: string
  nodeId: string
  title: string
  /** Ancestor titles from the root down, excluding the card itself. */
  path: string[]
  /** Note excerpt around the match, or '' when only the title or tags match. */
  snippet: string
}

async function failure(res: Response): Promise<Error> {
  let message = `${res.status} ${res.statusText}`
  try {
    const body = (await res.json()) as { error?: string }
    if (body.error) message = body.error
  } catch {
    /* not JSON */
  }
  return new Error(message)
}

export async function listFolderMaps(): Promise<FolderMap[]> {
  const res = await fetch(`${API}/maps`, { headers: HEADERS })
  if (!res.ok) throw await failure(res)
  return ((await res.json()) as { maps: FolderMap[] }).maps
}

/** Load a map from the folder; null when no file holds this id. */
export async function loadFolderMap(
  id: string
): Promise<{ mindMap: MindMap; version: string; file: string } | null> {
  const res = await fetch(`${API}/maps/${encodeURIComponent(id)}`, {
    headers: HEADERS,
    cache: 'no-store',
  })
  if (res.status === 404) return null
  if (!res.ok) throw await failure(res)
  const mindMap = await parseMindMapZip(await res.arrayBuffer())
  return {
    mindMap,
    version: res.headers.get('X-Map-Version') ?? '',
    file: decodeURIComponent(res.headers.get('X-Map-File') ?? ''),
  }
}

/** Current version of a map's file, or null when it is gone. */
export async function folderMapVersion(id: string): Promise<string | null> {
  const res = await fetch(`${API}/maps/${encodeURIComponent(id)}/version`, {
    headers: HEADERS,
    cache: 'no-store',
  })
  if (res.status === 404) return null
  if (!res.ok) throw await failure(res)
  return ((await res.json()) as { version: string }).version
}

export type SaveResult = { ok: true; version: string; file: string } | { ok: false; conflict: true }

/**
 * Write a map to the folder (creating `<title>.mindmap.zip` the first time).
 * `baseVersion` is the version last loaded or saved; null for a new file.
 */
export async function saveFolderMap(
  id: string,
  root: MindMap['root'],
  baseVersion: string | null
): Promise<SaveResult> {
  const blob = await mindMapRootToZip({ ...root, id })
  const res = await fetch(`${API}/maps/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: {
      ...HEADERS,
      'Content-Type': 'application/zip',
      ...(baseVersion ? { 'X-Base-Version': baseVersion } : {}),
    },
    body: blob,
  })
  if (res.status === 409) return { ok: false, conflict: true }
  if (!res.ok) throw await failure(res)
  return { ok: true, ...((await res.json()) as { version: string; file: string }) }
}

export async function renameFolderMap(id: string, title: string): Promise<void> {
  const res = await fetch(`${API}/maps/${encodeURIComponent(id)}/title`, {
    method: 'PUT',
    headers: { ...HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
  })
  if (!res.ok) throw await failure(res)
}

export async function deleteFolderMap(id: string): Promise<void> {
  const res = await fetch(`${API}/maps/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: HEADERS,
  })
  if (!res.ok && res.status !== 404) throw await failure(res)
}

/** Cards in any map of the folder whose title, note or tags contain `query` (`#tag` matches tags only). */
export async function searchAllMaps(query: string, limit = 20): Promise<FolderSearchHit[]> {
  if (!query.trim()) return []
  const params = new URLSearchParams({ q: query, limit: String(limit) })
  const res = await fetch(`${API}/search?${params.toString()}`, {
    headers: HEADERS,
    cache: 'no-store',
  })
  if (!res.ok) throw await failure(res)
  return ((await res.json()) as { results: FolderSearchHit[] }).results
}

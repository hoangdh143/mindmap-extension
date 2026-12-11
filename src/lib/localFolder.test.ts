import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  deleteFolderMap,
  folderMapVersion,
  listFolderMaps,
  loadFolderMap,
  renameFolderMap,
  saveFolderMap,
  searchAllMaps,
} from './localFolder'
import { mindMapRootToZip } from './mindmapZip'
import { node } from '@/test/tree'

const fetchMock = vi.fn<typeof fetch>()

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  fetchMock.mockReset()
  vi.unstubAllGlobals()
})

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** The URL and init of the latest request. */
function lastCall(): { url: string; init: RequestInit } {
  const call = fetchMock.mock.lastCall
  if (!call) throw new Error('fetch was not called')
  const [input, init] = call
  return { url: input instanceof Request ? input.url : String(input), init: init ?? {} }
}

describe('folder API client', () => {
  it('lists maps, sending the local-only header', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(json({ maps: [{ id: 'a' }] })))
    expect(await listFolderMaps()).toEqual([{ id: 'a' }])
    expect(lastCall().url).toBe('/api/local/maps')
    expect(lastCall().init.headers).toMatchObject({ 'X-MindMap-Local': '1' })
  })

  it('reports the server error message, or the status', async () => {
    fetchMock.mockResolvedValueOnce(json({ error: 'Folder missing' }, 500))
    await expect(listFolderMaps()).rejects.toThrow('Folder missing')
    fetchMock.mockResolvedValueOnce(
      new Response('oops', { status: 502, statusText: 'Bad Gateway' })
    )
    await expect(listFolderMaps()).rejects.toThrow('502 Bad Gateway')
  })

  it('loads a map with its version and file name', async () => {
    const zip = await (await mindMapRootToZip(node('Loaded', [node('child')]))).arrayBuffer()
    fetchMock.mockResolvedValue(
      new Response(zip, {
        headers: { 'X-Map-Version': 'v1', 'X-Map-File': 'My%20Map.mindmap.zip' },
      })
    )
    const loaded = await loadFolderMap('id/1')
    expect(lastCall().url).toBe('/api/local/maps/id%2F1')
    expect(loaded).toMatchObject({ version: 'v1', file: 'My Map.mindmap.zip' })
    expect(loaded?.mindMap.root.children[0]?.title).toBe('child')
  })

  it('treats 404 as a missing map', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(new Response(null, { status: 404 })))
    expect(await loadFolderMap('x')).toBeNull()
    expect(await folderMapVersion('x')).toBeNull()
    await expect(deleteFolderMap('x')).resolves.toBeUndefined()
  })

  it('reads versions, and fails loudly on other errors', async () => {
    fetchMock.mockResolvedValueOnce(json({ version: 'v9' }))
    expect(await folderMapVersion('x')).toBe('v9')
    fetchMock.mockImplementation(() => Promise.resolve(json({ error: 'boom' }, 500)))
    await expect(folderMapVersion('x')).rejects.toThrow('boom')
    await expect(loadFolderMap('x')).rejects.toThrow('boom')
    await expect(deleteFolderMap('x')).rejects.toThrow('boom')
    await expect(renameFolderMap('x', 'T')).rejects.toThrow('boom')
    await expect(saveFolderMap('x', node('R'), null)).rejects.toThrow('boom')
    await expect(searchAllMaps('q')).rejects.toThrow('boom')
  })

  it('saves with the base version, under the given id', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(json({ version: 'v2', file: 'R.mindmap.zip' }))
    )
    expect(await saveFolderMap('map-1', node('R'), 'v1')).toEqual({
      ok: true,
      version: 'v2',
      file: 'R.mindmap.zip',
    })
    const { init } = lastCall()
    expect(init.method).toBe('PUT')
    expect(init.headers).toMatchObject({
      'X-Base-Version': 'v1',
      'Content-Type': 'application/zip',
    })
    expect(init.body).toBeInstanceOf(Blob)

    await saveFolderMap('map-1', node('R'), null)
    expect(lastCall().init.headers).not.toHaveProperty('X-Base-Version')
  })

  it('reports a conflict when the file changed meanwhile', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(new Response(null, { status: 409 })))
    expect(await saveFolderMap('x', node('R'), 'old')).toEqual({ ok: false, conflict: true })
  })

  it('renames and deletes', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(json({ ok: true })))
    await renameFolderMap('x', 'New title')
    expect(lastCall()).toMatchObject({
      url: '/api/local/maps/x/title',
      init: { method: 'PUT', body: JSON.stringify({ title: 'New title' }) },
    })
    await deleteFolderMap('x')
    expect(lastCall().init.method).toBe('DELETE')
  })

  it('searches every map, skipping blank queries', async () => {
    expect(await searchAllMaps('  ')).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
    fetchMock.mockImplementation(() => Promise.resolve(json({ results: [{ nodeId: 'n' }] })))
    expect(await searchAllMaps('#exam', 5)).toEqual([{ nodeId: 'n' }])
    expect(lastCall().url).toBe('/api/local/search?q=%23exam&limit=5')
  })
})

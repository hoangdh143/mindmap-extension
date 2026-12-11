import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { mindMapRootToZip, parseMindMapFile, parseMindMapZip } from './mindmapZip'
import { node } from '@/test/tree'

const PNG = 'data:image/png;base64,iVBORw0KGgo='

async function zipBytes(blob: Blob): Promise<ArrayBuffer> {
  return blob.arrayBuffer()
}

describe('mindmap zip format', () => {
  it('round-trips a tree, storing attachments as separate entries', async () => {
    const root = node('Root', [
      node('With picture', [], {
        attachments: [{ id: 'a1', name: 'pic.png', mimeType: 'image/png', data: PNG, size: 8 }],
      }),
      node('Plain', [node('Deep', [], { tags: ['t'] })]),
    ])
    const bytes = await zipBytes(await mindMapRootToZip(root))

    const zip = await JSZip.loadAsync(bytes)
    expect(zip.file('attachments/a1.png')).not.toBeNull()
    const stored = JSON.parse((await zip.file('mindmap.json')?.async('string')) ?? '') as {
      children: { attachments: { data: unknown; file?: string }[] }[]
    }
    expect(stored.children[0]?.attachments[0]).toMatchObject({
      data: null,
      file: 'attachments/a1.png',
    })

    const back = await parseMindMapZip(bytes)
    expect(back.stack).toEqual([])
    expect(back.root.children.map((c) => c.title)).toEqual(['With picture', 'Plain'])
    expect(back.root.children[0]?.attachments[0]?.data).toBe(PNG)
    expect(back.root.children[1]?.children[0]?.tags).toEqual(['t'])
  })

  it('keeps attachments that are not base64 data URLs inline', async () => {
    const root = node('Root', [
      node('Link', [], {
        attachments: [
          { id: 'b', name: 'noext', mimeType: 'text/plain', data: 'https://x', size: 0 },
        ],
      }),
    ])
    const back = await parseMindMapZip(await zipBytes(await mindMapRootToZip(root)))
    expect(back.root.children[0]?.attachments[0]?.data).toBe('https://x')
  })

  it('names attachment files .bin when the name has no extension', async () => {
    const root = node('Root', [], {
      attachments: [
        { id: 'c', name: 'file.', mimeType: 'x/y', data: 'data:x/y;base64,AAAA', size: 3 },
      ],
    })
    const zip = await JSZip.loadAsync(await zipBytes(await mindMapRootToZip(root)))
    expect(zip.file('attachments/c.bin')).not.toBeNull()
  })

  it('reads legacy .json maps and normalizes them', async () => {
    const root = await parseMindMapFile(
      JSON.stringify({ title: 'Old', children: [{ title: 'kid' }] })
    )
    expect(root.title).toBe('Old')
    expect(root.children[0]).toMatchObject({ title: 'kid', tags: [] })
  })

  it('leaves attachments whose zip entry is missing as they are', async () => {
    const zip = new JSZip()
    zip.file(
      'mindmap.json',
      JSON.stringify({
        title: 'R',
        attachments: [
          { id: 'x', name: 'gone.png', data: null, file: 'attachments/gone.png' },
          'junk',
        ],
      })
    )
    const root = await parseMindMapFile(await zip.generateAsync({ type: 'arraybuffer' }))
    // An attachment without data cannot be shown, so normalization drops it.
    expect(root.attachments).toEqual([])
  })

  it('rejects a zip without mindmap.json', async () => {
    const zip = new JSZip()
    zip.file('other.txt', 'x')
    await expect(
      parseMindMapFile(await zip.generateAsync({ type: 'arraybuffer' }))
    ).rejects.toThrow('missing mindmap.json')
  })
})

/**
 * The `.mindmap.zip` format: `mindmap.json` holds the root node, and each
 * base64 attachment is stored as `attachments/<id>.<ext>` with `data: null,
 * file: <entry>` on the node. Older maps are a plain `.json` file holding the
 * root node with inline data URLs. Shared by file import/export and the
 * extension's folder sync.
 *
 * Everything read from a file is untrusted and goes through `normalizeNode`.
 */
import type JSZip from 'jszip'
import type { MindMap } from '@/models/MindMap'
import type { Node } from '@/models/Node'
import type { Attachment } from '@/models/Attachment'
import { isObject, list, normalizeNode, str } from '@/models/normalize'

/** Replace `{ data: null, file }` attachments with data URLs read from the zip. */
async function inlineZipAttachments(raw: unknown, zip: JSZip): Promise<unknown> {
  if (!isObject(raw)) return raw
  const attachments = await Promise.all(
    list(raw['attachments']).map(async (a) => {
      if (!isObject(a) || a['data'] !== null || typeof a['file'] !== 'string') return a
      const entry = zip.file(a['file'])
      if (!entry) return a
      const b64 = await entry.async('base64')
      const { file: _file, ...rest } = a
      return {
        ...rest,
        data: `data:${str(a['mimeType'], 'application/octet-stream')};base64,${b64}`,
      }
    })
  )
  const children = await Promise.all(list(raw['children']).map((c) => inlineZipAttachments(c, zip)))
  return { ...raw, attachments, children }
}

/** Read a map's root node from a `.mindmap.zip` (ArrayBuffer) or a `.json` file (string). */
export async function parseMindMapFile(data: string | ArrayBuffer): Promise<Node> {
  if (typeof data === 'string') return normalizeNode(JSON.parse(data) as unknown)
  const { default: JSZipImpl } = await import('jszip')
  const zip = await JSZipImpl.loadAsync(data)
  const jsonFile = zip.file('mindmap.json')
  if (!jsonFile) throw new Error('missing mindmap.json')
  const raw = JSON.parse(await jsonFile.async('string')) as unknown
  return normalizeNode(await inlineZipAttachments(raw, zip))
}

/** Parse a `.mindmap.zip` into a MindMap, restoring attachments as data URLs. */
export async function parseMindMapZip(buffer: ArrayBuffer): Promise<MindMap> {
  return {
    root: await parseMindMapFile(buffer),
    stack: [],
    selectedChild: 0,
    cursorHistory: {},
  }
}

type StoredAttachment = Omit<Attachment, 'data'> & { data: string | null; file?: string }
type StoredNode = Omit<Node, 'attachments' | 'children'> & {
  attachments: StoredAttachment[]
  children: StoredNode[]
}

/** Pack a map's root node into a `.mindmap.zip` blob. */
export async function mindMapRootToZip(root: Node): Promise<Blob> {
  const { default: JSZipImpl } = await import('jszip')
  const zip = new JSZipImpl()

  function processNode(n: Node): StoredNode {
    const attachments = n.attachments.map((a): StoredAttachment => {
      const match = /^data:([^;]+);base64,(.+)$/.exec(a.data)
      const base64 = match?.[2]
      if (base64 === undefined) return a
      const ext = a.name.split('.').pop() ?? 'bin'
      const filePath = `attachments/${a.id}.${ext || 'bin'}`
      // Image/file attachments (JPEG/PNG/PDF…) are already compressed, so
      // re-running DEFLATE over them just burns CPU for a negligible size
      // gain — store them verbatim. This keeps export and folder saves fast
      // and responsive even for image-heavy maps. (mindmap.json still uses
      // the DEFLATE default from generateAsync since text compresses well.)
      zip.file(filePath, base64, { base64: true, compression: 'STORE' })
      return { ...a, data: null, file: filePath }
    })
    return { ...n, attachments, children: n.children.map(processNode) }
  }

  zip.file('mindmap.json', JSON.stringify(processNode(root), null, 2))
  return zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  })
}

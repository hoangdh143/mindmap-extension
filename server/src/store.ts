/**
 * Reads and writes mind map files in the user's chosen folder.
 *
 * Two formats, both understood by the MindMap app:
 *   - `*.mindmap.zip` (and any `*.zip`): `mindmap.json` holds the root node;
 *     attachment bytes live in `attachments/<id>.<ext>` entries and the node's
 *     attachment carries `data: null, file: "<entry path>"`.
 *   - `*.json`: the root node, with attachments inline as base64 data URLs.
 *
 * A file is written back in the format it was read from. A map is identified
 * by its root node id, which the bundled app uses as the map's session id.
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import JSZip from 'jszip'
import { type MapNode, normalizeNode, reviewTime, walk } from './tree.js'

/** For promise chains whose failure is deliberately ignored. */
const ignore = (): void => undefined

export type MapFormat = 'zip' | 'json'

export interface LoadedMap {
  file: string
  format: MapFormat
  root: MapNode
  /** Present for zip maps: the original archive, so attachments survive a save. */
  zip?: JSZip
}

export interface MapSummary {
  /** Root node id. */
  id: string
  file: string
  title: string
  nodeCount: number
  modified: string
  /** Opaque change marker (the file's mtime in ms); changes on every write. */
  version: string
  sizeBytes: number
  /** Titles of the first top-level cards (at most 5). */
  topics: string[]
  /** Cards due for review now. Computed when the summary is (re)built. */
  dueCount: number
}

const TRASH = '.trash'

export class MapStore {
  private summaries = new Map<
    string,
    { mtimeMs: number; size: number; summary: MapSummary; reviewTimes: number[] }
  >()
  private locks = new Map<string, Promise<unknown>>()

  constructor(private folder: string) {}

  /** The maps folder. */
  get dir(): string {
    return this.folder
  }

  /** Switch to another maps folder. Edits already under way finish in the old one. */
  setDir(dir: string): void {
    this.folder = dir
    this.summaries.clear()
  }

  async ensureDir(): Promise<void> {
    await fs.mkdir(this.dir, { recursive: true })
  }

  /**
   * Resolve a file name the model or the app supplied to an absolute path that
   * is guaranteed to sit inside the maps folder.
   */
  resolve(file: string): string {
    if (!file || typeof file !== 'string') throw new Error('A file name is required.')
    const abs = path.resolve(this.dir, file)
    const rel = path.relative(this.dir, abs)
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new Error(`"${file}" is outside the mind maps folder.`)
    }
    return abs
  }

  static formatOf(file: string): MapFormat {
    const lower = file.toLowerCase()
    if (lower.endsWith('.zip')) return 'zip'
    if (lower.endsWith('.json')) return 'json'
    throw new Error(`"${file}" is not a mind map file. Use a .mindmap.zip or .json file.`)
  }

  /**
   * Run `fn` with exclusive access to one file, so edits from Claude and from
   * the app never interleave and overwrite each other.
   */
  withLock<T>(file: string, fn: () => Promise<T>): Promise<T> {
    const key = this.resolve(file)
    const prev = this.locks.get(key) ?? Promise.resolve()
    const next = prev.catch(ignore).then(fn)
    this.locks.set(key, next)
    next
      .finally(() => {
        if (this.locks.get(key) === next) this.locks.delete(key)
      })
      .catch(ignore)
    return next
  }

  /** Load, change and save one map under its lock. */
  edit<T>(file: string, mutate: (map: LoadedMap) => T | Promise<T>): Promise<T> {
    return this.withLock(file, async () => {
      const map = await this.load(file)
      const result = await mutate(map)
      await this.save(map)
      return result
    })
  }

  async list(): Promise<MapSummary[]> {
    await this.ensureDir()
    const out: MapSummary[] = []
    const seen = new Set<string>()
    const visit = async (dir: string) => {
      for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
        if (entry.name.startsWith('.')) continue
        const abs = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          await visit(abs)
          continue
        }
        const lower = entry.name.toLowerCase()
        if (!lower.endsWith('.zip') && !lower.endsWith('.json')) continue
        seen.add(abs)
        try {
          const stat = await fs.stat(abs)
          const cached = this.summaries.get(abs)
          if (cached?.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
            // Cards fall due as time passes, so recount from the cached times.
            const now = Date.now()
            cached.summary.dueCount = cached.reviewTimes.filter((t) => t <= now).length
            out.push(cached.summary)
            continue
          }
          const rel = path.relative(this.dir, abs).split(path.sep).join('/')
          const loaded = await this.load(rel)
          const fresh = await fs.stat(abs) // load may have written ids into the file
          let count = 0
          const reviewTimes: number[] = []
          walk(loaded.root, (n) => {
            count++
            const at = reviewTime(n)
            if (at !== null) reviewTimes.push(at)
          })
          const now = Date.now()
          const summary: MapSummary = {
            id: loaded.root.id,
            file: rel,
            title: loaded.root.title,
            nodeCount: count - 1,
            modified: fresh.mtime.toISOString(),
            version: versionOf(fresh.mtimeMs),
            sizeBytes: fresh.size,
            topics: loaded.root.children.slice(0, 5).map((c) => c.title),
            dueCount: reviewTimes.filter((t) => t <= now).length,
          }
          this.summaries.set(abs, {
            mtimeMs: fresh.mtimeMs,
            size: fresh.size,
            summary,
            reviewTimes,
          })
          out.push(summary)
        } catch {
          // Not a mind map (some other .json or .zip); leave it out.
        }
      }
    }
    await visit(this.dir)
    for (const key of this.summaries.keys()) if (!seen.has(key)) this.summaries.delete(key)
    return out.sort((a, b) => b.modified.localeCompare(a.modified))
  }

  /** The file holding the map whose root id is `id`, or null. */
  async findById(id: string): Promise<MapSummary | null> {
    for (const { summary } of this.summaries.values()) {
      if (summary.id !== id) continue
      try {
        const stat = await fs.stat(this.resolve(summary.file))
        if (stat.mtimeMs === Number(summary.version)) return summary
      } catch {
        /* gone: rescan below */
      }
      break
    }
    return (await this.list()).find((m) => m.id === id) ?? null
  }

  async versionOf(file: string): Promise<string> {
    return versionOf((await fs.stat(this.resolve(file))).mtimeMs)
  }

  async exists(file: string): Promise<boolean> {
    try {
      await fs.access(this.resolve(file))
      return true
    } catch {
      return false
    }
  }

  async load(file: string): Promise<LoadedMap> {
    const abs = this.resolve(file)
    const format = MapStore.formatOf(file)
    let buf: Buffer
    try {
      buf = await fs.readFile(abs)
    } catch {
      throw new Error(`No mind map named "${file}". Call list_mindmaps to see the available files.`)
    }
    let map: LoadedMap
    const ids = { added: false }
    const onNewId = () => {
      ids.added = true
    }
    if (format === 'json') {
      const raw = JSON.parse(buf.toString('utf8')) as unknown
      // Accept both a bare root node (what the app exports) and a full MindMap wrapper.
      const rootRaw =
        raw && typeof raw === 'object' && 'root' in raw && !('title' in raw) ? raw.root : raw
      map = { file, format, root: assertMapRoot(rootRaw, file, onNewId) }
    } else {
      const zip = await JSZip.loadAsync(buf)
      const entry = zip.file('mindmap.json')
      if (!entry) throw new Error(`"${file}" has no mindmap.json inside.`)
      const raw = JSON.parse(await entry.async('string')) as unknown
      map = { file, format, root: assertMapRoot(raw, file, onNewId), zip }
    }
    // Maps from older versions may lack node ids. Store the ones just made, so
    // ids stay the same from one read to the next.
    if (ids.added) await this.save(map).catch(ignore)
    return map
  }

  async save(map: LoadedMap): Promise<void> {
    let bytes: Buffer
    if (map.format === 'json') {
      bytes = Buffer.from(JSON.stringify(map.root, null, 2), 'utf8')
    } else {
      const zip = map.zip ?? new JSZip()
      // Drop attachment entries whose node was deleted, so the archive does not grow forever.
      const referenced = new Set<string>()
      walk(map.root, (n) => {
        for (const a of n.attachments) if (typeof a.file === 'string') referenced.add(a.file)
      })
      zip.forEach((relPath, entry) => {
        if (!entry.dir && relPath.startsWith('attachments/') && !referenced.has(relPath)) {
          zip.remove(relPath)
        }
      })
      zip.file('mindmap.json', JSON.stringify(map.root, null, 2))
      bytes = await zip.generateAsync({
        type: 'nodebuffer',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 },
      })
    }
    await this.writeBytes(map.file, bytes)
  }

  /** The map as `.mindmap.zip` bytes, whatever format its file uses. */
  async readAsZip(file: string): Promise<Buffer> {
    if (MapStore.formatOf(file) === 'zip') return fs.readFile(this.resolve(file))
    const { root } = await this.load(file)
    const zip = new JSZip()
    zip.file('mindmap.json', JSON.stringify(root))
    return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
  }

  /**
   * Store a `.mindmap.zip` the app sent. Zip files take the bytes as they are;
   * JSON files get the tree with attachments inlined as data URLs.
   */
  async writeFromZip(file: string, bytes: Buffer, expectedId: string): Promise<void> {
    const zip = await JSZip.loadAsync(bytes)
    const entry = zip.file('mindmap.json')
    if (!entry) throw new Error('The upload has no mindmap.json inside.')
    const root = assertMapRoot(JSON.parse(await entry.async('string')), 'upload')
    if (root.id !== expectedId) throw new Error('The uploaded map has a different id.')
    if (MapStore.formatOf(file) === 'zip') {
      await this.writeBytes(file, bytes)
      return
    }
    await inlineAttachments(root, zip)
    await this.writeBytes(file, Buffer.from(JSON.stringify(root, null, 2), 'utf8'))
  }

  /** The map's root with attachments inlined as data URLs, for use outside the folder. */
  async loadInlined(file: string): Promise<MapNode> {
    const { root, zip } = await this.load(file)
    if (zip) await inlineAttachments(root, zip)
    return root
  }

  /** Write an exported web page into the folder; returns its full path. */
  async writeHtml(file: string, html: string): Promise<string> {
    if (!/\.html?$/i.test(file)) throw new Error(`"${file}" is not an .html file name.`)
    await this.writeBytes(file, Buffer.from(html, 'utf8'))
    return this.resolve(file)
  }

  /**
   * A free `<title><extension>` name in `subfolder`, or at the top of the folder.
   * With `takeExisting`, the plain name even if a file has it.
   */
  async freeName(
    title: string,
    extension = '.mindmap.zip',
    subfolder = '',
    takeExisting = false
  ): Promise<string> {
    const base =
      title
        // eslint-disable-next-line no-control-regex -- control characters are invalid in file names
        .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^\.+/, '')
        .slice(0, 80) || 'Untitled'
    for (let n = 1; ; n++) {
      const name = path.posix.join(subfolder, `${base}${n === 1 ? '' : ` (${n})`}${extension}`)
      if (takeExisting || !(await this.exists(name))) return name
    }
  }

  /** Move a map into the folder's hidden .trash folder instead of deleting it. */
  async trash(file: string): Promise<string> {
    const abs = this.resolve(file)
    const trashDir = path.join(this.dir, TRASH)
    await fs.mkdir(trashDir, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const dest = path.join(trashDir, `${stamp} ${path.basename(abs)}`)
    await fs.rename(abs, dest)
    this.summaries.delete(abs)
    return path.relative(this.dir, dest).split(path.sep).join('/')
  }

  private async writeBytes(file: string, bytes: Buffer): Promise<void> {
    const abs = this.resolve(file)
    await fs.mkdir(path.dirname(abs), { recursive: true })
    // Write to a temp file and rename, so a crash mid-write never leaves a torn map.
    const tmp = `${abs}.${randomUUID()}.tmp`
    await fs.writeFile(tmp, bytes)
    await fs.rename(tmp, abs)
  }
}

/** Replace the attachments stored as entries of `zip` with data URLs. */
async function inlineAttachments(root: MapNode, zip: JSZip): Promise<void> {
  const nodes: MapNode[] = []
  walk(root, (n) => nodes.push(n))
  for (const n of nodes) {
    n.attachments = await Promise.all(
      n.attachments.map(async (a) => {
        if (a.data !== null || typeof a.file !== 'string') return a
        const data = zip.file(a.file)
        if (!data) return a
        const { file: _file, ...rest } = a
        return { ...rest, data: `data:${a.mimeType};base64,${await data.async('base64')}` }
      })
    )
  }
}

function versionOf(mtimeMs: number): string {
  return String(mtimeMs)
}

function assertMapRoot(raw: unknown, file: string, onNewId?: () => void): MapNode {
  if (!raw || typeof raw !== 'object' || typeof (raw as { title?: unknown }).title !== 'string') {
    throw new Error(`"${file}" is not a mind map (no root title).`)
  }
  return normalizeNode(raw as Record<string, unknown>, onNewId)
}

/**
 * Node helpers mirroring src/models/Node.ts in the web app. Kept standalone so
 * the server bundle carries no browser code; field names and defaults must stay
 * in step with the app's Node type, or maps edited here will not load there.
 */
import { randomUUID } from 'node:crypto'

export interface MapAttachment {
  id: string
  name: string
  mimeType: string
  /** Base64 data URL in .json maps; null in zip maps, where `file` names the entry. */
  data: string | null
  file?: string
  size: number
}

export interface MapNode {
  id: string
  title: string
  note: string
  children: MapNode[]
  lastReviewed: string | null
  reviewCount: number
  easinessFactor: number
  interval: number
  feynmanExplanation: string | null
  attachments: MapAttachment[]
  tags: string[]
  /** Unknown fields from newer app versions are carried through untouched. */
  [extra: string]: unknown
}

export interface NodeInput {
  title: string
  note?: string | undefined
  tags?: string[] | undefined
  children?: NodeInput[] | undefined
}

export function normalizeTags(tags: string[] | undefined): string[] {
  const out: string[] = []
  for (const t of tags ?? []) {
    const clean = t.replace(/^#/, '').trim().toLowerCase()
    if (clean && !out.includes(clean)) out.push(clean)
  }
  return out
}

export function createNode(input: NodeInput): MapNode {
  return {
    id: randomUUID(),
    title: input.title,
    note: input.note ?? '',
    children: (input.children ?? []).map(createNode),
    lastReviewed: null,
    reviewCount: 0,
    easinessFactor: 2.5,
    interval: 0,
    feynmanExplanation: null,
    attachments: [],
    tags: normalizeTags(input.tags),
  }
}

/**
 * Fill defaults for fields older maps may lack, keeping anything else as is.
 * `onNewId` is called whenever a node had no id and got a fresh one.
 */
export function normalizeNode(raw: Record<string, unknown>, onNewId?: () => void): MapNode {
  const children = Array.isArray(raw['children']) ? raw['children'] : []
  let id = typeof raw['id'] === 'string' && raw['id'] ? raw['id'] : null
  if (!id) {
    id = randomUUID()
    onNewId?.()
  }
  return {
    ...raw,
    id,
    title: typeof raw['title'] === 'string' ? raw['title'] : '',
    note: typeof raw['note'] === 'string' ? raw['note'] : '',
    children: children.map((c) => normalizeNode(c as Record<string, unknown>, onNewId)),
    lastReviewed: typeof raw['lastReviewed'] === 'string' ? raw['lastReviewed'] : null,
    reviewCount: typeof raw['reviewCount'] === 'number' ? raw['reviewCount'] : 0,
    easinessFactor: typeof raw['easinessFactor'] === 'number' ? raw['easinessFactor'] : 2.5,
    interval: typeof raw['interval'] === 'number' ? raw['interval'] : 0,
    feynmanExplanation:
      typeof raw['feynmanExplanation'] === 'string' ? raw['feynmanExplanation'] : null,
    attachments: Array.isArray(raw['attachments']) ? (raw['attachments'] as MapAttachment[]) : [],
    tags: Array.isArray(raw['tags']) ? (raw['tags'] as string[]) : [],
  }
}

export function walk(
  node: MapNode,
  visit: (n: MapNode, parent: MapNode | null, depth: number) => void,
  parent: MapNode | null = null,
  depth = 0
): void {
  visit(node, parent, depth)
  for (const c of node.children) walk(c, visit, node, depth + 1)
}

export interface Located {
  node: MapNode
  parent: MapNode | null
  /** Titles from the root down to and including this node. */
  trail: string[]
}

export function findNode(root: MapNode, id: string): Located | null {
  function go(n: MapNode, parent: MapNode | null, trail: string[]): Located | null {
    const here = [...trail, n.title]
    if (n.id === id) return { node: n, parent, trail: here }
    for (const c of n.children) {
      const hit = go(c, n, here)
      if (hit) return hit
    }
    return null
  }
  return go(root, null, [])
}

export function requireNode(root: MapNode, id: string | undefined): Located {
  if (!id) return { node: root, parent: null, trail: [root.title] }
  const hit = findNode(root, id)
  if (!hit)
    throw new Error(`No node with id "${id}" in this map. Read the map again to get current ids.`)
  return hit
}

export function isDescendant(ancestor: MapNode, id: string): boolean {
  let found = false
  walk(ancestor, (n) => {
    if (n.id === id) found = true
  })
  return found
}

/** When the card next falls due for review (ms since the epoch); null if never reviewed. */
export function reviewTime(n: MapNode): number | null {
  if (!n.lastReviewed) return null
  return new Date(n.lastReviewed).getTime() + n.interval * 86_400_000
}

export function isDueForReview(n: MapNode, now = Date.now()): boolean {
  const at = reviewTime(n)
  return at !== null && now >= at
}

/** SM-2, identical to reviewNode in the web app. */
export function applyReview(n: MapNode, quality: number): void {
  const q = Math.max(0, Math.min(5, Math.round(quality)))
  const easiness = Math.max(1.3, n.easinessFactor + 0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))
  let interval: number
  if (q < 3) interval = 1
  else if (n.reviewCount === 0) interval = 1
  else if (n.reviewCount === 1) interval = 6
  else interval = Math.max(1, Math.round(n.interval * easiness))
  n.lastReviewed = new Date().toISOString()
  n.reviewCount += 1
  n.easinessFactor = easiness
  n.interval = interval
}

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

export interface OutlineOptions {
  maxDepth: number
  noteChars: number
}

/**
 * Render a subtree as an indented outline the model can read and act on:
 * every line carries the node id needed by the editing tools.
 */
export function renderOutline(start: MapNode, opts: OutlineOptions): string {
  const lines: string[] = []
  function go(n: MapNode, depth: number) {
    const indent = '  '.repeat(depth)
    const tags = n.tags.length ? ` ${n.tags.map((t) => `#${t}`).join(' ')}` : ''
    const extras: string[] = []
    if (n.attachments.length) extras.push(`${n.attachments.length} attachment(s)`)
    if (n.lastReviewed) extras.push(isDueForReview(n) ? 'review due' : 'in review')
    const meta = extras.length ? ` (${extras.join(', ')})` : ''
    lines.push(`${indent}- ${n.title || '(untitled)'}${tags} [id: ${n.id}]${meta}`)
    if (opts.noteChars > 0 && n.note.trim()) {
      lines.push(`${indent}  > ${clip(n.note, opts.noteChars)}`)
    }
    if (depth >= opts.maxDepth) {
      if (n.children.length) lines.push(`${indent}  … ${n.children.length} child node(s) not shown`)
      return
    }
    for (const c of n.children) go(c, depth + 1)
  }
  go(start, 0)
  return lines.join('\n')
}

/** Turn an indented markdown bullet list into node inputs. */
export function parseOutline(text: string): NodeInput[] {
  const roots: NodeInput[] = []
  const stack: { indent: number; node: NodeInput }[] = []
  for (const rawLine of text.split(/\r?\n/)) {
    if (!rawLine.trim()) continue
    const expanded = rawLine.replace(/\t/g, '    ')
    const indent = expanded.length - expanded.trimStart().length
    let body = expanded.trim().replace(/^([-*+]|\d+[.)])\s+/, '')
    const tags: string[] = []
    body = body
      .replace(/(^|\s)#(\p{L}[\p{L}\p{N}_-]*)/gu, (_m, _sp, tag: string) => {
        tags.push(tag)
        return ''
      })
      .trim()
    if (!body) continue
    const node: NodeInput = { title: body, tags, children: [] }
    while (stack.length && (stack.at(-1)?.indent ?? -1) >= indent) stack.pop()
    const parent = stack.at(-1)
    if (parent) (parent.node.children ??= []).push(node)
    else roots.push(node)
    stack.push({ indent, node })
  }
  return roots
}

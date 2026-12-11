import { v4 as uuidv4 } from 'uuid'
import type { Attachment } from './Attachment'

export interface Node {
  id: string
  title: string
  note: string
  children: Node[]
  lastReviewed: string | null
  reviewCount: number
  easinessFactor: number
  interval: number
  feynmanExplanation: string | null
  attachments: Attachment[]
  /** Lowercase topic tags. Older maps lack them; `normalizeNode` fills in []. */
  tags: string[]
}

export function createNode(title: string): Node {
  return {
    id: uuidv4(),
    title,
    note: '',
    children: [],
    lastReviewed: null,
    reviewCount: 0,
    easinessFactor: 2.5,
    interval: 0,
    feynmanExplanation: null,
    attachments: [],
    tags: [],
  }
}

export function isDueForReview(node: Node): boolean {
  if (!node.lastReviewed) return false
  const last = new Date(node.lastReviewed)
  const due = new Date(last.getTime() + node.interval * 86400000)
  return new Date() >= due
}

export function reviewNode(node: Node, quality: number): Node {
  const q = Math.max(0, Math.min(5, quality))
  const newEasiness = Math.max(1.3, node.easinessFactor + 0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))
  let newInterval: number
  if (q < 3) {
    newInterval = 1
  } else {
    if (node.reviewCount === 0) newInterval = 1
    else if (node.reviewCount === 1) newInterval = 6
    else newInterval = Math.max(1, Math.round(node.interval * newEasiness))
  }
  return {
    ...node,
    lastReviewed: new Date().toISOString(),
    reviewCount: node.reviewCount + 1,
    easinessFactor: newEasiness,
    interval: newInterval,
  }
}

export function countDueForReview(node: Node): number {
  const self = isDueForReview(node) ? 1 : 0
  return self + node.children.reduce((sum, c) => sum + countDueForReview(c), 0)
}

export function countScheduledForReview(node: Node): number {
  const self = node.lastReviewed !== null ? 1 : 0
  return self + node.children.reduce((sum, c) => sum + countScheduledForReview(c), 0)
}

export interface SearchResult {
  path: number[]
  title: string
  snippet: string
}

export function searchNode(node: Node, query: string, path: number[] = []): SearchResult[] {
  const results: SearchResult[] = []
  const raw = query.toLowerCase().trim()
  // `#tag` or `tag:tag` searches tags only; anything else matches title/note/tags.
  const tagQuery = raw.startsWith('#')
    ? raw.slice(1).trim()
    : raw.startsWith('tag:')
      ? raw.slice(4).trim()
      : null

  function walk(n: Node, p: number[]) {
    const tags = n.tags
    if (tagQuery !== null) {
      if (tagQuery && tags.some((t) => t.includes(tagQuery))) {
        results.push({ path: p, title: n.title, snippet: tags.map((t) => `#${t}`).join(' ') })
      }
    } else if (
      n.title.toLowerCase().includes(raw) ||
      n.note.toLowerCase().includes(raw) ||
      tags.some((t) => t.includes(raw))
    ) {
      const idx = n.note.toLowerCase().indexOf(raw)
      const snippet = idx >= 0 ? n.note.slice(Math.max(0, idx - 20), idx + 60) : n.title
      results.push({ path: p, title: n.title, snippet })
    }
    n.children.forEach((child, i) => walk(child, [...p, i]))
  }
  walk(node, path)
  return results
}

export interface DueNode {
  path: number[]
  node: Node
}

export function collectDueNodes(node: Node, path: number[] = []): DueNode[] {
  const results: DueNode[] = []
  if (isDueForReview(node)) results.push({ path, node })
  node.children.forEach((child, i) => {
    results.push(...collectDueNodes(child, [...path, i]))
  })
  return results
}

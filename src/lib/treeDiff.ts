import type { Node } from '@/models/Node'

export type ChangeKind = 'added' | 'changed'

export interface TreeDiff {
  /** Cards that are new or whose title, note or tags changed, by id. */
  changes: Map<string, ChangeKind>
  removed: number
}

function index(root: Node): Map<string, Node> {
  const out = new Map<string, Node>()
  const walk = (n: Node) => {
    out.set(n.id, n)
    n.children.forEach(walk)
  }
  walk(root)
  return out
}

const sameTags = (a: string[], b: string[]) =>
  a.length === b.length && a.every((t, i) => t === b[i])

/** What changed from `before` to `after`, matching cards by id. */
export function diffTrees(before: Node, after: Node): TreeDiff {
  const old = index(before)
  const changes = new Map<string, ChangeKind>()
  const seen = new Set<string>()
  const walk = (n: Node) => {
    seen.add(n.id)
    const prev = old.get(n.id)
    if (!prev) changes.set(n.id, 'added')
    else if (prev.title !== n.title || prev.note !== n.note || !sameTags(prev.tags, n.tags))
      changes.set(n.id, 'changed')
    n.children.forEach(walk)
  }
  walk(after)
  let removed = 0
  for (const id of old.keys()) if (!seen.has(id)) removed++
  return { changes, removed }
}

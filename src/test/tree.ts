import { createNode, type Node } from '@/models/Node'
import type { MindMap } from '@/models/MindMap'

/** A node with the given title, children and any other fields overridden. */
export function node(title: string, children: Node[] = [], extra: Partial<Node> = {}): Node {
  return { ...createNode(title), children, ...extra }
}

/** A map around `root`, with the cursor on the first top-level card. */
export function mapOf(root: Node, extra: Partial<MindMap> = {}): MindMap {
  return { root, stack: [], selectedChild: 0, cursorHistory: {}, bookmarks: [], ...extra }
}

/** A date `days` days before now, as an ISO string. */
export function daysAgo(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString()
}

/**
 * A small sample tree:
 *
 *   Root
 *   ├─ A          (note "alpha note", tag "exam")
 *   │  ├─ A1
 *   │  └─ A2
 *   ├─ B
 *   │  └─ B1
 *   │     └─ B1a
 *   └─ C
 */
export function sampleTree(): Node {
  return node('Root', [
    node('A', [node('A1'), node('A2')], { note: 'alpha note', tags: ['exam'] }),
    node('B', [node('B1', [node('B1a')])]),
    node('C'),
  ])
}

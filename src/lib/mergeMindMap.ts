import type { Node } from '@/models/Node'

function buildNodeMap(node: Node, map = new Map<string, Node>()): Map<string, Node> {
  map.set(node.id, node)
  for (const child of node.children) buildNodeMap(child, map)
  return map
}

function mergeNode(remote: Node, localMap: Map<string, Node>): Node {
  const local = localMap.get(remote.id)

  // For matching nodes, local content wins — preserves unsaved edits.
  const base: Node = local
    ? {
        ...remote,
        title: local.title,
        note: local.note,
        tags: local.tags,
        feynmanExplanation: local.feynmanExplanation,
        attachments: local.attachments,
        lastReviewed: local.lastReviewed,
        reviewCount: local.reviewCount,
        easinessFactor: local.easinessFactor,
        interval: local.interval,
      }
    : remote

  // Use remote's child structure, merged recursively.
  const mergedChildren = remote.children.map((child) => mergeNode(child, localMap))

  // Append children that exist locally but not in remote (locally added nodes).
  const remoteChildIds = new Set(remote.children.map((c) => c.id))
  const locallyAdded = (local?.children ?? [])
    .filter((c) => !remoteChildIds.has(c.id))
    .map((c) => mergeNode(c, localMap))

  return { ...base, children: [...mergedChildren, ...locallyAdded] }
}

/**
 * Merge a freshly fetched remote root into the current local root.
 * - Local content wins for nodes present in both trees.
 * - Locally-added nodes (not in remote) are appended to their parent's children.
 * - Remotely-added nodes (not in local) are included as-is.
 */
export function mergeMindMapTrees(remoteRoot: Node, localRoot: Node): Node {
  const localMap = buildNodeMap(localRoot)
  return mergeNode(remoteRoot, localMap)
}

/** Return the longest prefix of `stack` that still resolves in the given tree. */
export function trimStack(root: Node, stack: number[]): number[] {
  let node = root
  const valid: number[] = []
  for (const idx of stack) {
    const child = node.children[idx]
    if (!child) break
    valid.push(idx)
    node = child
  }
  return valid
}

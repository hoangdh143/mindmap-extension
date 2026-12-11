import { type Node, createNode } from './Node'
import type { Attachment } from './Attachment'

/**
 * A saved pointer to a card. Targets the node by `id` (stable across edits and
 * reorders) rather than by path. `title` is a snapshot taken when bookmarked so
 * the list still has a label if the node is later deleted; the live title is
 * preferred for display when the node still exists.
 */
export interface Bookmark {
  nodeId: string
  title: string
  createdAt: string
}

export interface MindMap {
  root: Node
  stack: number[]
  selectedChild: number
  cursorHistory: Record<string, number>
  /** Optional for backward-compat with maps saved before bookmarks existed. */
  bookmarks?: Bookmark[]
  /** Stamped by persistMindMap on every save; surfaces "last edited" on the maps page. */
  updatedAt?: string
}

export function createMindMap(): MindMap {
  const root = createNode('Root')
  return { root, stack: [], selectedChild: 0, cursorHistory: {}, bookmarks: [] }
}

export function isBookmarked(mm: MindMap, nodeId: string): boolean {
  return (mm.bookmarks ?? []).some((b) => b.nodeId === nodeId)
}

export function addBookmark(mm: MindMap, nodeId: string, title: string): MindMap {
  if (isBookmarked(mm, nodeId)) return mm
  const bookmark: Bookmark = { nodeId, title, createdAt: new Date().toISOString() }
  return { ...mm, bookmarks: [...(mm.bookmarks ?? []), bookmark] }
}

export function removeBookmark(mm: MindMap, nodeId: string): MindMap {
  return { ...mm, bookmarks: (mm.bookmarks ?? []).filter((b) => b.nodeId !== nodeId) }
}

export function toggleBookmark(mm: MindMap, nodeId: string, title: string): MindMap {
  return isBookmarked(mm, nodeId) ? removeBookmark(mm, nodeId) : addBookmark(mm, nodeId, title)
}

/** The node at `path`, or undefined when the path leads nowhere. */
export function findNodeAtPath(root: Node, path: readonly number[]): Node | undefined {
  let node: Node | undefined = root
  for (const idx of path) {
    node = node.children[idx]
    if (!node) return undefined
  }
  return node
}

/** The node at `path`. Throws when the path leads nowhere: callers pass paths from the current tree. */
export function getNodeAtPath(root: Node, path: readonly number[]): Node {
  const node = findNodeAtPath(root, path)
  if (!node) throw new Error(`No node at path [${path.join(', ')}]`)
  return node
}

export function currentNode(mm: MindMap): Node {
  return getNodeAtPath(mm.root, mm.stack)
}

export function selectedNode(mm: MindMap): Node | null {
  const node = currentNode(mm)
  if (node.children.length === 0) return null
  return node.children[mm.selectedChild] ?? null
}

export function updateNodeAtPath(root: Node, path: number[], updater: (n: Node) => Node): Node {
  if (path.length === 0) return updater(root)
  const idx = path[0]
  return {
    ...root,
    children: root.children.map((child, i) =>
      i === idx ? updateNodeAtPath(child, path.slice(1), updater) : child
    ),
  }
}

export function enterChild(mm: MindMap): MindMap {
  const node = currentNode(mm)
  if (node.children.length === 0) return mm
  const childIndex = Math.min(mm.selectedChild, node.children.length - 1)
  const child = node.children[childIndex]
  if (!child) return mm
  const newStack = [...mm.stack, childIndex]
  const key = newStack.slice(0, -1).join(',')
  const remembered = mm.cursorHistory[newStack.join(',')]
  return {
    ...mm,
    stack: newStack,
    // Clamp: the remembered row may point past the end if children were deleted
    // while we were away.
    selectedChild: Math.max(0, Math.min(remembered ?? 0, child.children.length - 1)),
    cursorHistory: { ...mm.cursorHistory, [key]: childIndex },
  }
}

/**
 * Record where the cursor is sitting in the column keyed by the current stack,
 * so returning to that column restores the row instead of snapping back to the
 * first card. Every navigation that *leaves* a column goes through this.
 */
function rememberCursor(mm: MindMap): MindMap['cursorHistory'] {
  return { ...mm.cursorHistory, [mm.stack.join(',')]: mm.selectedChild }
}

export function goUp(mm: MindMap): MindMap {
  if (mm.stack.length === 0) return mm
  const newStack = mm.stack.slice(0, -1)
  const parentSelectedChild = mm.stack.at(-1) ?? 0
  return {
    ...mm,
    stack: newStack,
    selectedChild: parentSelectedChild,
    cursorHistory: rememberCursor(mm),
  }
}

export function goToRoot(mm: MindMap): MindMap {
  return { ...mm, stack: [], selectedChild: 0 }
}

export function setSelectedChild(mm: MindMap, idx: number): MindMap {
  const node = currentNode(mm)
  const clamped = Math.max(0, Math.min(node.children.length - 1, idx))
  return { ...mm, selectedChild: clamped }
}

export function renameSelected(mm: MindMap, title: string): MindMap {
  const path = [...mm.stack, mm.selectedChild]
  return {
    ...mm,
    root: updateNodeAtPath(mm.root, path, (n) => ({ ...n, title })),
  }
}

export function updateSelectedNode(
  mm: MindMap,
  title: string,
  note: string,
  attachments: Attachment[]
): MindMap {
  const path = [...mm.stack, mm.selectedChild]
  return {
    ...mm,
    root: updateNodeAtPath(mm.root, path, (n) => ({ ...n, title, note, attachments })),
  }
}

export function deleteSelected(mm: MindMap): MindMap {
  const node = currentNode(mm)
  if (node.children.length === 0) return mm
  const newChildren = node.children.filter((_, i) => i !== mm.selectedChild)
  const updatedRoot = updateNodeAtPath(mm.root, mm.stack, (n) => ({
    ...n,
    children: newChildren,
  }))
  const newSelected = Math.max(0, Math.min(mm.selectedChild, newChildren.length - 1))
  return { ...mm, root: updatedRoot, selectedChild: newSelected }
}

export function navigateToPath(mm: MindMap, path: number[]): MindMap {
  const cursorHistory = rememberCursor(mm)
  if (path.length === 0) return { ...mm, stack: [], selectedChild: 0, cursorHistory }
  const parentPath = path.slice(0, -1)
  const childIndex = path.at(-1) ?? 0
  return { ...mm, stack: parentPath, selectedChild: childIndex, cursorHistory }
}

export function updateNodeOnPath(mm: MindMap, path: number[], updater: (n: Node) => Node): MindMap {
  return { ...mm, root: updateNodeAtPath(mm.root, path, updater) }
}

/**
 * Find the path (array of child indices, relative to root) of the first node
 * whose title matches `title` case-insensitively. Returns null when none exists.
 * Used by the "subscript" cross-link feature to resolve a [[term]] to a card.
 */
export function findPathByTitle(root: Node, title: string): number[] | null {
  const target = title.trim().toLowerCase()
  if (!target) return null
  function walk(node: Node, path: number[]): number[] | null {
    for (let i = 0; i < node.children.length; i++) {
      const child = node.children[i]
      if (!child) continue
      const childPath = [...path, i]
      if (child.title.trim().toLowerCase() === target) return childPath
      const found = walk(child, childPath)
      if (found) return found
    }
    return null
  }
  return walk(root, [])
}

/**
 * Find the path (array of child indices, relative to root) of the node with the
 * given id. Returns null when not found. Used to resolve the URL's ?card=<id>
 * back to a navigable location.
 */
export function findPathById(root: Node, id: string): number[] | null {
  function walk(node: Node, path: number[]): number[] | null {
    for (let i = 0; i < node.children.length; i++) {
      const child = node.children[i]
      if (!child) continue
      const childPath = [...path, i]
      if (child.id === id) return childPath
      const found = walk(child, childPath)
      if (found) return found
    }
    return null
  }
  return walk(root, [])
}

export function getPathTitles(root: Node, path: number[]): string[] {
  const titles: string[] = [root.title]
  let node: Node | undefined = root
  for (const idx of path) {
    node = node.children[idx]
    if (!node) break
    titles.push(node.title)
  }
  return titles
}

export function moveNode(
  mm: MindMap,
  fromParentPath: number[],
  fromIndex: number,
  toParentPath: number[],
  toIndex: number
): MindMap {
  const nodeToMove = getNodeAtPath(mm.root, [...fromParentPath, fromIndex])

  // Remove from source
  const rootAfterRemoval = updateNodeAtPath(mm.root, fromParentPath, (parent) => ({
    ...parent,
    children: parent.children.filter((_, i) => i !== fromIndex),
  }))

  // If toParentPath passes through fromParentPath, the sibling index at that level shifted
  let adjustedToPath = [...toParentPath]
  if (
    toParentPath.length > fromParentPath.length &&
    fromParentPath.every((v, i) => toParentPath[i] === v)
  ) {
    const depth = fromParentPath.length
    const atDepth = toParentPath[depth] ?? 0
    if (atDepth > fromIndex) {
      adjustedToPath = [
        ...toParentPath.slice(0, depth),
        atDepth - 1,
        ...toParentPath.slice(depth + 1),
      ]
    }
  }

  // Insert at destination
  const newRoot = updateNodeAtPath(rootAfterRemoval, adjustedToPath, (parent) => {
    const children = [...parent.children]
    children.splice(toIndex, 0, nodeToMove)
    return { ...parent, children }
  })

  // Adjust navigation stack for the removal
  let newStack = [...mm.stack]
  if (
    newStack.length > fromParentPath.length &&
    fromParentPath.every((v, i) => newStack[i] === v)
  ) {
    const d = fromParentPath.length
    const atDepth = newStack[d] ?? 0
    if (atDepth === fromIndex) {
      newStack = newStack.slice(0, d)
    } else if (atDepth > fromIndex) {
      newStack = [...newStack.slice(0, d), atDepth - 1, ...newStack.slice(d + 1)]
    }
  }

  // Adjust navigation stack for the insertion
  if (
    newStack.length > adjustedToPath.length &&
    adjustedToPath.every((v, i) => newStack[i] === v)
  ) {
    const d = adjustedToPath.length
    const atDepth = newStack[d] ?? 0
    if (atDepth >= toIndex) {
      newStack = [...newStack.slice(0, d), atDepth + 1, ...newStack.slice(d + 1)]
    }
  }

  // Adjust selectedChild
  let sel = mm.selectedChild
  if (mm.stack.join(',') === fromParentPath.join(',')) {
    if (sel === fromIndex) sel = Math.max(0, sel - 1)
    else if (sel > fromIndex) sel -= 1
  }
  if (newStack.join(',') === adjustedToPath.join(',')) {
    if (sel >= toIndex) sel += 1
  }

  return { ...mm, root: newRoot, stack: newStack, selectedChild: sel }
}

export function reorderChild(
  mm: MindMap,
  parentPath: number[],
  fromIndex: number,
  toIndex: number
): MindMap {
  if (fromIndex === toIndex) return mm
  const newRoot = updateNodeAtPath(mm.root, parentPath, (parent) => {
    const children = [...parent.children]
    const [removed] = children.splice(fromIndex, 1)
    if (removed) children.splice(toIndex, 0, removed)
    return { ...parent, children }
  })
  let newSelected = mm.selectedChild
  if (mm.stack.join(',') === parentPath.join(',')) {
    const s = mm.selectedChild
    if (s === fromIndex) {
      newSelected = toIndex
    } else {
      const afterRemoval = s > fromIndex ? s - 1 : s
      newSelected = afterRemoval >= toIndex ? afterRemoval + 1 : afterRemoval
    }
  }
  return { ...mm, root: newRoot, selectedChild: newSelected }
}

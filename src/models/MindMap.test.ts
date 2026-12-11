import { describe, expect, it } from 'vitest'
import {
  addBookmark,
  createMindMap,
  currentNode,
  deleteSelected,
  enterChild,
  findNodeAtPath,
  findPathById,
  findPathByTitle,
  getNodeAtPath,
  getPathTitles,
  goToRoot,
  goUp,
  isBookmarked,
  moveNode,
  navigateToPath,
  removeBookmark,
  renameSelected,
  reorderChild,
  selectedNode,
  setSelectedChild,
  toggleBookmark,
  updateNodeOnPath,
  updateSelectedNode,
} from './MindMap'
import { mapOf, node, sampleTree } from '@/test/tree'

const titles = (n: { children: { title: string }[] }) => n.children.map((c) => c.title)

describe('createMindMap', () => {
  it('starts with an empty root and the cursor at the top', () => {
    const mm = createMindMap()
    expect(mm.root.title).toBe('Root')
    expect(mm.root.children).toEqual([])
    expect(mm.stack).toEqual([])
    expect(selectedNode(mm)).toBeNull()
  })
})

describe('bookmarks', () => {
  it('adds once, removes and toggles', () => {
    let mm = mapOf(node('Root'))
    mm = addBookmark(mm, 'n1', 'One')
    mm = addBookmark(mm, 'n1', 'One again')
    expect(mm.bookmarks).toHaveLength(1)
    expect(isBookmarked(mm, 'n1')).toBe(true)
    mm = toggleBookmark(mm, 'n1', 'One')
    expect(isBookmarked(mm, 'n1')).toBe(false)
    mm = toggleBookmark(mm, 'n2', 'Two')
    expect(mm.bookmarks?.map((b) => b.title)).toEqual(['Two'])
    expect(removeBookmark(mm, 'n2').bookmarks).toEqual([])
  })
  it('works on maps saved before bookmarks existed', () => {
    const mm = { root: node('Root'), stack: [], selectedChild: 0, cursorHistory: {} }
    expect(isBookmarked(mm, 'x')).toBe(false)
    expect(addBookmark(mm, 'x', 'X').bookmarks).toHaveLength(1)
    expect(removeBookmark(mm, 'x').bookmarks).toEqual([])
  })
})

describe('paths', () => {
  const root = sampleTree()
  it('finds nodes by path', () => {
    expect(findNodeAtPath(root, [1, 0, 0])?.title).toBe('B1a')
    expect(findNodeAtPath(root, [])).toBe(root)
    expect(findNodeAtPath(root, [5])).toBeUndefined()
    expect(getNodeAtPath(root, [0, 1]).title).toBe('A2')
    expect(() => getNodeAtPath(root, [0, 9])).toThrow('No node at path [0, 9]')
  })
  it('finds paths by title (case-insensitive, trimmed) and by id', () => {
    expect(findPathByTitle(root, '  b1A ')).toEqual([1, 0, 0])
    expect(findPathByTitle(root, 'missing')).toBeNull()
    expect(findPathByTitle(root, '   ')).toBeNull()
    const id = getNodeAtPath(root, [0, 1]).id
    expect(findPathById(root, id)).toEqual([0, 1])
    expect(findPathById(root, 'nope')).toBeNull()
  })
  it('lists titles from the root along a path, stopping at a dead end', () => {
    expect(getPathTitles(root, [1, 0])).toEqual(['Root', 'B', 'B1'])
    expect(getPathTitles(root, [2, 7])).toEqual(['Root', 'C'])
  })
})

describe('navigation', () => {
  it('enters the selected card and remembers where the cursor was', () => {
    let mm = mapOf(sampleTree(), { selectedChild: 1 })
    mm = enterChild(mm)
    expect(mm.stack).toEqual([1])
    expect(currentNode(mm).title).toBe('B')
    expect(selectedNode(mm)?.title).toBe('B1')
    mm = goUp(mm)
    expect(mm.stack).toEqual([])
    expect(mm.selectedChild).toBe(1)
  })
  it('restores the remembered row when coming back into a column', () => {
    let mm = mapOf(sampleTree())
    mm = enterChild(mm) // into A
    mm = setSelectedChild(mm, 1) // A2
    mm = goUp(mm)
    mm = enterChild(mm)
    expect(selectedNode(mm)?.title).toBe('A2')
  })
  it('clamps a remembered row that no longer exists', () => {
    const mm = mapOf(sampleTree(), { cursorHistory: { '0': 9 } })
    expect(enterChild(mm).selectedChild).toBe(1)
  })
  it('does nothing when there is nowhere to go', () => {
    const empty = mapOf(node('Root'))
    expect(enterChild(empty)).toBe(empty)
    expect(goUp(empty)).toBe(empty)
  })
  it('clamps the selection and jumps to the root', () => {
    let mm = mapOf(sampleTree())
    expect(setSelectedChild(mm, 99).selectedChild).toBe(2)
    expect(setSelectedChild(mm, -3).selectedChild).toBe(0)
    mm = navigateToPath(mm, [1, 0, 0])
    expect(mm.stack).toEqual([1, 0])
    expect(mm.selectedChild).toBe(0)
    expect(goToRoot(mm)).toMatchObject({ stack: [], selectedChild: 0 })
    expect(navigateToPath(mm, [])).toMatchObject({ stack: [], selectedChild: 0 })
  })
})

describe('editing', () => {
  it('renames and updates the selected card without touching others', () => {
    const mm = mapOf(sampleTree(), { selectedChild: 2 })
    const renamed = renameSelected(mm, 'C!')
    expect(titles(renamed.root)).toEqual(['A', 'B', 'C!'])
    expect(renamed.root.children[0]).toBe(mm.root.children[0])
    const updated = updateSelectedNode(mm, 'Cee', 'note', [])
    expect(updated.root.children[2]).toMatchObject({ title: 'Cee', note: 'note' })
    const deep = updateNodeOnPath(mm, [1, 0, 0], (n) => ({ ...n, note: 'deep' }))
    expect(getNodeAtPath(deep.root, [1, 0, 0]).note).toBe('deep')
  })
  it('deletes the selected card and keeps the cursor in range', () => {
    let mm = mapOf(sampleTree(), { selectedChild: 2 })
    mm = deleteSelected(mm)
    expect(titles(mm.root)).toEqual(['A', 'B'])
    expect(mm.selectedChild).toBe(1)
    const empty = mapOf(node('Root'))
    expect(deleteSelected(empty)).toBe(empty)
  })
})

describe('reorderChild', () => {
  it('moves a card within its column and follows the selection', () => {
    const mm = mapOf(sampleTree(), { selectedChild: 0 })
    const moved = reorderChild(mm, [], 0, 2)
    expect(titles(moved.root)).toEqual(['B', 'C', 'A'])
    expect(moved.selectedChild).toBe(2)
    expect(reorderChild(mm, [], 1, 1)).toBe(mm)
  })
  it('shifts a selection that the move passes over', () => {
    const mm = mapOf(sampleTree(), { selectedChild: 1 })
    expect(reorderChild(mm, [], 0, 2).selectedChild).toBe(0)
    expect(reorderChild(mm, [], 2, 0).selectedChild).toBe(2)
  })
  it('leaves the selection alone when another column is reordered', () => {
    const mm = mapOf(sampleTree(), { selectedChild: 1 })
    const moved = reorderChild(mm, [0], 0, 1)
    expect(titles(moved.root.children[0] ?? node(''))).toEqual(['A2', 'A1'])
    expect(moved.selectedChild).toBe(1)
  })
})

describe('moveNode', () => {
  it('moves a card into another parent', () => {
    const mm = mapOf(sampleTree())
    const moved = moveNode(mm, [], 2, [0], 1) // C into A at 1
    expect(titles(moved.root)).toEqual(['A', 'B'])
    expect(titles(getNodeAtPath(moved.root, [0]))).toEqual(['A1', 'C', 'A2'])
  })
  it('adjusts the destination path when the source sibling came before it', () => {
    const mm = mapOf(sampleTree())
    const moved = moveNode(mm, [], 0, [1], 0) // A into B (B shifts from 1 to 0)
    expect(titles(moved.root)).toEqual(['B', 'C'])
    expect(titles(getNodeAtPath(moved.root, [0]))).toEqual(['A', 'B1'])
  })
  it('keeps the selection on the same card in the source column', () => {
    const mm = mapOf(sampleTree(), { selectedChild: 2 })
    const moved = moveNode(mm, [], 0, [1], 0)
    expect(selectedNode(moved)?.title).toBe('C')
    const onMoved = moveNode(mapOf(sampleTree(), { selectedChild: 0 }), [], 0, [1], 0)
    expect(onMoved.selectedChild).toBe(0)
  })
  it('fixes the open column stack when a card above it moves', () => {
    // Inside B (stack [1]); move A (index 0) into C: B shifts to index 0.
    const mm = mapOf(sampleTree(), { stack: [1], selectedChild: 0 })
    const moved = moveNode(mm, [], 0, [2], 0)
    expect(moved.stack).toEqual([0])
    expect(currentNode(moved).title).toBe('B')
  })
  it('closes the column of the card that moved', () => {
    const mm = mapOf(sampleTree(), { stack: [1, 0], selectedChild: 0 })
    const moved = moveNode(mm, [], 1, [0], 0) // move B (open) into A
    expect(moved.stack).toEqual([])
  })
  it('shifts the open column when a card is inserted before it', () => {
    const mm = mapOf(sampleTree(), { stack: [1], selectedChild: 0 })
    const moved = moveNode(mm, [0], 0, [], 0) // A1 to the top level, before B
    expect(titles(moved.root)).toEqual(['A1', 'A', 'B', 'C'])
    expect(currentNode(moved).title).toBe('B')
  })
  it('shifts the selection in the destination column', () => {
    const mm = mapOf(sampleTree(), { selectedChild: 1 })
    const moved = moveNode(mm, [0], 0, [], 0)
    expect(selectedNode(moved)?.title).toBe('B')
  })
})

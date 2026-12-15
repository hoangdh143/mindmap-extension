/**
 * Layout for the exported page's map: a left-to-right tree of the cards that
 * are not folded away, with columns as wide as their widest card.
 */
import { hierarchy, tree } from 'd3-hierarchy'
import type { Node } from '@/models/Node'

export const CARD_H = 34
const ROW_H = 44
const COL_GAP = 64

/** A card's place in the tree as a string key: child indexes from the root. */
export const pathKey = (path: readonly number[]): string => path.join('.')

export interface PlacedCard {
  key: string
  path: number[]
  node: Node
  /** Left edge. */
  x: number
  /** Vertical middle. */
  y: number
  width: number
  folded: boolean
}

interface CardLink {
  key: string
  /** Index of the top-level branch, for its color. */
  branch: number
  d: string
}

export interface Bounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

interface ViewerLayout {
  cards: PlacedCard[]
  links: CardLink[]
  bounds: Bounds
}

interface Item {
  node: Node
  path: number[]
}

export function layoutCards(
  root: Node,
  folded: ReadonlySet<string>,
  widthOf: (node: Node, isRoot: boolean) => number
): ViewerLayout {
  const placed = tree<Item>().nodeSize([ROW_H, 1])(
    hierarchy<Item>({ node: root, path: [] }, ({ node, path }) =>
      folded.has(pathKey(path))
        ? []
        : node.children.map((child, i) => ({ node: child, path: [...path, i] }))
    )
  )

  const colWidth: number[] = []
  placed.each((d) => {
    colWidth[d.depth] = Math.max(colWidth[d.depth] ?? 0, widthOf(d.data.node, d.depth === 0))
  })
  const colX: number[] = []
  let x = 0
  for (const w of colWidth) {
    colX.push(x)
    x += w + COL_GAP
  }

  const cards: PlacedCard[] = []
  const links: CardLink[] = []
  const bounds = { minX: 0, minY: 0, maxX: x - COL_GAP, maxY: 0 }
  placed.each((d) => {
    const { node, path } = d.data
    const key = pathKey(path)
    const left = colX[d.depth] ?? 0
    const width = widthOf(node, d.depth === 0)
    cards.push({ key, path, node, x: left, y: d.x, width, folded: folded.has(key) })
    bounds.minY = Math.min(bounds.minY, d.x - CARD_H / 2)
    bounds.maxY = Math.max(bounds.maxY, d.x + CARD_H / 2)
    if (!d.parent) return
    const from = (colX[d.depth - 1] ?? 0) + widthOf(d.parent.data.node, d.depth === 1)
    const mid = left - COL_GAP / 2
    links.push({
      key,
      branch: path[0] ?? 0,
      // Straight to the end of the parent's column, then a curve to the card.
      d: `M${from},${d.parent.x}H${left - COL_GAP}C${mid},${d.parent.x} ${mid},${d.x} ${left},${d.x}`,
    })
  })
  return { cards, links, bounds }
}

/** Keys of every card with children at `depth` or deeper (the root is 0). */
export function foldableKeys(root: Node, depth: number): Set<string> {
  const keys = new Set<string>()
  const visit = (n: Node, path: number[]) => {
    if (n.children.length && path.length >= depth) keys.add(pathKey(path))
    n.children.forEach((c, i) => visit(c, [...path, i]))
  }
  visit(root, [])
  return keys
}

/** `folded` with every card above `path` opened, so the card there shows. */
export function revealPath(folded: ReadonlySet<string>, path: readonly number[]): Set<string> {
  const next = new Set(folded)
  for (let i = 0; i < path.length; i++) next.delete(pathKey(path.slice(0, i)))
  return next
}

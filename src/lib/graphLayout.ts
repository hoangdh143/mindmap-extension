/**
 * Pure layout computation for the graph view. Turns a MindMap's Node tree into
 * flat, render-ready geometry using d3-hierarchy. Designed to stay cheap on very
 * large maps (10k+ nodes):
 *
 *  - Parent→child edges collapse into one combined SVG path per top-level
 *    branch (so each branch draws in its own color).
 *  - Node dots are emitted as a handful of combined arc-paths grouped by
 *    branch, plus review-state rings (instead of one DOM element per node).
 *  - A lowercase title → coordinate index is built in the same single pass that
 *    assigns paths, so resolving `[[wiki link]]` cross-links is O(1) per term
 *    rather than re-walking the tree.
 *
 * The component layers interaction (hit-testing, hover, focus) on top via a
 * quadtree, so the static scene never needs per-node DOM.
 */
import { hierarchy, tree, type HierarchyNode } from 'd3-hierarchy'
import type { Node } from '@/models/Node'
import { isDueForReview } from '@/models/Node'
import { extractCardTerms } from '@/lib/cardLinks'

export type GraphLayoutKind = 'radial' | 'tree'
export type NodeState = 'due' | 'reviewed' | 'new'

export interface GraphNode {
  id: string
  title: string
  /** Index path from root (root === []). Feeds navTo(). */
  path: number[]
  depth: number
  x: number
  y: number
  state: NodeState
  /** Number of direct children (0 === leaf). Marks LOD frontier dots. */
  childCount: number
  /** Total descendants below this node. Sizes the collapsed-subtree ring. */
  descendantCount: number
  /** Precomputed SVG segment from this node's parent to it ('' for the root).
   *  Lets buildScene assemble the visible edge path without re-walking the tree
   *  or knowing the layout kind. */
  edge: string
  /** Topic tags on the underlying node. Drives the graph's tag filter. */
  tags: string[]
  /** Index of the top-level branch the node belongs to (first element of its
   *  absolute path); -1 for the map root. Drives the branch colors. */
  branch: number
}

export interface CrossLink {
  sx: number
  sy: number
  tx: number
  ty: number
  /** Depths of the two endpoints, so the scene can drop links into hidden
   *  (collapsed) subtrees. */
  sDepth: number
  tDepth: number
}

/**
 * Tree-identity-stable layout geometry. Computed once per (tree, layout, size)
 * and reused across every zoom level — the expensive d3 layout + cross-link scan
 * happen here, never on a zoom tick.
 */
export interface GraphData {
  nodes: GraphNode[]
  rootNode: GraphNode | null
  /** Resolved [[wiki link]] edges (empty when above CROSS_LINK_NODE_LIMIT). */
  crossLinks: CrossLink[]
  bounds: { minX: number; maxX: number; minY: number; maxY: number }
  nodeCount: number
  /** Deepest node depth in the tree. Caps the LOD reveal. */
  maxDepth: number
}

/**
 * Render-ready geometry for ONE level-of-detail (a given visible depth). Cheap
 * to rebuild — only string concatenation over the already-laid-out nodes — so it
 * is recomputed whenever zooming crosses a depth threshold.
 */
/** One combined path per top-level branch, so each branch draws in its color. */
export interface BranchPath {
  branch: number
  d: string
}

export interface GraphScene {
  /** Visible parent→child edges, one combined path per top-level branch. */
  linkPathsByBranch: BranchPath[]
  /** Visible non-root dots, one combined arc-path per top-level branch. */
  dotPathsByBranch: BranchPath[]
  /** Review-state rings drawn around the dots of due / reviewed nodes (new
   *  nodes have none), so the branch fill and the review state both show. */
  ringPathsByState: { due: string; reviewed: string }
  /** Visible [[wiki link]] edges (both endpoints within the visible depth). */
  crossLinks: CrossLink[]
  /** Single static path for all visible cross-links. */
  crossLinkPath: string
  /** Combined arc-path of rings around frontier dots whose subtrees are
   *  collapsed (i.e. have hidden children at the current depth). */
  summaryRingPath: string
  /** Nodes within the visible depth — drives labels, focus and hit-testing. */
  visibleNodes: GraphNode[]
  rootNode: GraphNode | null
}

export const NODE_R = 4
export const ROOT_R = 8
/** Above this node count we skip the cross-link scan entirely (keeps the heavy
 *  regex pass off the main thread for genuinely huge maps). */
export const CROSS_LINK_NODE_LIMIT = 6000
/** Below this many resolved cross-links we render them individually (animated +
 *  arrowheads); above it they collapse into one static path. */
export const CROSS_LINK_RENDER_LIMIT = 500
/** Below this node count every node gets a static text label; above it labels
 *  are shown only for focused / hovered nodes via the overlay layer. */
export const LABEL_NODE_LIMIT = 400

function nodeState(n: Node): NodeState {
  if (isDueForReview(n)) return 'due'
  if (n.lastReviewed) return 'reviewed'
  return 'new'
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

/** SVG sub-path drawing a full circle of radius `r` centered at (x, y). */
function circleArc(x: number, y: number, r: number): string {
  return `M${x - r},${y}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0`
}

export function buildGraph(
  root: Node,
  layout: GraphLayoutKind,
  width: number,
  height: number,
  /** Absolute index path of `root` within the full tree. Prepended to every
   *  node's path so navTo/focus keep working when laying out a re-rooted
   *  subtree (empty for the whole-tree layout). */
  pathPrefix: number[] = []
): GraphData {
  const h = hierarchy<Node>(root, (d) => d.children)

  // --- assign coordinates --------------------------------------------------
  if (layout === 'radial') {
    // Grow the radius with tree depth so deep maps spread into distinct rings
    // instead of collapsing into one overlapping band. The semantic-zoom LOD
    // then keeps the overview readable by only drawing the upper rings.
    const radius = Math.max(Math.min(width, height) * 0.5, (h.height || 1) * 150)
    tree<Node>()
      .size([2 * Math.PI, radius])
      // Spread siblings more near the center so deep maps don't collapse inward.
      .separation((a, b) => (a.parent === b.parent ? 1 : 2) / Math.max(1, a.depth))(h)
  } else {
    // Horizontal tree: depth grows along x, breadth along y.
    tree<Node>().nodeSize([18, 170])(h)
  }

  // d3 types x/y as optional (only the layout above sets them). Read them
  // defensively once and project into a cartesian position map so the rest of
  // the function operates on plain numbers.
  const pos = new Map<HierarchyNode<Node>, { x: number; y: number }>()
  h.each((d) => {
    const rawX = d.x ?? 0
    const rawY = d.y ?? 0
    if (layout === 'radial') {
      const angle = rawX - Math.PI / 2
      pos.set(d, { x: Math.cos(angle) * rawY, y: Math.sin(angle) * rawY })
    } else {
      pos.set(d, { x: rawY, y: rawX })
    }
  })
  const xy = (d: HierarchyNode<Node>) => pos.get(d) ?? { x: 0, y: 0 }

  // --- single pass: index paths + subtree sizes ----------------------------
  type Meta = HierarchyNode<Node> & { _path?: number[]; _desc?: number }
  ;(h as Meta)._path = pathPrefix
  h.eachBefore((node) => {
    const p = (node as Meta)._path ?? []
    node.children?.forEach((c, i) => {
      ;(c as Meta)._path = [...p, i]
    })
  })
  // Total descendants per node, bottom-up — sizes the collapsed-subtree ring.
  h.eachAfter((node) => {
    let c = 0
    if (node.children) for (const ch of node.children) c += 1 + ((ch as Meta)._desc ?? 0)
    ;(node as Meta)._desc = c
  })

  const nodes: GraphNode[] = []
  const gnByH = new Map<HierarchyNode<Node>, GraphNode>()
  const titleIndex = new Map<string, GraphNode>()
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  let maxDepth = 0

  h.each((node) => {
    const p = xy(node)
    const gn: GraphNode = {
      id: node.data.id,
      title: node.data.title,
      path: (node as Meta)._path ?? [],
      depth: node.depth,
      x: p.x,
      y: p.y,
      state: nodeState(node.data),
      childCount: node.children?.length ?? 0,
      descendantCount: (node as Meta)._desc ?? 0,
      edge: '',
      tags: node.data.tags,
      branch: ((node as Meta)._path ?? [])[0] ?? -1,
    }
    nodes.push(gn)
    gnByH.set(node, gn)
    if (node.depth > maxDepth) maxDepth = node.depth
    const key = node.data.title.trim().toLowerCase()
    // First occurrence wins, matching findPathByTitle's depth-first preference.
    if (key && !titleIndex.has(key)) titleIndex.set(key, gn)
    if (p.x < minX) minX = p.x
    if (p.x > maxX) maxX = p.x
    if (p.y < minY) minY = p.y
    if (p.y > maxY) maxY = p.y
  })

  const rootNode = nodes[0] ?? null
  const nodeCount = nodes.length

  // --- precompute each node's edge segment from its parent -----------------
  h.each((node) => {
    if (!node.parent) return
    const s = xy(node.parent)
    const t = xy(node)
    let seg: string
    if (layout === 'radial') {
      // Bow the curve toward the origin for the classic radial look.
      const cx = (s.x + t.x) * 0.35
      const cy = (s.y + t.y) * 0.35
      seg = `M${s.x},${s.y}Q${cx},${cy} ${t.x},${t.y}`
    } else {
      const mx = (s.x + t.x) / 2
      seg = `M${s.x},${s.y}C${mx},${s.y} ${mx},${t.y} ${t.x},${t.y}`
    }
    const gn = gnByH.get(node)
    if (gn) gn.edge = seg
  })

  // --- cross-links from [[wiki links]] in notes ----------------------------
  const crossLinks: CrossLink[] = []
  if (nodeCount <= CROSS_LINK_NODE_LIMIT) {
    h.each((node) => {
      const note = node.data.note
      if (!note.includes('[[')) return
      const p = xy(node)
      for (const term of extractCardTerms(note)) {
        const target = titleIndex.get(term.toLowerCase())
        if (!target || target.id === node.data.id) continue
        crossLinks.push({
          sx: p.x,
          sy: p.y,
          tx: target.x,
          ty: target.y,
          sDepth: node.depth,
          tDepth: target.depth,
        })
      }
    })
  }

  return {
    nodes,
    rootNode,
    crossLinks,
    bounds: {
      minX: minX === Infinity ? 0 : minX,
      maxX: maxX === -Infinity ? 0 : maxX,
      minY: minY === Infinity ? 0 : minY,
      maxY: maxY === -Infinity ? 0 : maxY,
    },
    nodeCount,
    maxDepth,
  }
}

/**
 * Slice the full layout down to a single level-of-detail: every node at depth
 * ≤ `visibleDepth` is drawn; deeper subtrees are hidden and their shallowest
 * surviving ancestor (a "frontier" node that still has children) gets a ring
 * sized by how much is collapsed beneath it. Cheap enough to call on every
 * zoom-threshold crossing — no layout, just string assembly over `data.nodes`.
 */
export function buildScene(data: GraphData, visibleDepth: number): GraphScene {
  const linkSegs = new Map<number, string[]>()
  const dotSegs = new Map<number, string[]>()
  const ringSegs: { due: string[]; reviewed: string[] } = { due: [], reviewed: [] }
  const push = (m: Map<number, string[]>, branch: number, seg: string) => {
    const list = m.get(branch)
    if (list) list.push(seg)
    else m.set(branch, [seg])
  }
  const summarySegs: string[] = []
  const visibleNodes: GraphNode[] = []

  for (const n of data.nodes) {
    if (n.depth > visibleDepth) continue
    visibleNodes.push(n)
    if (n.depth === 0) continue // root drawn separately (gv-root)
    if (n.edge) push(linkSegs, n.branch, n.edge)
    push(dotSegs, n.branch, circleArc(n.x, n.y, NODE_R))
    if (n.state !== 'new') ringSegs[n.state].push(circleArc(n.x, n.y, NODE_R + 2))
    // Frontier node with hidden children → collapsed-subtree indicator.
    if (n.depth === visibleDepth && n.childCount > 0) {
      const r = NODE_R + clamp(Math.log2(1 + n.descendantCount) * 2, 2.5, 16)
      summarySegs.push(circleArc(n.x, n.y, r))
    }
  }

  const crossLinks = data.crossLinks.filter(
    (c) => c.sDepth <= visibleDepth && c.tDepth <= visibleDepth
  )

  return {
    linkPathsByBranch: [...linkSegs].map(([branch, segs]) => ({ branch, d: segs.join('') })),
    dotPathsByBranch: [...dotSegs].map(([branch, segs]) => ({ branch, d: segs.join('') })),
    ringPathsByState: { due: ringSegs.due.join(''), reviewed: ringSegs.reviewed.join('') },
    crossLinks,
    crossLinkPath: crossLinks.map((c) => `M${c.sx},${c.sy}L${c.tx},${c.ty}`).join(''),
    summaryRingPath: summarySegs.join(''),
    visibleNodes,
    rootNode: data.rootNode,
  }
}

/**
 * Build a curved (bowed) path for a single cross-link, for the animated
 * individual-render case. Curving outward keeps overlapping links distinguishable
 * and stops the arrowhead just short of the target dot.
 */
export function crossLinkCurve(c: CrossLink): string {
  const dx = c.tx - c.sx
  const dy = c.ty - c.sy
  const len = Math.hypot(dx, dy) || 1
  // End slightly before the target so the arrowhead sits outside the node.
  const ex = c.tx - (dx / len) * (NODE_R + 3)
  const ey = c.ty - (dy / len) * (NODE_R + 3)
  const mx = (c.sx + ex) / 2
  const my = (c.sy + ey) / 2
  const cx = mx - dy * 0.18
  const cy = my + dx * 0.18
  return `M${c.sx},${c.sy}Q${cx},${cy} ${ex},${ey}`
}

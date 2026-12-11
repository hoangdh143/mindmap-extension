import { useEffect, useLayoutEffect, useMemo, useRef, useState, memo } from 'react'
import { quadtree } from 'd3-quadtree'
import {
  Maximize2,
  Plus,
  Minus,
  ArrowUp,
  Info,
  X,
  Pencil,
  CornerDownRight,
  Columns3,
} from 'lucide-react'
import { useApp } from '@/state/useApp'
import { useUiStore } from '@/state/uiStore'
import { branchColor } from '@/lib/branchColors'
import {
  buildGraph,
  buildScene,
  crossLinkCurve,
  NODE_R,
  ROOT_R,
  CROSS_LINK_RENDER_LIMIT,
  LABEL_NODE_LIMIT,
  type GraphScene,
  type GraphLayoutKind,
  type GraphNode,
} from '@/lib/graphLayout'
import { findNodeAtPath, getNodeAtPath } from '@/models/MindMap'
import { cn } from '@/lib/utils'
import { useT } from '@/lib/useTranslation'
import { collectAllTags, tagHexColor } from '@/lib/tags'
import { notePreview } from '@/lib/cardLinks'

interface Props {
  /** Called after a node is clicked and navigated to (lets the host switch back
   *  to the column view for editing). */
  onNavigated?: () => void
}

const MIN_K = 0.02
const MAX_K = 12
const HIT_RADIUS = 16 // screen px tolerance for click / hover hit-testing (mouse)
const TOUCH_HIT_RADIUS = 28 // fatter tolerance for fingertips
const WHEEL_SENS = 0.003 // zoom speed per wheel delta
const BTN_STEP = 1.6 // zoom factor per +/- button press
const LEVEL_STEP = 1.9 // zoom-in factor that reveals one more depth level
const DBL_CLICK_MS = 350 // window to treat a second click on a node as a double
const RING_DUE = '#f43f5e'
const RING_REVIEWED = '#34d399'
const LEGEND_KEY = 'mindmap_graph_legend'

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v))
}

function truncate(s: string, n = 28) {
  return s.length > n ? s.slice(0, n - 1) + '…' : s
}

function labelX(n: GraphNode) {
  return n.x + (n.x >= 0 ? NODE_R + 4 : -(NODE_R + 4))
}
function labelAnchor(n: GraphNode) {
  return n.x >= 0 ? 'start' : 'end'
}

/**
 * Static scene. Memoized so panning/zooming (which only mutates the wrapper
 * <g> transform imperatively) never re-renders it, and so even on 10k-node maps
 * the DOM stays tiny: one path for all edges, a few paths for all dots.
 */
const Scene = memo(function Scene({
  scene,
  showLabels,
}: {
  scene: GraphScene
  showLabels: boolean
}) {
  const animateCross = scene.crossLinks.length <= CROSS_LINK_RENDER_LIMIT
  return (
    <g className="gv-scene">
      {/* parent → child edges, tinted by top-level branch */}
      {scene.linkPathsByBranch.map(({ branch, d }) => (
        <path
          key={branch}
          className="gv-treelink"
          d={d}
          style={branch >= 0 ? { stroke: branchColor(branch), strokeOpacity: 0.55 } : undefined}
        />
      ))}

      {/* rings around frontier dots whose subtrees are collapsed at this zoom */}
      {scene.summaryRingPath && <path className="gv-summary" d={scene.summaryRingPath} />}

      {/* cross-links: animated + arrowed individually, or one static path when dense */}
      {scene.crossLinks.length > 0 &&
        (animateCross ? (
          scene.crossLinks.map((c, i) => (
            <path key={i} className="gv-cross" markerEnd="url(#gv-arrow)" d={crossLinkCurve(c)} />
          ))
        ) : (
          <path className="gv-cross-static" d={scene.crossLinkPath} />
        ))}

      {/* review state as rings (red due, green reviewed; none when new) */}
      {scene.ringPathsByState.reviewed && (
        <path
          d={scene.ringPathsByState.reviewed}
          fill="none"
          stroke={RING_REVIEWED}
          strokeWidth={1.75}
        />
      )}
      {scene.ringPathsByState.due && (
        <path d={scene.ringPathsByState.due} fill="none" stroke={RING_DUE} strokeWidth={1.75} />
      )}

      {/* dots filled with their branch color — a handful of paths for the whole tree */}
      {scene.dotPathsByBranch.map(({ branch, d }) => (
        <path
          key={branch}
          className="gv-dot gv-dot-new"
          d={d}
          style={branch >= 0 ? { fill: branchColor(branch) } : undefined}
        />
      ))}

      {/* root */}
      {scene.rootNode && (
        <circle
          className="gv-root"
          cx={scene.rootNode.x}
          cy={scene.rootNode.y}
          r={ROOT_R}
          style={
            scene.rootNode.branch >= 0 ? { fill: branchColor(scene.rootNode.branch) } : undefined
          }
        />
      )}

      {showLabels &&
        scene.visibleNodes.map((n) => (
          <text
            key={n.id}
            className="gv-label"
            x={labelX(n)}
            y={n.y}
            dy="0.32em"
            textAnchor={labelAnchor(n)}
          >
            {n.title}
          </text>
        ))}
    </g>
  )
})

function readLegendOpen(): boolean {
  try {
    return localStorage.getItem(LEGEND_KEY) === 'open'
  } catch {
    return false
  }
}

/** An inline edit started from the graph's action bar. */
interface GraphEdit {
  kind: 'rename' | 'add'
  /** Absolute path of the card being renamed, or of the parent getting a child. */
  path: number[]
  draft: string
}

export function GraphView({ onNavigated }: Props) {
  const { state, navTo, navBack, navRoot, renameRoot, saveNodeAtPath, addNodeAtPath } = useApp()
  const showHelp = useUiStore((s) => s.showHelp)
  const showOnboarding = useUiStore((s) => s.showOnboarding)
  const i18n = useT()
  const { mindMap } = state

  // The legend starts collapsed behind an info button; the choice is remembered.
  const [legendOpen, setLegendOpen] = useState(readLegendOpen)
  const toggleLegend = () => {
    const next = !legendOpen
    setLegendOpen(next)
    try {
      localStorage.setItem(LEGEND_KEY, next ? 'open' : 'closed')
    } catch {
      // Storage unavailable: the choice lasts for this session only.
    }
  }
  const [edit, setEdit] = useState<GraphEdit | null>(null)

  const containerRef = useRef<HTMLDivElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const gRef = useRef<SVGGElement>(null)
  const transformRef = useRef({ x: 0, y: 0, k: 1 })

  const [layout, setLayout] = useState<GraphLayoutKind>('radial')
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [hover, setHover] = useState<{ id: string | null; t: { x: number; y: number; k: number } }>(
    {
      id: null,
      t: { x: 0, y: 0, k: 1 },
    }
  )
  const hoveredId = hover.id
  const setHoveredId = (id: string | null) => {
    if (id !== hover.id) setHover({ id, t: { ...transformRef.current } })
  }
  // Active tag filter: matching nodes are highlighted, the rest dimmed.
  const [tagFilter, setTagFilter] = useState<string | null>(null)
  // Level-of-detail: deepest tree level currently drawn. Driven by zoom scale.
  const [visibleDepth, setVisibleDepth] = useState(1)

  // Track container size
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => {
      if (!entry) return
      const { width, height } = entry.contentRect
      setSize({ w: width, h: height })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // The graph re-roots onto the current column node (mm.stack) and lays out that
  // subtree as its own map. Deriving the focus from the shared navigation state
  // means clicking, breadcrumb clicks and arrow keys all move the graph together.
  // Paths stay absolute via the prefix so navTo keeps working.
  const focusPath = mindMap.stack.length > 0 ? mindMap.stack : null
  const focusKey = mindMap.stack.join(',')
  const focusRoot = useMemo(
    () => (focusPath ? getNodeAtPath(mindMap.root, focusPath) : null),
    // focusKey stands in for the focusPath array identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mindMap.root, focusKey]
  )

  // Heavy layout compute — memoized on tree identity, focus, layout kind and size.
  const data = useMemo(
    () =>
      buildGraph(focusRoot ?? mindMap.root, layout, size.w || 800, size.h || 600, focusPath ?? []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [focusRoot, mindMap.root, layout, size.w, size.h, focusKey]
  )

  // Latest maxDepth, readable from the wheel handler (registered once).
  const maxDepthRef = useRef(data.maxDepth)
  useLayoutEffect(() => {
    maxDepthRef.current = data.maxDepth
  }, [data.maxDepth])

  // The depth to land on as the initial overview: the deepest level that still
  // fits within the label budget (so the overview is legible, with text), capped
  // so very wide top levels don't blow past it.
  const overviewDepth = useMemo(() => {
    const counts: number[] = []
    for (const n of data.nodes) counts[n.depth] = (counts[n.depth] ?? 0) + 1
    let cum = 0
    let d = 1
    for (let i = 0; i <= data.maxDepth && i <= 3; i++) {
      cum += counts[i] ?? 0
      if (cum > LABEL_NODE_LIMIT) break
      d = i
    }
    return clamp(d, 1, data.maxDepth)
  }, [data])

  // Bounds over just the nodes within `depth` — so fitting frames what's drawn,
  // never the full (possibly far larger) tree.
  const boundsAtDepth = (depth: number) => {
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    for (const n of data.nodes) {
      if (n.depth > depth) continue
      if (n.x < minX) minX = n.x
      if (n.x > maxX) maxX = n.x
      if (n.y < minY) minY = n.y
      if (n.y > maxY) maxY = n.y
    }
    if (minX === Infinity) return data.bounds
    return { minX, maxX, minY, maxY }
  }

  // Zoom→depth is measured RELATIVE to the last fit: at the fit scale we show
  // `baseDepth`; every LEVEL_STEP× zoom-in reveals one more level (and out hides
  // one). This keeps radial overviews framed and avoids a jump on the first tick.
  const fitKRef = useRef(1)
  const baseDepthRef = useRef(1)
  // Smallest allowed zoom: the overview fit. Zooming out further only shrinks the
  // map toward an invisible speck without revealing anything, so it's disallowed.
  const minKRef = useRef(MIN_K)
  const depthForZoom = (k: number) =>
    clamp(
      baseDepthRef.current + Math.round(Math.log(k / fitKRef.current) / Math.log(LEVEL_STEP)),
      1,
      maxDepthRef.current
    )

  // Cheap per-LOD geometry — rebuilt only when the (sub)tree or depth changes.
  const effectiveDepth = Math.min(visibleDepth, data.maxDepth)
  const scene = useMemo(() => buildScene(data, effectiveDepth), [data, effectiveDepth])

  const byId = useMemo(() => {
    const m = new Map<string, GraphNode>()
    for (const n of scene.visibleNodes) m.set(n.id, n)
    return m
  }, [scene])

  // Path-key → visible node, for resolving the focus ring (and its ancestors).
  const byPath = useMemo(() => {
    const m = new Map<string, GraphNode>()
    for (const n of scene.visibleNodes) m.set(n.path.join(','), n)
    return m
  }, [scene])

  // Hit-testing only targets what's actually on screen at this zoom level.
  const qt = useMemo(
    () =>
      quadtree<GraphNode>()
        .x((d) => d.x)
        .y((d) => d.y)
        .addAll(scene.visibleNodes),
    [scene]
  )

  // The cursor: the selected child of the current column node (or the node
  // itself when it has no children). Drives the focus ring and is what the
  // arrow keys move; breadcrumb clicks set it via the shared nav state.
  const selectedPath = useMemo(() => {
    const node = getNodeAtPath(mindMap.root, mindMap.stack)
    return node.children.length > 0 ? [...mindMap.stack, mindMap.selectedChild] : mindMap.stack
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mindMap.root, focusKey, mindMap.selectedChild])
  const selKey = selectedPath.join(',')
  // The cursor node, or — when hidden inside a collapsed subtree — its
  // shallowest visible ancestor (the frontier dot standing in for it).
  const currentNode = useMemo(() => {
    const exact = byPath.get(selKey)
    if (exact) return exact
    for (let d = Math.min(selectedPath.length, effectiveDepth); d >= 0; d--) {
      const anc = byPath.get(selectedPath.slice(0, d).join(','))
      if (anc) return anc
    }
    return scene.rootNode
  }, [byPath, selKey, selectedPath, effectiveDepth, scene])
  const hovered = hoveredId ? (byId.get(hoveredId) ?? null) : null
  // The hovered node's note (resolved lazily from the tree — GraphNodes don't
  // carry it) for the hover tooltip.
  const hoveredNote = useMemo(() => {
    if (!hovered) return null
    try {
      // Flattened, not raw: the tooltip is plain text, so unrendered markdown
      // and LaTeX source would otherwise show through as `**bold**` / `$x$`.
      const note = findNodeAtPath(mindMap.root, hovered.path)?.note
      return note ? notePreview(note) || null : null
    } catch {
      return null
    }
  }, [hovered, mindMap.root])
  const showLabels = scene.visibleNodes.length <= LABEL_NODE_LIMIT

  // The card the action bar acts on: the cursor node as drawn.
  const actionTarget = useMemo(() => {
    if (!currentNode) return null
    const node = findNodeAtPath(mindMap.root, currentNode.path)
    return node ? { path: currentNode.path, node } : null
  }, [currentNode, mindMap.root])

  // All tags on the full map (not just the focused subtree) for the filter menu.
  const allTags = useMemo(() => collectAllTags(mindMap.root), [mindMap.root])
  // Visible nodes carrying the filtered tag — highlighted over the dimmed scene.
  const tagMatches = useMemo(
    () => (tagFilter ? scene.visibleNodes.filter((n) => n.tags.includes(tagFilter)) : []),
    [scene, tagFilter]
  )

  // Title of the parent we'd return to — shown as a clickable "↖ <parent>" link
  // above the centre node, which is how you navigate up (the centre itself is not
  // a button — clicking a node is reserved for entering children).
  const parentTitle = useMemo(() => {
    if (!focusPath) return null
    try {
      const title = findNodeAtPath(mindMap.root, focusPath.slice(0, -1))?.title ?? ''
      return title === '' ? 'root' : title
    } catch {
      return null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey, mindMap.root])

  // Current centre-node world position, read by applyTransform to keep the HTML
  // parent link pinned above the centre across pan/zoom (refs avoid stale closures
  // in the wheel handler).
  const rootPosRef = useRef({ x: 0, y: 0 })
  const rootX = scene.rootNode?.x ?? 0
  const rootY = scene.rootNode?.y ?? 0
  // Declared before the framing effect below, so it runs first.
  useLayoutEffect(() => {
    rootPosRef.current = { x: rootX, y: rootY }
  }, [rootX, rootY])
  const parentLinkRef = useRef<HTMLButtonElement>(null)
  // World position of the cursor node, where the action bar sits (below it).
  const selPosRef = useRef<{ x: number; y: number } | null>(null)
  const actionBarRef = useRef<HTMLDivElement>(null)
  // Container width for applyTransform, which the once-registered wheel handler calls.
  const widthRef = useRef(0)
  useLayoutEffect(() => {
    widthRef.current = size.w
  }, [size.w])

  const applyTransform = () => {
    const t = transformRef.current
    gRef.current?.setAttribute('transform', `translate(${t.x},${t.y}) scale(${t.k})`)
    const link = parentLinkRef.current
    if (link) {
      const p = rootPosRef.current
      link.style.left = `${p.x * t.k + t.x}px`
      link.style.top = `${p.y * t.k + t.y - (ROOT_R * t.k + 12)}px`
    }
    const bar = actionBarRef.current
    const sp = selPosRef.current
    if (bar && sp) {
      bar.style.left = `${clamp(sp.x * t.k + t.x, 8, Math.max(8, widthRef.current - 8))}px`
      bar.style.top = `${sp.y * t.k + t.y + ROOT_R + 14}px`
    }
  }

  // Move the cursor node toward the middle of the view, keeping the zoom. With
  // `keepDepth`, the pan stops where it would push nodes within that depth off
  // screen, so the overview stays whole while the selection moves to the middle.
  const centerOnPath = (key: string, keepDepth?: number) => {
    if (!size.w || !size.h) return
    const n = data.nodes.find((d) => d.path.join(',') === key)
    if (!n) return
    const t = transformRef.current
    let x = size.w / 2 - n.x * t.k
    let y = size.h / 2 - n.y * t.k
    if (keepDepth !== undefined) {
      const b = boundsAtDepth(keepDepth)
      // Labels run sideways from their dots, so leave more room left and right.
      const padX = Math.min(160, size.w * 0.15)
      const padY = 48
      const fit = (v: number, lo: number, hi: number) =>
        lo <= hi ? clamp(v, lo, hi) : (lo + hi) / 2
      x = fit(x, size.w - padX - b.maxX * t.k, padX - b.minX * t.k)
      y = fit(y, size.h - padY - b.maxY * t.k, padY - b.minY * t.k)
    }
    transformRef.current = { ...t, x, y }
    applyTransform()
  }
  const centeredOnceRef = useRef(false)

  // Frame the nodes within `depth` and adopt that as the zoom→depth baseline.
  const frameDepth = (depth: number) => {
    if (!size.w || !size.h) return
    const { minX, maxX, minY, maxY } = boundsAtDepth(depth)
    const w = maxX - minX || 1
    const hh = maxY - minY || 1
    const pad = 64
    const k = clamp(Math.min((size.w - pad * 2) / w, (size.h - pad * 2) / hh), MIN_K, MAX_K)
    const cx = (minX + maxX) / 2
    const cy = (minY + maxY) / 2
    transformRef.current = { x: size.w / 2 - cx * k, y: size.h / 2 - cy * k, k }
    applyTransform()
    fitKRef.current = k
    minKRef.current = k // the overview is the most-zoomed-out useful view
    baseDepthRef.current = depth
    setVisibleDepth(depth)
  }

  // Land on a legible overview whenever the (sub)tree / size changes — this also
  // frames a freshly re-rooted subtree right after navigating (click/breadcrumb/keys).
  useLayoutEffect(() => {
    // Framing depends on the measured container size, so it has to run after
    // layout and then set the visible depth: a deliberate state update here.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    frameDepth(overviewDepth)
    // The first time the graph has a size (it just opened), bring the selected
    // card toward the middle (as far as the overview allows), so you land where
    // you were rather than on the overview's centre.
    if (!centeredOnceRef.current && size.w && size.h) {
      centeredOnceRef.current = true
      if (selKey !== focusKey) centerOnPath(selKey, overviewDepth)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, size.w, size.h, overviewDepth])

  // Keep the cursor in view: when the selection moves off-screen (arrow keys,
  // search, a bookmark), pan so it is centred again.
  useEffect(() => {
    const n = data.nodes.find((d) => d.path.join(',') === selKey)
    if (!n || !size.w || !size.h) return
    const t = transformRef.current
    const sx = n.x * t.k + t.x
    const sy = n.y * t.k + t.y
    const m = 48
    if (sx < m || sx > size.w - m || sy < m || sy > size.h - m) centerOnPath(selKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selKey])

  // Place the action bar under the cursor node whenever either changes.
  const selX = currentNode?.x
  const selY = currentNode?.y
  useLayoutEffect(() => {
    selPosRef.current = selX === undefined || selY === undefined ? null : { x: selX, y: selY }
    // Re-run when the bar mounts or changes size (edit) so it is placed at once.
    applyTransform()
  }, [selX, selY, edit, size.w])

  const startEdit = (kind: GraphEdit['kind']) => {
    if (!actionTarget) return
    setEdit({
      kind,
      path: actionTarget.path,
      draft: kind === 'rename' ? actionTarget.node.title : '',
    })
  }

  const commitEdit = (close: boolean) => {
    if (!edit) return
    const draft = edit.draft.trim()
    if (edit.kind === 'rename') {
      const node = findNodeAtPath(mindMap.root, edit.path)
      if (draft && node && draft !== node.title) {
        if (edit.path.length === 0) renameRoot(draft)
        else saveNodeAtPath(edit.path, draft, node.note, node.attachments)
      }
      setEdit(null)
      return
    }
    if (draft) addNodeAtPath(edit.path, draft)
    // Adding stays open (cleared) so several children can be typed in a row.
    setEdit(close ? null : { ...edit, draft: '' })
  }

  // F2 / R rename and N adds a child while the graph is showing. Handled in the
  // capture phase so the app's column shortcuts for the same keys don't also run.
  const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => undefined)
  useEffect(() => {
    keyHandlerRef.current = (e: KeyboardEvent) => {
      if (edit || state.mode !== 'normal' || showHelp || showOnboarding) return
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const target = e.target as HTMLElement | null
      if (target) {
        if (target.isContentEditable) return
        if (
          target.closest('input, textarea, select, button, a, [role="button"], [role="menuitem"]')
        )
          return
      }
      let kind: GraphEdit['kind']
      if (e.key === 'n' || e.key === 'N') kind = 'add'
      else if (e.key === 'F2' || e.key === 'r' || e.key === 'R') kind = 'rename'
      else return
      if (!actionTarget) return
      e.preventDefault()
      e.stopPropagation()
      startEdit(kind)
    }
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyHandlerRef.current(e)
    window.addEventListener('keydown', onKey, { capture: true })
    return () => window.removeEventListener('keydown', onKey, { capture: true })
  }, [])

  // Wheel zoom (non-passive so we can preventDefault page scroll).
  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = svg.getBoundingClientRect()
      const sx = e.clientX - rect.left
      const sy = e.clientY - rect.top
      const t = transformRef.current
      const factor = Math.exp(-e.deltaY * WHEEL_SENS)
      const k = clamp(t.k * factor, minKRef.current, MAX_K)
      transformRef.current = {
        k,
        x: sx - (sx - t.x) * (k / t.k),
        y: sy - (sy - t.y) * (k / t.k),
      }
      applyTransform()
      // Reveal/collapse levels as the zoom crosses depth thresholds. Cheap to
      // call every tick — setState bails out when the depth is unchanged.
      const nd = depthForZoom(k)
      setVisibleDepth((prev) => (nd !== prev ? nd : prev))
    }
    svg.addEventListener('wheel', onWheel, { passive: false })
    return () => svg.removeEventListener('wheel', onWheel)
  }, [])

  // --- pan + pinch + click/hover via pointer events ------------------------
  // All active pointers, so we can tell one-finger pan from two-finger pinch.
  const pointers = useRef<Map<number, { x: number; y: number }>>(new Map())
  const pan = useRef({ active: false, startX: 0, startY: 0, lastX: 0, lastY: 0 })
  const pinch = useRef({ active: false, startDist: 1, startK: 1, midWorldX: 0, midWorldY: 0 })
  const lastPointerType = useRef<string>('mouse')
  const hoverRaf = useRef<number | null>(null)
  const pendingHover = useRef<{ x: number; y: number } | null>(null)
  const lastClick = useRef<{ id: string; t: number }>({ id: '', t: 0 })

  const nodeAt = (clientX: number, clientY: number): GraphNode | null => {
    const svg = svgRef.current
    if (!svg) return null
    const rect = svg.getBoundingClientRect()
    const t = transformRef.current
    const gx = (clientX - rect.left - t.x) / t.k
    const gy = (clientY - rect.top - t.y) / t.k
    const r = lastPointerType.current === 'touch' ? TOUCH_HIT_RADIUS : HIT_RADIUS
    return qt.find(gx, gy, r / t.k) ?? null
  }

  // Begin a pinch from the two currently-down pointers: record the start
  // distance, scale and the world point under their midpoint (kept fixed).
  const startPinch = () => {
    const pts = [...pointers.current.values()]
    const [a, b] = pts
    if (!a || !b) return
    const svg = svgRef.current
    if (!svg) return
    const rect = svg.getBoundingClientRect()
    const t = transformRef.current
    const sx = (a.x + b.x) / 2 - rect.left
    const sy = (a.y + b.y) / 2 - rect.top
    pinch.current = {
      active: true,
      startDist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
      startK: t.k,
      midWorldX: (sx - t.x) / t.k,
      midWorldY: (sy - t.y) / t.k,
    }
    pan.current.active = false
  }

  const onPointerDown = (e: React.PointerEvent) => {
    lastPointerType.current = e.pointerType
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    try {
      svgRef.current?.setPointerCapture(e.pointerId)
    } catch {
      /* no active pointer (e.g. synthetic event) */
    }
    if (pointers.current.size === 1) {
      pan.current = {
        active: true,
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
      }
    } else if (pointers.current.size === 2) {
      startPinch()
    }
  }

  const onPointerMove = (e: React.PointerEvent) => {
    if (pointers.current.has(e.pointerId)) {
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    }

    // Two-finger pinch: zoom about the gesture midpoint (which also pans).
    if (pinch.current.active && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()]
      const svg = svgRef.current
      if (!a || !b) return
      if (!svg) return
      const rect = svg.getBoundingClientRect()
      const dist = Math.hypot(a.x - b.x, a.y - b.y)
      const sx = (a.x + b.x) / 2 - rect.left
      const sy = (a.y + b.y) / 2 - rect.top
      const pc = pinch.current
      const k = clamp(pc.startK * (dist / pc.startDist), minKRef.current, MAX_K)
      transformRef.current = { k, x: sx - pc.midWorldX * k, y: sy - pc.midWorldY * k }
      applyTransform()
      const nd = depthForZoom(k)
      setVisibleDepth((prev) => (nd !== prev ? nd : prev))
      return
    }

    // One-finger / mouse pan.
    if (pan.current.active && pointers.current.has(e.pointerId)) {
      const d = pan.current
      const dx = e.clientX - d.lastX
      const dy = e.clientY - d.lastY
      d.lastX = e.clientX
      d.lastY = e.clientY
      const t = transformRef.current
      transformRef.current = { ...t, x: t.x + dx, y: t.y + dy }
      applyTransform()
      return
    }

    // Hover hit-test (no button down), throttled to one rAF.
    pendingHover.current = { x: e.clientX, y: e.clientY }
    hoverRaf.current ??= requestAnimationFrame(() => {
      hoverRaf.current = null
      const p = pendingHover.current
      if (!p) return
      const found = nodeAt(p.x, p.y)
      const id = found?.id ?? null
      if (id !== hoveredId) setHoveredId(id)
    })
  }

  const onPointerUp = (e: React.PointerEvent) => {
    const wasPinch = pinch.current.active
    const d = pan.current
    pointers.current.delete(e.pointerId)
    try {
      svgRef.current?.releasePointerCapture(e.pointerId)
    } catch {
      /* nothing captured */
    }
    if (pointers.current.size < 2) pinch.current.active = false

    if (wasPinch) {
      // Lifting one of two fingers: resume panning from the one still down.
      if (pointers.current.size === 1) {
        const [only] = [...pointers.current.values()]
        if (only)
          pan.current = {
            active: true,
            startX: only.x,
            startY: only.y,
            lastX: only.x,
            lastY: only.y,
          }
      }
      return // a pinch is never a click
    }

    pan.current.active = false
    // Treat as a click (not a pan) only if the pointer barely moved.
    const moved = Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > 4
    if (moved) return
    const found = nodeAt(e.clientX, e.clientY)
    if (!found) {
      // Tapping empty space dismisses the note tooltip on touch.
      if (lastPointerType.current === 'touch') setHoveredId(null)
      return
    }
    const now = e.timeStamp
    const isDouble = lastClick.current.id === found.id && now - lastClick.current.t < DBL_CLICK_MS
    if (isDouble) {
      // Double-click/tap opens the node in the column/editor view.
      lastClick.current = { id: '', t: 0 }
      navTo(found.path)
      onNavigated?.()
    } else {
      // Single click/tap zooms into the node to reveal its content + links.
      lastClick.current = { id: found.id, t: now }
      focusNode(found)
      // Touch has no hover, so a tap also surfaces the node's note tooltip.
      if (lastPointerType.current === 'touch') setHoveredId(found.id)
    }
  }

  // Zoom by a fixed factor about a screen point (defaults to viewport center).
  // Shared by the +/- buttons; keeps the LOD depth in sync like the wheel does.
  const zoomBy = (factor: number, px = size.w / 2, py = size.h / 2) => {
    const t = transformRef.current
    const k = clamp(t.k * factor, minKRef.current, MAX_K)
    if (k === t.k) return
    transformRef.current = {
      k,
      x: px - (px - t.x) * (k / t.k),
      y: py - (py - t.y) * (k / t.k),
    }
    applyTransform()
    const nd = depthForZoom(k)
    setVisibleDepth((prev) => (nd !== prev ? nd : prev))
  }

  // Fit resets to the legible overview (the landing view) and clears focus by
  // returning navigation to the root; the layout effect reframes the full map.
  const fit = () => {
    navRoot()
    frameDepth(overviewDepth)
  }

  // Click action — navigate down into the tree with the mouse, staying in the
  // graph. Going UP is done via the "↖ <parent>" link above the centre, so the
  // centre node itself is inert (clicking a node never means "go back").
  //  • click a child with its own children → enter it (re-root onto its subtree);
  //  • click a leaf → just select it (ring) where it is.
  // Everything goes through the shared nav state so click/breadcrumb/keys agree.
  const focusNode = (node: GraphNode) => {
    if (node.path.join(',') === focusKey)
      return // centre is inert (use the link)
    else if (node.childCount > 0)
      navTo([...node.path, 0]) // enter child
    else navTo(node.path) // select leaf
    // The re-rooted layout (and its overview framing) follows from the data
    // change in the layout effect above.
  }

  return (
    <div ref={containerRef} className="mm-graph relative flex-1 overflow-hidden bg-background">
      <svg
        ref={svgRef}
        className="absolute inset-0 h-full w-full touch-none select-none"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => {
          pan.current.active = false
          // Keep a tapped note tooltip up on touch (the finger lifts, it doesn't
          // "leave"); only clear on mouse-out.
          if (lastPointerType.current !== 'touch') setHoveredId(null)
        }}
      >
        <defs>
          <marker
            id="gv-arrow"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M0,1 L9,5 L0,9 Z" className="gv-arrow-head" />
          </marker>
        </defs>

        <g ref={gRef}>
          {/* Keyed on the focus path so navigating between parent/children
              re-mounts this group and replays the enter transition. CSS-only,
              so html.eink / prefers-reduced-motion disable it automatically. */}
          <g key={focusKey} className="gv-nav-anim">
            {/* Dim the base scene while a tag filter is active so matches pop. */}
            <g opacity={tagFilter ? 0.22 : 1}>
              <Scene scene={scene} showLabels={showLabels && !tagFilter} />
            </g>

            {/* Tag-filter highlights: matching nodes in the tag's color + labels */}
            {tagFilter &&
              tagMatches.slice(0, 1500).map((n) => (
                <g key={n.id}>
                  <circle cx={n.x} cy={n.y} r={NODE_R + 2} fill={tagHexColor(tagFilter)} />
                  {tagMatches.length <= LABEL_NODE_LIMIT && (
                    <text
                      className="gv-label"
                      x={labelX(n)}
                      y={n.y}
                      dy="0.32em"
                      textAnchor={labelAnchor(n)}
                    >
                      {n.title}
                    </text>
                  )}
                </g>
              ))}

            {/* dynamic overlay — small, re-renders on hover/focus only */}
            {currentNode && (
              <g
                className="gv-overlay-focus"
                transform={`translate(${currentNode.x},${currentNode.y})`}
              >
                <circle r={ROOT_R + 6} style={{ fill: 'hsl(var(--primary))', opacity: 0.2 }} />
                <circle className="gv-focus" r={ROOT_R + 4} />
              </g>
            )}
            {currentNode && currentNode.depth > 0 && (
              <text
                className="gv-label gv-label-focus"
                x={labelX(currentNode)}
                y={currentNode.y}
                dy="0.32em"
                textAnchor={labelAnchor(currentNode)}
              >
                {currentNode.title}
              </text>
            )}
            {hovered && (
              <circle className="gv-hover-dot" cx={hovered.x} cy={hovered.y} r={NODE_R + 2.5} />
            )}
          </g>
        </g>
      </svg>

      {/* hover tooltip — shows the node's title and its note, kept on-screen */}
      {hovered &&
        (() => {
          const TW = 256 // tooltip width (w-64)
          const sx = hovered.x * hover.t.k + hover.t.x
          const sy = hovered.y * hover.t.k + hover.t.y
          const left = clamp(sx - TW / 2, 8, Math.max(8, size.w - TW - 8))
          const below = sy < 140 // flip under the node when near the top edge
          return (
            <div
              className="pointer-events-none absolute z-20 w-64 rounded-lg border border-border bg-popover/95 px-3 py-2 shadow-lg backdrop-blur"
              style={{
                left,
                top: sy + (below ? NODE_R + 14 : -(NODE_R + 14)),
                transform: below ? 'none' : 'translateY(-100%)',
              }}
            >
              <div className="break-words text-sm font-medium text-foreground">{hovered.title}</div>
              {hoveredNote ? (
                <div className="mt-1 line-clamp-6 whitespace-pre-wrap break-words text-xs text-muted-foreground">
                  {hoveredNote}
                </div>
              ) : (
                <div className="mt-0.5 text-xs italic text-muted-foreground/50">No note</div>
              )}
            </div>
          )
        })()}

      {/* clickable "go up to parent" link, pinned above the centre node
          (positioned imperatively in applyTransform to track pan/zoom) */}
      {focusPath && parentTitle && (
        <button
          ref={parentLinkRef}
          onClick={navBack}
          aria-label={i18n.graphGoUpTo(parentTitle)}
          className="touch-target absolute z-20 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-full border border-primary/40 bg-popover/95 px-2 py-0.5 text-[11px] font-medium text-primary shadow-sm backdrop-blur transition-colors hover:border-primary hover:bg-primary hover:text-primary-foreground"
        >
          ↖ {truncate(parentTitle, 24)}
        </button>
      )}

      {/* controls */}
      <div className="mm-graph-controls absolute left-3 bottom-3 z-10 flex items-center gap-2">
        <div className="inline-flex overflow-hidden rounded-lg border border-border bg-card/90 backdrop-blur">
          <button
            onClick={() => setLayout('radial')}
            className={cn(
              'px-3 py-1.5 text-xs transition-colors',
              layout === 'radial'
                ? 'bg-primary/15 text-foreground'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {i18n.graphRadial}
          </button>
          <button
            onClick={() => setLayout('tree')}
            className={cn(
              'px-3 py-1.5 text-xs transition-colors border-l border-border',
              layout === 'tree'
                ? 'bg-primary/15 text-foreground'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {i18n.graphTree}
          </button>
        </div>
        {allTags.length > 0 && (
          <select
            value={tagFilter ?? ''}
            onChange={(e) => setTagFilter(e.target.value || null)}
            aria-label={i18n.graphTagFilterAria}
            className={cn(
              'rounded-lg border bg-card/90 px-2 py-1.5 text-xs backdrop-blur outline-none',
              tagFilter
                ? 'border-primary/50 text-foreground'
                : 'border-border text-muted-foreground'
            )}
          >
            <option value="">{i18n.graphTagFilterAll}</option>
            {allTags.map((tag) => (
              <option key={tag} value={tag}>
                #{tag}
              </option>
            ))}
          </select>
        )}
        <div className="inline-flex overflow-hidden rounded-lg border border-border bg-card/90 backdrop-blur">
          <button
            onClick={() => zoomBy(BTN_STEP)}
            className="px-2.5 py-1.5 text-muted-foreground transition-colors hover:text-foreground"
            aria-label={i18n.graphZoomIn}
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => zoomBy(1 / BTN_STEP)}
            className="border-l border-border px-2.5 py-1.5 text-muted-foreground transition-colors hover:text-foreground"
            aria-label={i18n.graphZoomOut}
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
        </div>
        {focusPath && (
          <button
            onClick={navBack}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card/90 px-2.5 py-1.5 text-xs text-muted-foreground backdrop-blur hover:text-foreground"
            aria-label={i18n.graphUpLevel}
          >
            <ArrowUp className="h-3.5 w-3.5" />
            {i18n.graphUpShort}
          </button>
        )}
        <button
          onClick={fit}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card/90 px-2.5 py-1.5 text-xs text-muted-foreground backdrop-blur hover:text-foreground"
          aria-label={i18n.graphFitScreen}
        >
          <Maximize2 className="h-3.5 w-3.5" />
          {i18n.graphFitShort}
        </button>
        <span className="hidden text-[11px] text-muted-foreground/70 sm:inline">
          {i18n.graphHint}
        </span>
      </div>

      {/* action bar under the selected card: rename, add a child, open in columns */}
      {actionTarget && (
        <div
          ref={actionBarRef}
          role="toolbar"
          aria-label={i18n.graphActionsAria(actionTarget.node.title)}
          className="absolute z-20 -translate-x-1/2 flex items-center gap-0.5 rounded-lg border border-border bg-popover/95 p-0.5 shadow-md backdrop-blur"
          onPointerDown={(e) => e.stopPropagation()}
        >
          {edit ? (
            <input
              autoFocus
              value={edit.draft}
              onChange={(e) => setEdit({ ...edit, draft: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  commitEdit(false)
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  setEdit(null)
                }
              }}
              onBlur={() => commitEdit(true)}
              onFocus={(e) => e.target.select()}
              placeholder={
                edit.kind === 'rename' ? i18n.graphRenamePlaceholder : i18n.graphAddChildPlaceholder
              }
              aria-label={edit.kind === 'rename' ? i18n.graphRename : i18n.graphAddChild}
              className="h-7 w-56 rounded-md border border-primary/50 bg-background px-2 text-xs text-foreground outline-none focus:ring-2 focus:ring-primary/40"
            />
          ) : (
            <>
              <button
                onClick={() => startEdit('rename')}
                title={`${i18n.graphRename} (F2)`}
                className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <Pencil className="h-3.5 w-3.5" />
                {i18n.graphRename}
              </button>
              <button
                onClick={() => startEdit('add')}
                title={`${i18n.graphAddChild} (N)`}
                className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <CornerDownRight className="h-3.5 w-3.5" />
                {i18n.graphAddChild}
              </button>
              <button
                onClick={() => {
                  navTo(actionTarget.path)
                  onNavigated?.()
                }}
                title={i18n.graphOpenInColumns}
                className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <Columns3 className="h-3.5 w-3.5" />
                {i18n.graphOpenInColumns}
              </button>
            </>
          )}
        </div>
      )}

      {/* legend — collapsed behind an info button by default */}
      <div className="absolute right-3 bottom-3 z-10 flex flex-col items-end gap-2">
        {legendOpen && (
          <div
            id="gv-legend"
            className="grid gap-1.5 rounded-xl border border-border bg-card/90 px-3 py-2.5 text-[11px] text-muted-foreground backdrop-blur"
          >
            <div className="flex items-center gap-2">
              <span className="flex -space-x-0.5">
                {[0, 1, 2, 3].map((i) => (
                  <span
                    key={i}
                    className="h-2.5 w-2.5 rounded-full ring-1 ring-card"
                    style={{ background: branchColor(i) }}
                  />
                ))}
              </span>
              {i18n.graphLegendBranch}
            </div>
            <div className="flex items-center gap-2">
              <span className="h-3 w-3 rounded-full border-2" style={{ borderColor: RING_DUE }} />
              {i18n.graphLegendRingDue}
            </div>
            <div className="flex items-center gap-2">
              <span
                className="h-3 w-3 rounded-full border-2"
                style={{ borderColor: RING_REVIEWED }}
              />
              {i18n.graphLegendRingReviewed}
            </div>
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-muted-foreground/60" />
              {i18n.graphLegendNoRing}
            </div>
            <div className="flex items-center gap-2">
              <span className="inline-block h-0 w-5 border-t-2 border-dashed border-[#34d399]" />
              {i18n.graphLegendWikiLink}
            </div>
            <div className="flex items-center gap-2">
              <span className="h-3 w-3 rounded-full border-2 border-muted-foreground/50" />
              {i18n.graphLegendCollapsed}
            </div>
            <div className="text-muted-foreground/60">
              {scene.visibleNodes.length.toLocaleString()} / {data.nodeCount.toLocaleString()}{' '}
              {i18n.graphNodesWord}
              {data.maxDepth > 1 && ` · ${i18n.graphDepthWord} ${effectiveDepth}/${data.maxDepth}`}
            </div>
            {tagFilter && (
              <div className="flex items-center gap-2">
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ background: tagHexColor(tagFilter) }}
                />
                #{tagFilter} · {tagMatches.length} {i18n.graphNodesWord}
              </div>
            )}
            {focusPath && focusRoot && (
              <div className="text-primary/80">{i18n.graphFocused(focusRoot.title)}</div>
            )}
          </div>
        )}
        <button
          onClick={toggleLegend}
          aria-expanded={legendOpen}
          aria-controls="gv-legend"
          aria-label={legendOpen ? i18n.graphLegendHide : i18n.graphLegendShow}
          title={legendOpen ? i18n.graphLegendHide : i18n.graphLegendShow}
          className={cn(
            'inline-flex h-8 w-8 items-center justify-center rounded-lg border bg-card/90 backdrop-blur transition-colors',
            legendOpen
              ? 'border-primary/50 text-foreground'
              : 'border-border text-muted-foreground hover:text-foreground'
          )}
        >
          {legendOpen ? <X className="h-3.5 w-3.5" /> : <Info className="h-3.5 w-3.5" />}
        </button>
      </div>
    </div>
  )
}

export default GraphView

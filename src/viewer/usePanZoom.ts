import { useCallback, useEffect, useState, type RefObject } from 'react'
import { CARD_H, type Bounds } from '@/lib/viewerLayout'

interface View {
  x: number
  y: number
  k: number
}

const MIN_K = 0.08
const MAX_K = 3
/** Below this scale a card is too small to read. */
const READABLE_K = 0.7
const PADDING = 32
/** Pointer travel (px) that turns a press into a drag instead of a click. */
const DRAG_START = 5

const clampK = (k: number) => Math.min(MAX_K, Math.max(MIN_K, k))

/** Scale by `factor`, keeping the point (px, py) of the canvas where it is. */
function zoomAt(v: View, factor: number, px: number, py: number): View {
  const k = clampK(v.k * factor)
  const r = k / v.k
  return { k, x: px - (px - v.x) * r, y: py - (py - v.y) * r }
}

/** Drag to pan, wheel or pinch to zoom, on the element in `ref`. */
export function usePanZoom(ref: RefObject<HTMLElement | null>) {
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 })
  // Button and keyboard moves glide; drags and wheel steps follow the hand.
  const [animate, setAnimate] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const pointers = new Map<number, { x: number; y: number }>()
    let travel = 0
    let dragging = false

    const local = (e: MouseEvent) => {
      const r = el.getBoundingClientRect()
      return { x: e.clientX - r.left, y: e.clientY - r.top }
    }
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const p = local(e)
      const unit = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1
      // A trackpad pinch arrives as small ctrl+wheel steps.
      const factor = Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.0015))
      setAnimate(false)
      setView((v) => zoomAt(v, factor, p.x, p.y))
    }
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return
      if (pointers.size === 0) {
        travel = 0
        dragging = false
      }
      pointers.set(e.pointerId, local(e))
    }
    const onMove = (e: PointerEvent) => {
      const before = pointers.get(e.pointerId)
      if (!before) return
      const now = local(e)
      travel += Math.hypot(now.x - before.x, now.y - before.y)
      pointers.set(e.pointerId, now)
      if (!dragging) {
        if (travel < DRAG_START) return
        dragging = true
      }
      setAnimate(false)
      const other = [...pointers].find(([id]) => id !== e.pointerId)?.[1]
      if (!other) {
        setView((v) => ({ ...v, x: v.x + now.x - before.x, y: v.y + now.y - before.y }))
        return
      }
      const was = Math.hypot(before.x - other.x, before.y - other.y)
      const is = Math.hypot(now.x - other.x, now.y - other.y)
      if (was > 0) setView((v) => zoomAt(v, is / was, (now.x + other.x) / 2, (now.y + other.y) / 2))
    }
    const onUp = (e: PointerEvent) => {
      pointers.delete(e.pointerId)
    }
    // The click that ends a drag is not a click on a card.
    const onClick = (e: MouseEvent) => {
      if (!dragging) return
      dragging = false
      e.stopPropagation()
      e.preventDefault()
    }

    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('pointerdown', onDown)
    // On the window, so a drag goes on when the pointer leaves the map.
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    el.addEventListener('click', onClick, true)
    return () => {
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      el.removeEventListener('click', onClick, true)
    }
  }, [ref])

  /** Show everything inside `b`, never larger than life size. */
  const fit = useCallback(
    (b: Bounds) => {
      const el = ref.current
      if (!el) return
      const w = el.clientWidth
      const h = el.clientHeight
      const k = clampK(
        Math.min(1, (w - PADDING * 2) / (b.maxX - b.minX), (h - PADDING * 2) / (b.maxY - b.minY))
      )
      setAnimate(true)
      setView({ k, x: (w - (b.minX + b.maxX) * k) / 2, y: (h - (b.minY + b.maxY) * k) / 2 })
    },
    [ref]
  )

  const zoomBy = useCallback(
    (factor: number) => {
      const el = ref.current
      if (!el) return
      setAnimate(true)
      setView((v) => zoomAt(v, factor, el.clientWidth / 2, el.clientHeight / 2))
    },
    [ref]
  )

  /** Move to a card, unless it is already in full view and large enough to read. */
  const show = useCallback(
    (card: { x: number; y: number; width: number }) => {
      const el = ref.current
      if (!el) return
      const w = el.clientWidth
      const h = el.clientHeight
      setAnimate(true)
      setView((v) => {
        const left = v.x + card.x * v.k
        const middle = v.y + card.y * v.k
        const half = (CARD_H / 2) * v.k
        const inView =
          left >= 0 && left + card.width * v.k <= w && middle - half >= 0 && middle + half <= h
        if (inView && v.k >= READABLE_K) return v
        const k = Math.max(v.k, READABLE_K)
        return { k, x: w / 2 - (card.x + card.width / 2) * k, y: h / 2 - card.y * k }
      })
    },
    [ref]
  )

  return { view, animate, fit, zoomBy, show }
}

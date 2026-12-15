/**
 * Export a map as Markdown, an interactive web page, a PNG image, or a print
 * view (for "Save as PDF"). Everything happens in the browser: nothing leaves
 * this computer.
 */
import { hierarchy, tree } from 'd3-hierarchy'
import type { Node } from '@/models/Node'
import { branchColor } from '@/lib/branchColors'
import { buildHtmlExport, VIEWER_FILE, type HtmlExportOptions } from '@/lib/htmlExport'

// ── helpers ──────────────────────────────────────────────────────────────────

/** A file name for the map: its title without characters file systems refuse. */
function fileBase(root: Node): string {
  const cleaned = root.title
    // eslint-disable-next-line no-control-regex -- control characters are invalid in file names
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return cleaned || 'mindmap'
}

function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  // Give the browser a moment to start the download before freeing the blob.
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

function tagSuffix(n: Node): string {
  return n.tags.length ? ' ' + n.tags.map((t) => `#${t}`).join(' ') : ''
}

/** A note as readable plain text: markup removed, images and links kept as words. */
function noteToPlainText(markdown: string): string {
  return (
    markdown
      // Images (often multi-megabyte data URLs): keep only their description.
      .replace(/!\[([^\]]*)\]\((?:[^()]|\([^)]*\))*\)/g, (_: string, alt: string) =>
        alt ? `[image: ${alt}]` : '[image]'
      )
      .replace(/\[\[([^\]]+)\]\]/g, '$1')
      .replace(/\[([^\]]*)\]\(([^)]*)\)/g, (_: string, text: string, url: string) =>
        text && text !== url ? `${text} (${url})` : url
      )
      .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
      .replace(/(\*\*|__|~~|`)/g, '')
      .replace(/\$\$([\s\S]+?)\$\$/g, '$1')
      .replace(/\$([^$\n]+)\$/g, '$1')
      .trim()
  )
}

// ── Markdown ─────────────────────────────────────────────────────────────────

/**
 * The map as Markdown: the title as `#`, top-level cards as `##` with their
 * notes as paragraphs, deeper cards as nested bullets with their notes indented
 * under them. Tags follow the title as `#tag`.
 */
export function mapToMarkdown(root: Node): string {
  const out: string[] = [`# ${root.title || 'Untitled'}${tagSuffix(root)}`]
  if (root.note.trim()) out.push('', root.note.trim())

  const bullets = (n: Node, depth: number) => {
    const indent = '  '.repeat(depth)
    out.push(`${indent}- ${n.title}${tagSuffix(n)}`)
    const note = n.note.trim()
    if (note) {
      out.push('')
      for (const line of note.split('\n')) out.push(line ? `${indent}  ${line}` : '')
      out.push('')
    }
    for (const c of n.children) bullets(c, depth + 1)
  }

  for (const top of root.children) {
    out.push('', `## ${top.title}${tagSuffix(top)}`)
    if (top.note.trim()) out.push('', top.note.trim())
    if (top.children.length) {
      out.push('')
      for (const c of top.children) bullets(c, 0)
    }
  }
  // Collapse the blank lines that nested notes can leave in a row.
  return (
    out
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim() + '\n'
  )
}

export function downloadMarkdown(root: Node): void {
  const blob = new Blob([mapToMarkdown(root)], { type: 'text/markdown;charset=utf-8' })
  download(blob, `${fileBase(root)}.md`)
}

// ── Interactive HTML ─────────────────────────────────────────────────────────

/** Download the map as one HTML file anyone can open, pan, search and read. */
export async function downloadHtml(root: Node, options?: HtmlExportOptions): Promise<void> {
  const res = await fetch(`/${VIEWER_FILE}`)
  if (!res.ok) throw new Error(`Could not load the export viewer (${res.status})`)
  const html = buildHtmlExport(await res.text(), root, options)
  download(new Blob([html], { type: 'text/html;charset=utf-8' }), `${fileBase(root)}.html`)
}

// ── PNG ──────────────────────────────────────────────────────────────────────

const ROW_H = 30 // vertical space per card
const COL_GAP = 56 // space between a label's end and the next column
const MAX_LABEL_W = 260 // longer titles are cut with an ellipsis
const PAD = 40
const FONT_SIZE = 13
const ROOT_FONT_SIZE = 17
const DOT_R = 4.5
/** Browsers refuse canvases past roughly these limits. */
const MAX_SIDE = 16_000
const MAX_AREA = 120_000_000

function fitText(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text
  let lo = 0
  let hi = text.length
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (ctx.measureText(text.slice(0, mid) + '…').width <= max) lo = mid
    else hi = mid - 1
  }
  return text.slice(0, lo) + '…'
}

/**
 * Draw the whole map as a left-to-right tree (one row per card, columns sized
 * to their longest title) and download it as `<title>.png`, at 2× resolution
 * when the canvas size allows.
 */
export async function downloadPng(root: Node, options?: { dark?: boolean }): Promise<void> {
  const dark = options?.dark ?? document.documentElement.classList.contains('dark')
  await document.fonts.ready
  const family =
    getComputedStyle(document.body).fontFamily || 'Inter, ui-sans-serif, system-ui, sans-serif'
  const bodyFont = `${FONT_SIZE}px ${family}`
  const rootFont = `600 ${ROOT_FONT_SIZE}px ${family}`

  const measure = document.createElement('canvas').getContext('2d')
  if (!measure) throw new Error('Canvas is not available')

  // Lay out: rows from d3's tidy tree, columns from each depth's widest label.
  const h = hierarchy<Node>(root, (d) => d.children)
  tree<Node>().nodeSize([ROW_H, 1])(h)
  const labels = new Map<typeof h, string>()
  const colWidth: number[] = []
  h.each((d) => {
    measure.font = d.depth === 0 ? rootFont : bodyFont
    const label = fitText(measure, d.data.title || 'Untitled', MAX_LABEL_W)
    labels.set(d, label)
    colWidth[d.depth] = Math.max(colWidth[d.depth] ?? 0, measure.measureText(label).width)
  })
  const colX: number[] = []
  let x = 0
  for (let i = 0; i < colWidth.length; i++) {
    colX[i] = x
    x += DOT_R * 2 + 8 + (colWidth[i] ?? 0) + COL_GAP
  }
  const pos = (d: typeof h) => ({ x: colX[d.depth] ?? 0, y: d.x ?? 0 })

  let minY = Infinity
  let maxY = -Infinity
  h.each((d) => {
    const y = d.x ?? 0
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  })
  const width = Math.ceil(x - COL_GAP + PAD * 2)
  const height = Math.ceil(maxY - minY + ROW_H + PAD * 2)
  const scale = Math.max(
    0.25,
    Math.min(2, MAX_SIDE / width, MAX_SIDE / height, Math.sqrt(MAX_AREA / (width * height)))
  )

  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas is not available')
  ctx.scale(scale, scale)
  ctx.fillStyle = dark ? '#111114' : '#ffffff'
  ctx.fillRect(0, 0, width, height)
  ctx.translate(PAD, PAD - minY + ROW_H / 2)

  const textColor = dark ? '#ececf1' : '#1f2328'
  const branchOf = (d: typeof h): number => {
    let n = d
    while (n.parent && n.parent.depth > 0) n = n.parent
    return n.parent ? (n.parent.children?.indexOf(n) ?? 0) : -1
  }

  // Links: from just past the parent's column of labels to the child's dot.
  ctx.lineWidth = 1.5
  h.each((d) => {
    if (!d.parent) return
    const p = pos(d.parent)
    const c = pos(d)
    const sx = p.x + DOT_R * 2 + 8 + (colWidth[d.parent.depth] ?? 0) + 6
    const mx = (sx + c.x) / 2
    ctx.strokeStyle = branchColor(branchOf(d))
    ctx.globalAlpha = 0.6
    ctx.beginPath()
    ctx.moveTo(sx, p.y)
    ctx.bezierCurveTo(mx, p.y, mx, c.y, c.x - DOT_R, c.y)
    ctx.stroke()
  })
  ctx.globalAlpha = 1

  // Dots and labels.
  ctx.textBaseline = 'middle'
  h.each((d) => {
    const p = pos(d)
    const isRoot = d.depth === 0
    ctx.fillStyle = isRoot ? (dark ? '#a78bfa' : '#7c3aed') : branchColor(branchOf(d))
    ctx.beginPath()
    ctx.arc(p.x, p.y, isRoot ? DOT_R + 2 : DOT_R, 0, Math.PI * 2)
    ctx.fill()
    ctx.font = isRoot ? rootFont : bodyFont
    ctx.fillStyle = textColor
    ctx.fillText(labels.get(d) ?? '', p.x + DOT_R * 2 + 6, p.y)
  })

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('Could not create the image')
  download(blob, `${fileBase(root)}.png`)
}

// ── Print / PDF ──────────────────────────────────────────────────────────────

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function printHtml(root: Node): string {
  const note = (n: Node) => {
    const text = noteToPlainText(n.note)
    return text ? `<p class="note">${escapeHtml(text)}</p>` : ''
  }
  const tags = (n: Node) =>
    n.tags.length ? ` <span class="tags">${escapeHtml(tagSuffix(n).trim())}</span>` : ''
  const list = (nodes: Node[]): string =>
    nodes.length
      ? `<ul>${nodes
          .map(
            (n) =>
              `<li><span class="title">${escapeHtml(n.title)}</span>${tags(n)}${note(n)}${list(n.children)}</li>`
          )
          .join('')}</ul>`
      : ''
  const section = (n: Node, level: 2 | 3): string =>
    `<h${level}>${escapeHtml(n.title)}${tags(n)}</h${level}>${note(n)}` +
    (level === 2 ? n.children.map((c) => section(c, 3)).join('') : list(n.children))

  const title = escapeHtml(root.title || 'Untitled')
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title><style>
  @page { margin: 18mm; }
  body { font: 11pt/1.5 ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; color: #1f2328; }
  h1 { font-size: 22pt; margin: 0 0 8pt; }
  h2 { font-size: 15pt; margin: 18pt 0 4pt; border-bottom: 1px solid #ddd; padding-bottom: 2pt; break-after: avoid; }
  h3 { font-size: 12pt; margin: 10pt 0 2pt; break-after: avoid; }
  ul { margin: 2pt 0; padding-left: 16pt; }
  li { margin: 2pt 0; break-inside: avoid; }
  .title { font-weight: 600; }
  .note { margin: 1pt 0 4pt; white-space: pre-wrap; color: #444; }
  .tags { color: #7c3aed; font-size: 9pt; font-weight: 400; }
</style></head><body><h1>${title}${tags(root)}</h1>${note(root)}${root.children
    .map((c) => section(c, 2))
    .join('')}</body></html>`
}

/**
 * Open the map in a print-friendly layout and show the print dialog, where the
 * user can choose "Save as PDF". The page is built in a hidden frame from the
 * map alone, so it loads nothing from the network.
 */
export function printMap(root: Node): void {
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;'
  frame.srcdoc = printHtml(root)
  frame.onload = () => {
    const win = frame.contentWindow
    if (!win) return
    const cleanup = () => setTimeout(() => frame.remove(), 500)
    win.addEventListener('afterprint', cleanup, { once: true })
    win.focus()
    win.print()
    // Some browsers never fire afterprint; drop the frame eventually anyway.
    setTimeout(() => frame.remove(), 60_000)
  }
  document.body.appendChild(frame)
}

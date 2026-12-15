import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { downloadHtml, downloadMarkdown, downloadPng, mapToMarkdown, printMap } from './exportMap'
import { node } from '@/test/tree'

const tree = () =>
  node(
    'Biology',
    [
      node('Cells', [node('Membrane', [node('Lipids')], { note: 'Two layers.\n\nSecond para.' })], {
        note: '  Units of life.  ',
        tags: ['core'],
      }),
      node('Genetics'),
    ],
    { note: 'Intro', tags: ['exam'] }
  )

/** Capture what download() hands to an <a download> link. */
function captureDownloads() {
  const files: { name: string; blob: Blob }[] = []
  const blobs = new Map<string, Blob>()
  let n = 0
  vi.stubGlobal('URL', {
    ...URL,
    createObjectURL: (b: Blob) => {
      const url = `blob:${String(++n)}`
      blobs.set(url, b)
      return url
    },
    revokeObjectURL: vi.fn(),
  })
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement
  ) {
    const blob = blobs.get(this.href)
    if (blob) files.push({ name: this.download, blob })
  })
  return files
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout'] })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('mapToMarkdown', () => {
  it('writes the title, top-level sections and nested bullets with notes and tags', () => {
    expect(mapToMarkdown(tree())).toBe(
      [
        '# Biology #exam',
        '',
        'Intro',
        '',
        '## Cells #core',
        '',
        'Units of life.',
        '',
        '- Membrane',
        '',
        '  Two layers.',
        '',
        '  Second para.',
        '',
        '  - Lipids',
        '',
        '## Genetics',
        '',
      ].join('\n')
    )
  })
  it('names an untitled map', () => {
    expect(mapToMarkdown(node(''))).toBe('# Untitled\n')
  })
})

describe('downloadMarkdown', () => {
  it('downloads <title>.md with unsafe characters removed', async () => {
    const files = captureDownloads()
    downloadMarkdown(node('a/b: c?'))
    expect(files.map((f) => f.name)).toEqual(['a b c.md'])
    expect(await files[0]?.blob.text()).toBe('# a/b: c?\n')
    vi.runAllTimers()
    downloadMarkdown(node('///'))
    expect(files[1]?.name).toBe('mindmap.md')
  })
})

describe('downloadHtml', () => {
  it('downloads the viewer page holding the map', async () => {
    const files = captureDownloads()
    const page = '<title>__MINDMAP_TITLE__</title>__MINDMAP_DATA__'
    const fetched = vi.fn(() => Promise.resolve(new Response(page)))
    vi.stubGlobal('fetch', fetched)
    await downloadHtml(tree(), { lang: 'vi' })
    expect(fetched).toHaveBeenCalledWith('/export-viewer.html')
    expect(files.map((f) => f.name)).toEqual(['Biology.html'])
    expect(await files[0]?.blob.text()).toMatch(/^<title>Biology<\/title>\{"lang":"vi","root":/)
  })

  it('fails when the viewer cannot be loaded', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('', { status: 404 })))
    await expect(downloadHtml(tree())).rejects.toThrow('Could not load the export viewer (404)')
  })
})

describe('downloadPng', () => {
  /** A 2D context that records the text it draws. Each character is 7px wide. */
  function fakeContext() {
    const texts: string[] = []
    const ctx = {
      font: '',
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 0,
      globalAlpha: 1,
      textBaseline: '',
      measureText: (s: string) => ({ width: s.length * 7 }),
      fillText: (s: string) => texts.push(s),
      scale: vi.fn(),
      translate: vi.fn(),
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      bezierCurveTo: vi.fn(),
      stroke: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
    }
    return { ctx, texts }
  }

  function stubCanvas(ctx: object | null, blob: Blob | null = new Blob(['png'])) {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      ctx as unknown as CanvasRenderingContext2D
    )
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => {
      cb(blob)
    })
    Object.defineProperty(document, 'fonts', {
      value: { ready: Promise.resolve() },
      configurable: true,
    })
  }

  it('draws every card, shortening long titles, and downloads <title>.png', async () => {
    const files = captureDownloads()
    const { ctx, texts } = fakeContext()
    stubCanvas(ctx)
    const root = tree()
    root.children.push(node('x'.repeat(60)), node(''))
    await downloadPng(root, { dark: true })
    expect(texts).toEqual(
      expect.arrayContaining(['Biology', 'Cells', 'Membrane', 'Lipids', 'Untitled'])
    )
    expect(texts.find((t) => t.endsWith('…'))?.length).toBeLessThan(40)
    expect(ctx.fillRect).toHaveBeenCalled()
    expect(files.map((f) => f.name)).toEqual(['Biology.png'])
  })

  it('follows the page theme when not told', async () => {
    captureDownloads()
    const { ctx } = fakeContext()
    stubCanvas(ctx)
    document.documentElement.classList.remove('dark')
    await downloadPng(node('Light'))
    expect(ctx.fillStyle).toBe('#1f2328')
  })

  it('fails without a canvas, or when the image cannot be encoded', async () => {
    stubCanvas(null)
    await expect(downloadPng(node('x'))).rejects.toThrow('Canvas is not available')
    stubCanvas(fakeContext().ctx, null)
    await expect(downloadPng(node('x'))).rejects.toThrow('Could not create the image')
  })
})

describe('printMap', () => {
  it('builds an escaped, offline print page and prints it', () => {
    const root = tree()
    root.title = 'A <b> & "c"'
    const first = root.children[0]
    if (first)
      first.note =
        '**Bold** ![diagram](data:image/png;base64,AA) ![](x.png) [[Link]] [site](https://s.io) [https://u.io](https://u.io) $x$'
    printMap(root)
    const frame = document.querySelector('iframe')
    if (!frame) throw new Error('no frame')
    const html = frame.srcdoc
    expect(html).toContain('<title>A &lt;b&gt; &amp; &quot;c&quot;</title>')
    expect(html).toContain('<h2>Cells <span class="tags">#core</span></h2>')
    expect(html).toContain('Bold [image: diagram] [image] Link site (https://s.io) https://u.io x')
    expect(html).toContain('<h3>Membrane</h3>')
    expect(html).toContain('<li><span class="title">Lipids</span></li>')
    expect(html).not.toMatch(/<(script|link|img)/)

    const print = vi.fn()
    const win = frame.contentWindow
    if (!win) throw new Error('no window')
    win.print = print
    frame.onload?.(new Event('load'))
    expect(print).toHaveBeenCalled()
    win.dispatchEvent(new Event('afterprint'))
    vi.advanceTimersByTime(500)
    expect(document.querySelector('iframe')).toBeNull()
  })
})

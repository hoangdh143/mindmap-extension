import { afterEach, describe, expect, it, vi } from 'vitest'
import { fileToAttachment, formatSize, isImage, processImageFile } from './Attachment'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('isImage / formatSize', () => {
  it('recognizes images by MIME type', () => {
    const base = { id: '1', name: 'x', data: '', size: 0 }
    expect(isImage({ ...base, mimeType: 'image/png' })).toBe(true)
    expect(isImage({ ...base, mimeType: 'application/pdf' })).toBe(false)
  })
  it('formats bytes, kilobytes and megabytes', () => {
    expect(formatSize(512)).toBe('512 B')
    expect(formatSize(1536)).toBe('1.5 KB')
    expect(formatSize(5 * 1024 * 1024)).toBe('5.0 MB')
  })
})

/** Make `new Image()` load (or fail) as soon as its src is set, at the given size. */
function stubImage(width: number, height: number, fail = false) {
  class FakeImage {
    width = width
    height = height
    onload: (() => void) | null = null
    onerror: ((e: unknown) => void) | null = null
    set src(_: string) {
      queueMicrotask(() => {
        if (fail) this.onerror?.(new Error('decode failed'))
        else this.onload?.()
      })
    }
  }
  vi.stubGlobal('Image', FakeImage)
  vi.stubGlobal('URL', { ...URL, createObjectURL: () => 'blob:x', revokeObjectURL: vi.fn() })
}

/** Stub canvases; returns the last canvas drawn on, to check its size. */
function stubCanvas(context: object | null) {
  const used: { canvas: HTMLCanvasElement | null } = { canvas: null }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement
  ) {
    used.canvas = this
    return context as RenderingContext | null
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(
    'data:image/jpeg;base64,RESIZED'
  )
  return used
}

describe('processImageFile', () => {
  it('scales large images down to the maximum dimension', async () => {
    stubImage(2400, 1200)
    const drawImage = vi.fn()
    const used = stubCanvas({ drawImage })
    const file = new File(['x'], 'big.png', { type: 'image/png' })
    await expect(processImageFile(file, 1200)).resolves.toBe('data:image/jpeg;base64,RESIZED')
    expect(used.canvas?.width).toBe(1200)
    expect(used.canvas?.height).toBe(600)
    expect(drawImage).toHaveBeenCalled()
  })
  it('fails without a 2D canvas, or when the image cannot be decoded', async () => {
    stubImage(10, 10)
    stubCanvas(null)
    const file = new File(['x'], 'a.png', { type: 'image/png' })
    await expect(processImageFile(file)).rejects.toThrow('Canvas 2D context unavailable')
    stubImage(10, 10, true)
    await expect(processImageFile(file)).rejects.toThrow('decode failed')
  })
})

describe('fileToAttachment', () => {
  it('reads other files as data URLs', async () => {
    const file = new File(['hello'], 'notes.txt', { type: 'text/plain' })
    const a = await fileToAttachment(file)
    expect(a).toMatchObject({ name: 'notes.txt', mimeType: 'text/plain', size: 5 })
    expect(a.data).toMatch(/^data:text\/plain;base64,/)
  })
  it('defaults an unknown type', async () => {
    const a = await fileToAttachment(new File(['x'], 'blob'))
    expect(a.mimeType).toBe('application/octet-stream')
  })
  it('resizes images', async () => {
    stubImage(100, 50)
    stubCanvas({ drawImage: vi.fn() })
    const a = await fileToAttachment(new File(['x'], 'p.png', { type: 'image/png' }))
    expect(a.data).toBe('data:image/jpeg;base64,RESIZED')
  })
})

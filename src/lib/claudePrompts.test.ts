import { afterEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { claudePrompts, copyClaudePrompt } from './claudePrompts'
import { getT } from './i18n'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const t = getT('en')

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

describe('claudePrompts', () => {
  it('offers five requests that name the card, its place and the map', () => {
    const prompts = claudePrompts(t, 'Biology', ['Biology', 'Cells', 'Osmosis'])
    expect(prompts.map((p) => p.id)).toEqual([
      'expand',
      'explain',
      'examples',
      'quiz',
      'reorganize',
    ])
    const ref = t.askClaudeCardRef('Osmosis', ' (Biology › Cells)', 'Biology')
    for (const p of prompts) expect(p.prompt).toContain(ref)
    expect(prompts[0]?.label).toBe(t.askClaudeExpand)
  })
  it('refers to the map itself when the trail is just the root (or empty)', () => {
    const [first] = claudePrompts(t, 'Biology', [])
    expect(first?.prompt).toContain(t.askClaudeCardRef('Biology', '', 'Biology'))
  })
})

describe('copyClaudePrompt', () => {
  it('copies and confirms', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    await copyClaudePrompt(t, 'hello')
    expect(writeText).toHaveBeenCalledWith('hello')
    expect(toast.success).toHaveBeenCalledWith(t.askClaudeCopied, { description: 'hello' })
  })
  it('shows the request when the clipboard is refused', async () => {
    vi.stubGlobal('navigator', {
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error('no')) },
    })
    await copyClaudePrompt(t, 'hello')
    expect(toast.error).toHaveBeenCalledWith(t.askClaudeCopyFailed, { description: 'hello' })
  })
})

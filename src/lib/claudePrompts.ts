import { toast } from 'sonner'
import type { T } from '@/lib/i18n'

export interface ClaudePrompt {
  id: 'expand' | 'explain' | 'quiz' | 'examples' | 'reorganize'
  label: string
  prompt: string
}

/**
 * Ready-made requests to paste into Claude Desktop about one card. They name
 * the map and the card's place in it, so Claude's MindMap tools find it.
 */
export function claudePrompts(t: T, mapTitle: string, trail: string[]): ClaudePrompt[] {
  const card = trail.at(-1) ?? mapTitle
  const where = trail.length > 1 ? ` (${trail.slice(0, -1).join(' › ')})` : ''
  const ref = t.askClaudeCardRef(card, where, mapTitle)
  return [
    { id: 'expand', label: t.askClaudeExpand, prompt: t.askClaudeExpandPrompt(ref) },
    { id: 'explain', label: t.askClaudeExplain, prompt: t.askClaudeExplainPrompt(ref) },
    { id: 'examples', label: t.askClaudeExamples, prompt: t.askClaudeExamplesPrompt(ref) },
    { id: 'quiz', label: t.askClaudeQuiz, prompt: t.askClaudeQuizPrompt(ref) },
    { id: 'reorganize', label: t.askClaudeReorganize, prompt: t.askClaudeReorganizePrompt(ref) },
  ]
}

/** Copy a prompt and tell the user where to paste it. */
export async function copyClaudePrompt(t: T, prompt: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(prompt)
    toast.success(t.askClaudeCopied, { description: prompt })
  } catch {
    toast.error(t.askClaudeCopyFailed, { description: prompt })
  }
}

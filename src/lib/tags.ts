/**
 * Node tag helpers: normalization and deterministic colors.
 *
 * Colors are picked by hashing the tag text, so the same tag always renders in
 * the same color everywhere (cards, graph view) without storing a color.
 */
import type { Node } from '@/models/Node'

const MAX_TAG_LENGTH = 40

/** Lowercase, trim, collapse whitespace, strip a leading '#'. '' when invalid. */
export function normalizeTag(raw: string): string {
  const t = raw.trim().replace(/^#/, '').trim().replace(/\s+/g, ' ').toLowerCase()
  if (!t || t.length > MAX_TAG_LENGTH) return ''
  return t
}

// Static class strings so Tailwind's scanner sees them (dynamic names are purged).
const TAG_CHIP_CLASSES = [
  'bg-violet-500/15 text-violet-600 dark:text-violet-400',
  'bg-sky-500/15 text-sky-600 dark:text-sky-400',
  'bg-amber-500/15 text-amber-600 dark:text-amber-400',
  'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
  'bg-rose-500/15 text-rose-600 dark:text-rose-400',
  'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400',
  'bg-teal-500/15 text-teal-600 dark:text-teal-400',
  'bg-orange-500/15 text-orange-600 dark:text-orange-400',
  'bg-pink-500/15 text-pink-600 dark:text-pink-400',
  'bg-lime-500/15 text-lime-600 dark:text-lime-400',
]

// Matching solid hues for SVG (graph view) — same order as TAG_CHIP_CLASSES.
// prettier-ignore
const TAG_HEX_COLORS = [
  '#8b5cf6', '#0ea5e9', '#f59e0b', '#10b981', '#f43f5e',
  '#6366f1', '#14b8a6', '#f97316', '#ec4899', '#84cc16',
]

function tagHash(tag: string): number {
  let h = 5381
  for (let i = 0; i < tag.length; i++) h = ((h << 5) + h + tag.charCodeAt(i)) | 0
  return Math.abs(h)
}

export function tagChipClasses(tag: string): string {
  return TAG_CHIP_CLASSES[tagHash(tag) % TAG_CHIP_CLASSES.length] ?? ''
}

export function tagHexColor(tag: string): string {
  return TAG_HEX_COLORS[tagHash(tag) % TAG_HEX_COLORS.length] ?? '#8b5cf6'
}

/** All distinct tags in the tree, sorted alphabetically. */
export function collectAllTags(root: Node): string[] {
  const set = new Set<string>()
  function walk(n: Node) {
    for (const t of n.tags) set.add(t)
    n.children.forEach(walk)
  }
  walk(root)
  return [...set].sort()
}

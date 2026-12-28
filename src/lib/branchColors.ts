/**
 * Each top-level branch of a map gets its own color, so a card or graph node
 * shows at a glance which part of the map it belongs to. The color is picked
 * from the branch's index under the root (the first element of a node's path);
 * the root itself has no branch color.
 */
const BRANCH_COLORS = [
  '#16999b', // teal
  '#e8694a', // coral
  '#d19a1e', // gold
  '#4a7fc1', // blue
  '#b8588f', // plum
  '#5b9a5b', // green
  '#7c72c4', // periwinkle
  '#c9576b', // brick
] as const

/** The color of the top-level branch at `index` (cycles through the palette). */
export function branchColor(index: number): string {
  const n = BRANCH_COLORS.length
  return BRANCH_COLORS[((index % n) + n) % n] ?? BRANCH_COLORS[0]
}

/** The branch color of the node at `path` (child indexes from the root); null for the root. */
export function branchColorForPath(path: readonly number[]): string | null {
  const first = path[0]
  return first === undefined ? null : branchColor(first)
}

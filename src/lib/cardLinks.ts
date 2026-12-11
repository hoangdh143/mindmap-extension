/**
 * "Subscript" cross-links: important terms inside a card note are written as
 * `[[Term]]` in the stored markdown. At render time they become clickable links
 * that jump to (or create) the card whose title is `Term`.
 *
 * The double-bracket form is what the editor toolbar inserts, what Claude
 * writes, and what a user can type by hand. Milkdown
 * may serialise the brackets escaped (`\[\[Term\]\]`), so every matcher here
 * tolerates optional leading backslashes.
 */

// Matches [[Term]] / \[\[Term\]\], capturing the inner term (no nested brackets).
const CARD_LINK_RE = /\\?\[\\?\[\s*([^[\]\n]+?)\s*\\?\]\\?\]/g

/** Special href used to tag an anchor as a card cross-link (see MarkdownContent). */
export const CARD_LINK_HREF = '#cardlink'

/** Unique, trimmed list of terms referenced via [[...]] in `markdown`, in order. */
export function extractCardTerms(markdown: string): string[] {
  const terms: string[] = []
  const seen = new Set<string>()
  CARD_LINK_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = CARD_LINK_RE.exec(markdown)) !== null) {
    const term = (m[1] ?? '').trim()
    const key = term.toLowerCase()
    if (term && !seen.has(key)) {
      seen.add(key)
      terms.push(term)
    }
  }
  return terms
}

/**
 * Rewrite `[[Term]]` occurrences into standard markdown links pointing at
 * CARD_LINK_HREF, keeping the term as the visible label. The label text is what
 * the renderer reads back to resolve the link, so the href itself is constant.
 */
export function linkifyCardRefs(markdown: string): string {
  return markdown.replace(CARD_LINK_RE, (_match, term: string) => {
    const label = term.trim().replace(/[[\]]/g, '')
    return `[${label}](${CARD_LINK_HREF})`
  })
}

/** Replace `[[Term]]` markers with just the bare term — for plain-text previews. */
function stripCardRefs(markdown: string): string {
  return markdown.replace(CARD_LINK_RE, (_match, term: string) => term.trim())
}

/**
 * Flatten a note's markdown into one line of readable plain text, for the
 * three-line preview shown on cards outside the focused column.
 *
 * Those previews render the raw stored markdown, so a note containing a list,
 * bold text or LaTeX leaked its own source into the card — `- Requires
 * **labelled** data`, `$\hat{\beta}$`, `## Heading`. Nothing there is
 * interactive and there is no room to render it properly, so the syntax is
 * dropped and only the words survive.
 */
export function notePreview(markdown: string, options: { keepCardRefs?: boolean } = {}): string {
  const withoutBlocks = markdown
    // Fenced code blocks: the body is unreadable at preview size.
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    // Images before links — an image's `!` would otherwise leave a stray mark,
    // and a pasted inline image is a multi-megabyte base64 data URL that would
    // otherwise fill the whole preview (and every regex below) with noise.
    .replace(/!\[([^\]]*)\]\((?:[^()]|\([^)]*\))*\)/g, '$1')

  return (
    // The card clamps to three lines, so only the head of a long note can ever
    // show. Cutting here keeps the rest of the pass off multi-KB notes.
    (options.keepCardRefs ? (s: string) => s : stripCardRefs)(withoutBlocks.slice(0, 400))
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      // Display then inline math: keep the expression's source, drop the delimiters.
      .replace(/\$\$([\s\S]+?)\$\$/g, '$1')
      .replace(/\$([^$\n]+)\$/g, '$1')
      .replace(/\\\[([\s\S]+?)\\\]/g, '$1')
      .replace(/\\\(([\s\S]+?)\\\)/g, '$1')
      // Leading block markers: heading #, quote >, list bullet or number.
      .replace(/^[ \t]*(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+|\d+[.)][ \t]+)/gm, '')
      // Horizontal rules leave nothing worth reading.
      .replace(/^[ \t]*(?:[-*_][ \t]*){3,}$/gm, ' ')
      // Emphasis, strikethrough and inline code ticks.
      .replace(/(\*\*|__|~~|`)/g, '')
      // A lone * or _ only when it sits on the edge of a run of text, so
      // `snake_case` and a LaTeX subscript survive while `*bold*` loses its marks.
      // An escaped `\*` is left for the unescape step below.
      .replace(/(?<![A-Za-z0-9\\])[*_](?=\S)|(?<=[^\s\\])[*_](?![A-Za-z0-9])/g, '')
      // Table pipes read as noise once the columns are gone.
      .replace(/\|/g, ' ')
      // Markdown escapes (`\*`) lose their backslash now that syntax is gone.
      .replace(/\\([\\`*_{}[\]()#+\-.!>~|$])/g, '$1')
      // Single newlines are kept: a card's <p> collapses them to spaces anyway,
      // while the graph's hover tooltip renders pre-wrap and keeps the note's
      // line structure. Blank lines just waste rows in both.
      .replace(/[ \t]+/g, ' ')
      .replace(/[ \t]*\n[ \t]*/g, '\n')
      .replace(/\n{2,}/g, '\n')
      .trim()
  )
}

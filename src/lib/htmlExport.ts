/**
 * The interactive HTML export: one `.html` file that shows a map in any
 * browser, with nothing to install and no server.
 *
 * The page itself is the viewer (src/viewer), built once into
 * `export-viewer.html` with its scripts, styles and fonts inside. Exporting
 * only fills the map into that template. The app does it in the browser and the
 * extension server does it for Claude, both through this module, so it must
 * import nothing from either side.
 */

/** The built viewer's file name, next to the app's index.html. */
export const VIEWER_FILE = 'export-viewer.html'

/** Id of the <script type="application/json"> holding the map in the page. */
export const DATA_ELEMENT_ID = 'mindmap-data'

interface SourceAttachment {
  id: string
  name: string
  mimeType: string
  data: string | null
  size: number
}

/** What an export reads from a card; the app's and the server's nodes both fit. */
interface SourceNode {
  id: string
  title: string
  note: string
  tags: string[]
  attachments: SourceAttachment[]
  children: SourceNode[]
}

export interface HtmlExportOptions {
  /** Language of the viewer's buttons. Default: the reader's browser language. */
  lang?: string
  /** Color theme, as in the app's settings. Default: the app's default. */
  colorTheme?: string
}

/**
 * The card's content only. An exported page is made to be given to others, so
 * the owner's review history and Feynman explanations, and any field this
 * version does not know, stay out of it.
 */
function contentOf(n: SourceNode): SourceNode {
  return {
    id: n.id,
    title: n.title,
    note: n.note,
    tags: n.tags,
    attachments: n.attachments
      .filter((a) => typeof a.data === 'string')
      .map(({ id, name, mimeType, data, size }) => ({ id, name, mimeType, data, size })),
    children: n.children.map(contentOf),
  }
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** The viewer page holding the map under `root`. `template` is the built viewer. */
export function buildHtmlExport(
  template: string,
  root: SourceNode,
  options: HtmlExportOptions = {}
): string {
  const values = {
    TITLE: escapeHtml(root.title || 'MindMap'),
    // With every `<` escaped, no text in the map can close the script element.
    DATA: JSON.stringify({ ...options, root: contentOf(root) }).replace(/</g, '\\u003c'),
  }
  const filled = new Set<string>()
  // One pass, so a map that mentions a placeholder is left as written.
  const html = template.replace(/__MINDMAP_(TITLE|DATA)__/g, (_match, key: 'TITLE' | 'DATA') => {
    filled.add(key)
    return values[key]
  })
  if (filled.size !== 2) throw new Error('The export viewer is missing from this build.')
  return html
}

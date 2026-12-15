/**
 * The MCP server: the tools Claude uses on the mind maps in one folder.
 * Built by a function so tests can run it against a temporary folder, with a
 * fake browser launcher, over an in-memory transport.
 */
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { buildHtmlExport } from '../../src/lib/htmlExport.js'
import type { AppControl } from './appControl.js'
import { type SettingsControl, describeSettings } from './settings.js'
import { MapStore } from './store.js'
import { searchMaps } from './search.js'
import {
  type MapNode,
  type NodeInput,
  applyReview,
  createNode,
  isDescendant,
  isDueForReview,
  normalizeTags,
  parseOutline,
  renderOutline,
  requireNode,
  walk,
} from './tree.js'

export interface McpDeps {
  store: MapStore
  version: string
  /** Turns the bundled web app on and off. */
  app: AppControl
  /** Reads and changes the folder, port and auto-start settings. */
  settings: SettingsControl
  /** Open a URL in the user's browser. */
  launch: (url: string) => Promise<void>
  /** The built page that HTML exports are made from. */
  viewerTemplate: () => Promise<string>
}

// ── helpers ──────────────────────────────────────────────────────────────────

type ToolResult = CallToolResult

const text = (t: string): ToolResult => ({ content: [{ type: 'text', text: t }] })

async function run(fn: () => Promise<string>): Promise<ToolResult> {
  try {
    return text(await fn())
  } catch (e) {
    return {
      content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }],
      isError: true,
    }
  }
}

function countNodes(n: MapNode): number {
  let c = 0
  walk(n, () => {
    c++
  })
  return c
}

const NodeInputSchema: z.ZodType<NodeInput> = z.lazy(() =>
  z.object({
    title: z.string().min(1).describe('Card title.'),
    note: z
      .string()
      .optional()
      .describe(
        'Card note, in Markdown. $…$ and $$…$$ render as math, ![alt](https://…) shows an image, and a YouTube, Vimeo or .mp4 link on a line of its own shows as an embedded video.'
      ),
    tags: z.array(z.string()).optional().describe('Topic tags, without the #.'),
    children: z.array(NodeInputSchema).optional().describe('Child cards, same shape.'),
  })
)

const fileArg = z
  .string()
  .describe(
    'Map file name relative to the mind maps folder, as list_mindmaps returns it, e.g. "Biology.mindmap.zip".'
  )
const nodeIdArg = z.string().describe('Node id, from read_mindmap or search_mindmaps.')

/** The MindMap MCP server, not yet connected to a transport. */
export function createMcpServer(deps: McpDeps): McpServer {
  const { store, version, app, settings, launch, viewerTemplate } = deps
  const server = new McpServer(
    { name: 'mindmap', version },
    {
      instructions: [
        `Mind maps are .mindmap.zip/.json files in ${store.dir}.`,
        'Each map is a tree of cards (title, Markdown note, tags). Read a map with read_mindmap to get node ids before editing.',
        'Ids are stable; always edit by id.',
        'The user can view and edit the same maps in the MindMap app (open_mindmap_app); an open map shows your changes within a few seconds.',
        'To give someone a map they can explore without MindMap, use export_mindmap.',
      ].join(' '),
    }
  )

  server.registerTool(
    'list_mindmaps',
    {
      title: 'List mind maps',
      description:
        'List the mind map files in the mind maps folder, newest first, with title and card count.',
      annotations: { readOnlyHint: true },
    },
    () =>
      run(async () => {
        const maps = await store.list()
        if (!maps.length) {
          return `No mind maps in ${store.dir} yet. Create one with create_mindmap, or with New map in the MindMap app (open_mindmap_app).`
        }
        return [
          `Mind maps in ${store.dir}:`,
          ...maps.map(
            (m) =>
              `- ${m.file} — "${m.title}", ${m.nodeCount} cards, modified ${m.modified.slice(0, 16).replace('T', ' ')}`
          ),
        ].join('\n')
      })
  )

  server.registerTool(
    'read_mindmap',
    {
      title: 'Read a mind map',
      description:
        'Show a map (or one branch of it) as an indented outline. Every line carries the card id used by the editing tools. Notes are shortened; use get_node for a full note.',
      inputSchema: {
        file: fileArg,
        node_id: z.string().optional().describe('Start from this card instead of the root.'),
        max_depth: z
          .number()
          .int()
          .min(0)
          .max(100)
          .optional()
          .describe('Levels below the start card to show. Default 20.'),
        note_chars: z
          .number()
          .int()
          .min(0)
          .max(2000)
          .optional()
          .describe('Characters of each note to show; 0 hides notes. Default 160.'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ file, node_id, max_depth, note_chars }) =>
      run(async () => {
        const map = await store.load(file)
        const { node, trail } = requireNode(map.root, node_id)
        const header = node_id
          ? `Branch ${trail.join(' › ')} in ${file}`
          : `${file} (${countNodes(map.root) - 1} cards)`
        return `${header}\n\n${renderOutline(node, { maxDepth: max_depth ?? 20, noteChars: note_chars ?? 160 })}`
      })
  )

  server.registerTool(
    'get_node',
    {
      title: 'Get a card',
      description:
        'Show one card in full: path from the root, note, tags, Feynman explanation, attachments, review state and children.',
      inputSchema: { file: fileArg, node_id: nodeIdArg },
      annotations: { readOnlyHint: true },
    },
    ({ file, node_id }) =>
      run(async () => {
        const map = await store.load(file)
        const { node: n, trail } = requireNode(map.root, node_id)
        const out = [`# ${n.title}`, `id: ${n.id}`, `path: ${trail.join(' › ')}`]
        if (n.tags.length) out.push(`tags: ${n.tags.map((t) => `#${t}`).join(' ')}`)
        out.push('', '## Note', n.note.trim() || '(empty)')
        if (n.feynmanExplanation) out.push('', '## Feynman explanation', n.feynmanExplanation)
        if (n.attachments.length) {
          out.push('', '## Attachments')
          for (const a of n.attachments) out.push(`- ${a.name} (${a.mimeType}, ${a.size} bytes)`)
        }
        out.push(
          '',
          '## Review',
          n.lastReviewed
            ? `reviewed ${n.reviewCount}×, last ${n.lastReviewed.slice(0, 10)}, interval ${n.interval} day(s)${isDueForReview(n) ? ', due now' : ''}`
            : 'not scheduled'
        )
        out.push('', `## Children (${n.children.length})`)
        for (const c of n.children) out.push(`- ${c.title} [id: ${c.id}]`)
        return out.join('\n')
      })
  )

  server.registerTool(
    'search_mindmaps',
    {
      title: 'Search mind maps',
      description:
        'Find cards whose title, note or tags contain the text, across every map or in one file. Start the query with # to match tags only.',
      inputSchema: {
        query: z.string().min(1),
        file: fileArg.optional().describe('Search only this map.'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe('Most results to return. Default 30.'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ query, file, limit }) =>
      run(async () => {
        const { hits: found, total } = await searchMaps(store, query, { file, limit: limit ?? 30 })
        const hits = found.map(
          (h) =>
            `- ${h.file}: ${[...h.path, h.title].join(' › ')} [id: ${h.nodeId}]${h.snippet ? ` — ${h.snippet}` : ''}`
        )
        if (!total) return `No cards match "${query}".`
        const more =
          total > hits.length
            ? `\n(${total - hits.length} more not shown; raise limit or narrow the query)`
            : ''
        return `${total} card(s) match "${query}":\n${hits.join('\n')}${more}`
      })
  )

  server.registerTool(
    'create_mindmap',
    {
      title: 'Create a mind map',
      description:
        'Create a new map file in the mind maps folder, optionally filled from cards or a Markdown bullet outline.',
      inputSchema: {
        file: z
          .string()
          .describe(
            'File name. ".mindmap.zip" is added when no extension is given; end it in .json for a plain JSON map.'
          ),
        title: z.string().min(1).describe('Root card title.'),
        note: z.string().optional().describe('Root card note.'),
        nodes: z
          .array(NodeInputSchema)
          .optional()
          .describe('Top-level cards, each with optional nested children.'),
        outline: z
          .string()
          .optional()
          .describe(
            'Alternative to nodes: an indented Markdown bullet list; "#tag" words become tags.'
          ),
      },
      annotations: { destructiveHint: false },
    },
    ({ file, title, note, nodes, outline }) =>
      run(async () => {
        const name = /\.(zip|json)$/i.test(file) ? file : `${file}.mindmap.zip`
        MapStore.formatOf(name)
        if (await store.exists(name))
          throw new Error(`"${name}" already exists. Pick another name or edit it instead.`)
        const root = createNode({
          title,
          note,
          children: [...(nodes ?? []), ...(outline ? parseOutline(outline) : [])],
        })
        await store.save({ file: name, format: MapStore.formatOf(name), root })
        return `Created ${name} with ${countNodes(root) - 1} cards (root id: ${root.id}).`
      })
  )

  server.registerTool(
    'export_mindmap',
    {
      title: 'Export as an interactive web page',
      description:
        'Export a map, or one branch of it, as a single interactive HTML file that opens in any browser, offline and without MindMap: pan, zoom, fold branches, search, and read full notes with math, images and attached files. Review history and Feynman explanations are left out. The file is saved in the mind maps folder and does not change when the map does; export again to refresh it.',
      inputSchema: {
        file: fileArg,
        node_id: z
          .string()
          .optional()
          .describe('Export only this card and everything below it. Default: the whole map.'),
        output: z
          .string()
          .optional()
          .describe(
            'File name for the page, relative to the mind maps folder; ".html" is added if missing. Default: named after the map (or the branch) and saved next to it, with a number added if that name is taken.'
          ),
        overwrite: z
          .boolean()
          .optional()
          .describe('Replace the page if it already exists, e.g. to refresh an earlier export.'),
        open: z.boolean().optional().describe('Also open the page in the default browser.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    },
    ({ file, node_id, output, overwrite, open }) =>
      run(async () => {
        const { node } = requireNode(await store.loadInlined(file), node_id)
        const html = buildHtmlExport(await viewerTemplate(), node)
        let name: string
        if (output) {
          name = /\.html?$/i.test(output) ? output : `${output}.html`
          if (!overwrite && (await store.exists(name)))
            throw new Error(`"${name}" already exists. Pick another name or set overwrite.`)
        } else {
          const title = node_id
            ? node.title
            : path.basename(file).replace(/(\.mindmap)?\.(zip|json)$/i, '')
          const folder = path.posix.dirname(file.replaceAll('\\', '/'))
          name = await store.freeName(title, '.html', folder, overwrite)
        }
        const saved = await store.writeHtml(name, html)
        if (open) await launch(pathToFileURL(saved).href)
        const size = (Buffer.byteLength(html) / 1_048_576).toFixed(1)
        return `Exported "${node.title}" (${countNodes(node) - 1} cards, ${size} MB) to ${saved}${open ? ' and opened it in the browser' : ''}.`
      })
  )

  server.registerTool(
    'add_nodes',
    {
      title: 'Add cards',
      description:
        'Add cards under a parent card (the root when parent_id is left out). Give nodes (nested objects with notes) or outline (an indented Markdown bullet list), or both.',
      inputSchema: {
        file: fileArg,
        parent_id: z.string().optional().describe('Parent card id. Default: the root.'),
        nodes: z.array(NodeInputSchema).optional(),
        outline: z
          .string()
          .optional()
          .describe('Indented Markdown bullet list; "#tag" words become tags.'),
        index: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe('Insert at this position among the siblings. Default: at the end.'),
      },
      annotations: { destructiveHint: false },
    },
    ({ file, parent_id, nodes, outline, index }) =>
      run(() =>
        store.edit(file, (map) => {
          const inputs = [...(nodes ?? []), ...(outline ? parseOutline(outline) : [])]
          if (!inputs.length) throw new Error('Nothing to add: give nodes or outline.')
          const { node: parent, trail } = requireNode(map.root, parent_id)
          const created = inputs.map(createNode)
          const at = Math.min(index ?? parent.children.length, parent.children.length)
          parent.children.splice(at, 0, ...created)
          const total = created.reduce((s, c) => s + countNodes(c), 0)
          return [
            `Added ${total} card(s) under ${trail.join(' › ')}:`,
            ...created.map(
              (c) =>
                `- ${c.title} [id: ${c.id}]${c.children.length ? ` (+${countNodes(c) - 1} below)` : ''}`
            ),
          ].join('\n')
        })
      )
  )

  server.registerTool(
    'update_node',
    {
      title: 'Update a card',
      description:
        "Change a card's title, note, tags or Feynman explanation. Fields left out stay as they are. Use append_note to add to the note without rewriting it.",
      inputSchema: {
        file: fileArg,
        node_id: nodeIdArg,
        title: z.string().min(1).optional(),
        note: z.string().optional().describe('Replaces the whole note.'),
        append_note: z
          .string()
          .optional()
          .describe('Added to the end of the note, after a blank line.'),
        tags: z.array(z.string()).optional().describe('Replaces all tags.'),
        add_tags: z.array(z.string()).optional(),
        remove_tags: z.array(z.string()).optional(),
        feynman_explanation: z
          .string()
          .optional()
          .describe('Plain-language explanation of the card; empty string clears it.'),
      },
      annotations: { destructiveHint: true, idempotentHint: false },
    },
    (args) =>
      run(() =>
        store.edit(args.file, (map) => {
          const { node: n } = requireNode(map.root, args.node_id)
          const changed: string[] = []
          if (args.title !== undefined) {
            n.title = args.title
            changed.push('title')
          }
          if (args.note !== undefined) {
            n.note = args.note
            changed.push('note')
          }
          if (args.append_note) {
            n.note = n.note.trim() ? `${n.note.trimEnd()}\n\n${args.append_note}` : args.append_note
            changed.push('note (appended)')
          }
          if (args.tags || args.add_tags || args.remove_tags) {
            let tags = args.tags ? normalizeTags(args.tags) : [...n.tags]
            tags = normalizeTags([...tags, ...(args.add_tags ?? [])])
            const drop = new Set(normalizeTags(args.remove_tags))
            n.tags = tags.filter((t) => !drop.has(t))
            changed.push('tags')
          }
          if (args.feynman_explanation !== undefined) {
            n.feynmanExplanation = args.feynman_explanation || null
            changed.push('Feynman explanation')
          }
          if (!changed.length) throw new Error('Nothing to change: give at least one field.')
          return `Updated ${changed.join(', ')} of "${n.title}" [id: ${n.id}].`
        })
      )
  )

  server.registerTool(
    'delete_node',
    {
      title: 'Delete a card',
      description: 'Delete a card and every card below it. The root cannot be deleted.',
      inputSchema: { file: fileArg, node_id: nodeIdArg },
      annotations: { destructiveHint: true },
    },
    ({ file, node_id }) =>
      run(() =>
        store.edit(file, (map) => {
          const { node, parent } = requireNode(map.root, node_id)
          if (!parent) throw new Error('The root card cannot be deleted.')
          parent.children = parent.children.filter((c) => c.id !== node.id)
          return `Deleted "${node.title}" and ${countNodes(node) - 1} card(s) below it.`
        })
      )
  )

  server.registerTool(
    'move_node',
    {
      title: 'Move a card',
      description:
        'Move a card (with everything below it) under another parent, or to another position among its siblings.',
      inputSchema: {
        file: fileArg,
        node_id: nodeIdArg,
        new_parent_id: z
          .string()
          .optional()
          .describe('New parent card id. Default: keep the current parent.'),
        index: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe('Position among the new siblings. Default: at the end.'),
      },
      annotations: { destructiveHint: false },
    },
    ({ file, node_id, new_parent_id, index }) =>
      run(() =>
        store.edit(file, (map) => {
          const { node, parent } = requireNode(map.root, node_id)
          if (!parent) throw new Error('The root card cannot be moved.')
          const target = new_parent_id
            ? requireNode(map.root, new_parent_id)
            : { node: parent, trail: [] as string[] }
          if (isDescendant(node, target.node.id))
            throw new Error('A card cannot be moved inside itself.')
          parent.children = parent.children.filter((c) => c.id !== node.id)
          const siblings = target.node.children
          siblings.splice(Math.min(index ?? siblings.length, siblings.length), 0, node)
          return `Moved "${node.title}" under "${target.node.title}" at position ${siblings.indexOf(node)}.`
        })
      )
  )

  server.registerTool(
    'list_due_reviews',
    {
      title: 'List cards due for review',
      description:
        'List the cards whose spaced-repetition review is due, in one map or across all maps.',
      inputSchema: { file: fileArg.optional() },
      annotations: { readOnlyHint: true },
    },
    ({ file }) =>
      run(async () => {
        const files = file ? [file] : (await store.list()).map((m) => m.file)
        const out: string[] = []
        for (const f of files) {
          const map = await store.load(f)
          walk(map.root, (n) => {
            if (isDueForReview(n))
              out.push(`- ${f}: ${n.title} [id: ${n.id}] (interval ${n.interval} day(s))`)
          })
        }
        return out.length
          ? `${out.length} card(s) due:\n${out.join('\n')}`
          : 'No cards are due for review.'
      })
  )

  server.registerTool(
    'record_review',
    {
      title: 'Record a review',
      description:
        'Record how well the user recalled a card (0 = forgot, 3 = hard, 4 = good, 5 = easy) and schedule its next review, the same SM-2 schedule the web app uses. Also adds a new card to the review schedule.',
      inputSchema: { file: fileArg, node_id: nodeIdArg, quality: z.number().int().min(0).max(5) },
      annotations: { destructiveHint: false, idempotentHint: false },
    },
    ({ file, node_id, quality }) =>
      run(() =>
        store.edit(file, (map) => {
          const { node } = requireNode(map.root, node_id)
          applyReview(node, quality)
          return `Recorded review of "${node.title}" (quality ${quality}). Next review in ${node.interval} day(s).`
        })
      )
  )

  server.registerTool(
    'open_mindmap_app',
    {
      title: 'Open the MindMap app',
      description:
        'Open the MindMap web app in the default browser, turning it on first if it is off. It runs on this computer, served by this extension, and works on the same folder: edits there and edits made with these tools show up on both sides. Give file to open that map; leave it out for the list of maps.',
      inputSchema: {
        file: fileArg.optional().describe('A map to open. Default: the list of all maps.'),
        node_id: z.string().optional().describe('With file: open the map with this card selected.'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ file, node_id }) =>
      run(async () => {
        const { url: base } = await app.start()
        let url = `${base}/maps`
        if (file) {
          const map = await store.load(file)
          if (node_id) requireNode(map.root, node_id)
          const params = new URLSearchParams({ id: map.root.id })
          if (node_id && node_id !== map.root.id) params.set('card', node_id)
          url = `${base}/dashboard?${params.toString()}`
        }
        await launch(url)
        return `Opened ${file ? `"${file}"` : 'the list of maps'} in the MindMap app: ${url}`
      })
  )

  server.registerTool(
    'start_mindmap_app',
    {
      title: 'Turn the MindMap app on',
      description:
        'Turn on the MindMap web app bundled with this extension, so it can be opened in a browser at its local address. Does nothing if it is already on. Use open_mindmap_app to also open it.',
      inputSchema: {},
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    () =>
      run(async () => {
        const was = app.status().state
        const { url, shared } = await app.start()
        if (shared) return `The MindMap app is on at ${url}, served by another running copy.`
        return was === 'on'
          ? `The MindMap app was already on at ${url}.`
          : `Turned the MindMap app on at ${url}.`
      })
  )

  server.registerTool(
    'stop_mindmap_app',
    {
      title: 'Turn the MindMap app off',
      description:
        'Turn off the MindMap web app bundled with this extension. Open browser tabs stop working until it is turned on again; the maps and these tools are not affected.',
      inputSchema: {},
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    () =>
      run(async () => {
        const { url } = app.status()
        switch (await app.stop()) {
          case 'on':
            return `Turned the MindMap app off (it was at ${url}).`
          case 'shared':
            return `This copy no longer uses the app at ${url}, but another running copy of MindMap serves it and keeps it on. Turn it off there, or close that copy.`
          case 'off':
            return 'The MindMap app was already off.'
        }
      })
  )

  server.registerTool(
    'mindmap_app_status',
    {
      title: 'MindMap app status',
      description: 'Say whether the MindMap web app is on, and its local address.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    () =>
      run(() => {
        const { state, url, error } = app.status()
        if (state === 'on') return Promise.resolve(`The MindMap app is on at ${url}.`)
        if (state === 'shared')
          return Promise.resolve(`The MindMap app is on at ${url}, served by another running copy.`)
        return Promise.resolve(
          `The MindMap app is off.${error ? ` The last start failed: ${error}` : ''} Its address when on: ${url}.`
        )
      })
  )

  server.registerTool(
    'mindmap_settings',
    {
      title: 'MindMap settings',
      description:
        "Show MindMap's settings (maps folder, app port, whether the app starts automatically), or change them by giving new values. Changes are saved and apply at once: a new folder is used right away by the tools and the app, and a new port restarts a running app there. Values set in the MindMap extension's settings in Claude Desktop take precedence and cannot be changed here.",
      inputSchema: {
        maps_folder: z
          .string()
          .optional()
          .describe(
            'Full path of the folder holding the maps, e.g. C:\\Users\\me\\Documents\\Maps or ~/Maps. Created if missing. "" goes back to the default (Documents/MindMaps in the home folder).'
          ),
        app_port: z
          .number()
          .int()
          .min(1024)
          .max(65535)
          .optional()
          .describe(
            "Port of the MindMap app on this computer. The app's own settings (theme, font) are stored per port."
          ),
        app_autostart: z
          .boolean()
          .optional()
          .describe('Turn the app on whenever Claude starts MindMap.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    (change) =>
      run(async () => {
        const changed = [change.maps_folder, change.app_port, change.app_autostart].some(
          (v) => v !== undefined
        )
        const lines = changed ? await settings.update(change) : []
        const summary = describeSettings(settings.current(), settings.file)
        return lines.length ? `${lines.join('\n')}\n\n${summary}` : summary
      })
  )
  return server
}

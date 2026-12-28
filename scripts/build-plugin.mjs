#!/usr/bin/env node
/**
 * Package MindMap as a Claude plugin, from the same build as the .mcpb.
 *
 * Run after `npm run build`. Writes:
 *   dist/plugin/                    a one-plugin marketplace folder
 *     .claude-plugin/marketplace.json
 *     mindmap/                      the plugin: manifest, MCP config, commands,
 *                                   built server and app
 *   dist/mindmap-plugin.zip         the plugin folder zipped, for upload
 */
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import JSZip from 'jszip'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ext = path.join(root, 'extension')
const out = path.join(root, 'dist', 'plugin')
const pluginDir = path.join(out, 'mindmap')

for (const p of ['server/index.js', 'app/index.html', 'app/export-viewer.html']) {
  if (!existsSync(path.join(ext, p))) {
    console.error(`extension/${p} is missing. Run npm run build first.`)
    process.exit(1)
  }
}

const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
const manifest = JSON.parse(
  await readFile(path.join(root, 'plugin', '.claude-plugin', 'plugin.json'), 'utf8')
)
if (manifest.version !== pkg.version) {
  console.error(
    `plugin/.claude-plugin/plugin.json version ${manifest.version} != package.json ${pkg.version}`
  )
  process.exit(1)
}

await rm(out, { recursive: true, force: true })
await mkdir(pluginDir, { recursive: true })
await cp(path.join(root, 'plugin'), pluginDir, { recursive: true })
await cp(path.join(ext, 'server'), path.join(pluginDir, 'server'), { recursive: true })
await cp(path.join(ext, 'app'), path.join(pluginDir, 'app'), { recursive: true })
await cp(path.join(ext, 'icon.png'), path.join(pluginDir, 'icon.png'))
await cp(path.join(root, 'LICENSE'), path.join(pluginDir, 'LICENSE'))

await mkdir(path.join(out, '.claude-plugin'))
await writeFile(
  path.join(out, '.claude-plugin', 'marketplace.json'),
  JSON.stringify(
    {
      name: 'mindmap-local',
      description: 'MindMap, packaged locally from this repository.',
      owner: manifest.author,
      plugins: [
        {
          name: manifest.name,
          source: './mindmap',
          description: manifest.description,
          version: manifest.version,
        },
      ],
    },
    null,
    2
  ) + '\n'
)

// Zip the plugin folder itself (manifest at the zip root), skipping OS clutter.
const zip = new JSZip()
async function add(dir, prefix) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.name === '.DS_Store') continue
    const full = path.join(dir, e.name)
    const rel = prefix ? `${prefix}/${e.name}` : e.name
    if (e.isDirectory()) await add(full, rel)
    else zip.file(rel, await readFile(full))
  }
}
await add(pluginDir, '')
const zipPath = path.join(root, 'dist', 'mindmap-plugin.zip')
await writeFile(
  zipPath,
  await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', platform: 'UNIX' })
)

console.log(`Plugin marketplace: ${out}`)
console.log(`Plugin zip:         ${zipPath}`)

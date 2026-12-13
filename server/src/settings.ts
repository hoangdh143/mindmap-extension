/**
 * MindMap's own settings: the maps folder, the app port and whether the app
 * starts automatically.
 *
 * Each value comes from, in order:
 *   1. the extension's settings in Claude Desktop (MINDMAP_DIR, MINDMAP_PORT,
 *      MINDMAP_APP_AUTOSTART), when Claude fills them in;
 *   2. MindMap's settings file, which the mindmap_settings tool writes. A
 *      plugin has no other way to keep settings: Claude Desktop does not start
 *      a plugin server whose plugin settings have never been saved;
 *   3. the defaults.
 */
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AppControl } from './appControl.js'
import type { MapStore } from './store.js'

export const DEFAULT_PORT = 47123

/** What the settings file holds. Every field is optional. */
export interface SavedSettings {
  mapsFolder?: string
  appPort?: number
  appAutostart?: boolean
}

type Source = 'extension' | 'file' | 'default'

interface Setting<T> {
  value: T
  source: Source
}

export interface ResolvedSettings {
  mapsFolder: Setting<string>
  appPort: Setting<number>
  appAutostart: Setting<boolean>
}

type Env = Record<string, string | undefined>

/** An environment value, or undefined when empty or an unfilled ${...} placeholder. */
function envValue(raw: string | undefined): string | undefined {
  const v = raw?.trim()
  return v && !v.startsWith('${') ? v : undefined
}

/** Read an on/off value; undefined when empty, a placeholder or not a recognised word. */
export function parseFlag(raw: string | undefined): boolean | undefined {
  const v = envValue(raw)?.toLowerCase()
  if (v === undefined) return undefined
  if (['0', 'false', 'off', 'no'].includes(v)) return false
  if (['1', 'true', 'on', 'yes'].includes(v)) return true
  return undefined
}

const validPort = (n: unknown): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= 1024 && n <= 65535

function expandHome(raw: string, home: string): string {
  return raw.replace(/^~(?=$|[\\/])/, home)
}

/** Where the settings file lives: the usual per-user settings folder for the OS. */
export function settingsFile(
  env: Env = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = os.homedir()
): string {
  const override = envValue(env['MINDMAP_SETTINGS'])
  if (override) return path.resolve(expandHome(override, home))
  if (platform === 'win32') {
    return path.join(
      envValue(env['APPDATA']) ?? path.join(home, 'AppData', 'Roaming'),
      'MindMap',
      'settings.json'
    )
  }
  if (platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'MindMap', 'settings.json')
  }
  return path.join(
    envValue(env['XDG_CONFIG_HOME']) ?? path.join(home, '.config'),
    'mindmap',
    'settings.json'
  )
}

/** Read the settings file. A missing file is empty; fields of the wrong type are dropped. */
export async function loadSettings(file: string): Promise<SavedSettings> {
  let raw: string
  try {
    raw = await fs.readFile(file, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw e
  }
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    throw new Error(`The MindMap settings file is not valid JSON: ${file}`)
  }
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
  const out: SavedSettings = {}
  if (typeof d['mapsFolder'] === 'string' && d['mapsFolder'].trim()) {
    out.mapsFolder = d['mapsFolder']
  }
  if (validPort(d['appPort'])) out.appPort = d['appPort']
  if (typeof d['appAutostart'] === 'boolean') out.appAutostart = d['appAutostart']
  return out
}

async function saveSettings(file: string, s: SavedSettings): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  await fs.writeFile(tmp, JSON.stringify(s, null, 2) + '\n')
  await fs.rename(tmp, file)
}

export function resolveSettings(
  env: Env,
  saved: SavedSettings,
  home: string = os.homedir()
): ResolvedSettings {
  const dirEnv = envValue(env['MINDMAP_DIR'])
  const portEnv = Number(envValue(env['MINDMAP_PORT']))
  const autoEnv = parseFlag(env['MINDMAP_APP_AUTOSTART'])
  return {
    mapsFolder: dirEnv
      ? { value: path.resolve(expandHome(dirEnv, home)), source: 'extension' }
      : saved.mapsFolder
        ? { value: path.resolve(expandHome(saved.mapsFolder, home)), source: 'file' }
        : { value: path.join(home, 'Documents', 'MindMaps'), source: 'default' },
    appPort: validPort(portEnv)
      ? { value: portEnv, source: 'extension' }
      : saved.appPort !== undefined
        ? { value: saved.appPort, source: 'file' }
        : { value: DEFAULT_PORT, source: 'default' },
    appAutostart:
      autoEnv !== undefined
        ? { value: autoEnv, source: 'extension' }
        : saved.appAutostart !== undefined
          ? { value: saved.appAutostart, source: 'file' }
          : { value: true, source: 'default' },
  }
}

interface SettingsChange {
  /** A folder path; "" goes back to the default. */
  maps_folder?: string | undefined
  app_port?: number | undefined
  app_autostart?: boolean | undefined
}

export interface SettingsControl {
  /** The settings file's path. */
  readonly file: string
  current(): ResolvedSettings
  /** Save and apply a change; resolves to one line per setting given. */
  update(change: SettingsChange): Promise<string[]>
}

const FROM_EXTENSION =
  "is set in the MindMap extension's settings in Claude Desktop, which take precedence; change it there."

export function createSettingsControl(opts: {
  file: string
  env: Env
  saved: SavedSettings
  store: MapStore
  app: AppControl
  home?: string
}): SettingsControl {
  const { file, env, store, app } = opts
  const home = opts.home ?? os.homedir()
  let saved = { ...opts.saved }
  const current = () => resolveSettings(env, saved, home)

  return {
    file,
    current,
    async update(change) {
      const lines: string[] = []
      const next = { ...saved }
      const before = current()

      if (change.maps_folder !== undefined) {
        const raw = change.maps_folder.trim()
        if (before.mapsFolder.source === 'extension') {
          lines.push(`The maps folder ${FROM_EXTENSION}`)
        } else if (!raw) {
          delete next.mapsFolder
        } else {
          const expanded = expandHome(raw, home)
          if (!path.isAbsolute(expanded)) {
            throw new Error(
              `Give the maps folder as a full path, such as C:\\Users\\me\\Documents\\Maps or ~/Maps (got "${raw}").`
            )
          }
          await fs.mkdir(expanded, { recursive: true }).catch((e: unknown) => {
            throw new Error(
              `Could not use "${expanded}" as the maps folder: ${e instanceof Error ? e.message : String(e)}`,
              { cause: e }
            )
          })
          next.mapsFolder = path.resolve(expanded)
        }
      }
      if (change.app_port !== undefined) {
        if (!validPort(change.app_port)) throw new Error('The app port must be 1024-65535.')
        if (before.appPort.source === 'extension') lines.push(`The app port ${FROM_EXTENSION}`)
        else next.appPort = change.app_port
      }
      if (change.app_autostart !== undefined) {
        if (before.appAutostart.source === 'extension') {
          lines.push(`Starting the app automatically ${FROM_EXTENSION}`)
        } else {
          next.appAutostart = change.app_autostart
        }
      }

      await saveSettings(file, next)
      saved = next
      const after = current()

      if (change.maps_folder !== undefined && before.mapsFolder.source !== 'extension') {
        const dir = after.mapsFolder.value
        if (dir !== store.dir) {
          store.setDir(dir)
          await store.ensureDir()
        }
        lines.push(
          `Maps folder: ${dir}${after.mapsFolder.source === 'default' ? ' (the default)' : ''}. The app and the tools use it now.`
        )
      }
      if (change.app_port !== undefined && before.appPort.source !== 'extension') {
        const port = after.appPort.value
        const wasRunning = app.status().state !== 'off'
        if (port !== before.appPort.value && wasRunning) {
          await app.stop()
          try {
            const { url } = await app.start()
            lines.push(`App port: ${port}. The app moved to ${url}; reopen it there.`)
          } catch (e) {
            lines.push(
              `App port: ${port}, saved, but the app could not start there: ${e instanceof Error ? e.message : String(e)}`
            )
          }
        } else {
          lines.push(
            `App port: ${port}.${wasRunning ? '' : ' The app uses it the next time it is turned on.'}`
          )
        }
      }
      if (change.app_autostart !== undefined && before.appAutostart.source !== 'extension') {
        lines.push(
          `Start the app automatically: ${after.appAutostart.value ? 'on' : 'off'}. This applies the next time Claude starts MindMap.`
        )
      }
      return lines
    },
  }
}

const SOURCE_LABEL: Record<Source, string> = {
  extension: "from the extension's settings in Claude Desktop",
  file: 'set with mindmap_settings',
  default: 'default',
}

/** The settings as lines for a tool reply. */
export function describeSettings(s: ResolvedSettings, file: string): string {
  return [
    `MindMap settings (saved in ${file}):`,
    `- Maps folder: ${s.mapsFolder.value} (${SOURCE_LABEL[s.mapsFolder.source]})`,
    `- App port: ${s.appPort.value} (${SOURCE_LABEL[s.appPort.source]})`,
    `- Start the app automatically: ${s.appAutostart.value ? 'on' : 'off'} (${SOURCE_LABEL[s.appAutostart.source]})`,
  ].join('\n')
}

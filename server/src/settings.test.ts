import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AppControl } from './appControl.js'
import {
  DEFAULT_PORT,
  createSettingsControl,
  loadSettings,
  parseFlag,
  resolveSettings,
  settingsFile,
} from './settings.js'
import { MapStore } from './store.js'

let tmp: string
beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mindmap-settings-'))
})
afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('settingsFile', () => {
  const home = path.resolve('/home/me')
  it('uses the per-user settings folder of each OS', () => {
    expect(settingsFile({ APPDATA: 'C:\\Roaming' }, 'win32', home)).toBe(
      path.join('C:\\Roaming', 'MindMap', 'settings.json')
    )
    expect(settingsFile({}, 'win32', home)).toBe(
      path.join(home, 'AppData', 'Roaming', 'MindMap', 'settings.json')
    )
    expect(settingsFile({}, 'darwin', home)).toBe(
      path.join(home, 'Library', 'Application Support', 'MindMap', 'settings.json')
    )
    expect(settingsFile({}, 'linux', home)).toBe(
      path.join(home, '.config', 'mindmap', 'settings.json')
    )
    expect(settingsFile({ XDG_CONFIG_HOME: '/xdg' }, 'linux', home)).toBe(
      path.join('/xdg', 'mindmap', 'settings.json')
    )
  })

  it('can be moved with MINDMAP_SETTINGS', () => {
    expect(settingsFile({ MINDMAP_SETTINGS: '~/s.json' }, 'linux', home)).toBe(
      path.resolve(home, 's.json')
    )
  })
})

describe('parseFlag', () => {
  it.each([
    [undefined, undefined],
    ['', undefined],
    ['${user_config.app_autostart}', undefined],
    ['maybe', undefined],
    ['false', false],
    [' OFF ', false],
    ['0', false],
    ['no', false],
    ['true', true],
    ['1', true],
    ['on', true],
  ])('%j -> %s', (raw, want) => {
    expect(parseFlag(raw)).toBe(want)
  })
})

describe('resolveSettings', () => {
  const home = path.resolve('/home/me')

  it('falls back to the defaults', () => {
    expect(resolveSettings({}, {}, home)).toEqual({
      mapsFolder: { value: path.join(home, 'Documents', 'MindMaps'), source: 'default' },
      appPort: { value: DEFAULT_PORT, source: 'default' },
      appAutostart: { value: true, source: 'default' },
    })
  })

  it('ignores unfilled placeholders and bad ports', () => {
    const env = {
      MINDMAP_DIR: '${user_config.mindmap_dir}',
      MINDMAP_PORT: '80',
      MINDMAP_APP_AUTOSTART: '',
    }
    expect(resolveSettings(env, {}, home).mapsFolder.source).toBe('default')
    expect(resolveSettings(env, {}, home).appPort).toEqual({
      value: DEFAULT_PORT,
      source: 'default',
    })
  })

  it('prefers the extension, then the file', () => {
    const saved = { mapsFolder: '~/Saved', appPort: 2000, appAutostart: false }
    expect(resolveSettings({}, saved, home)).toEqual({
      mapsFolder: { value: path.join(home, 'Saved'), source: 'file' },
      appPort: { value: 2000, source: 'file' },
      appAutostart: { value: false, source: 'file' },
    })
    const env = { MINDMAP_DIR: '~/Ext', MINDMAP_PORT: '3000', MINDMAP_APP_AUTOSTART: 'true' }
    expect(resolveSettings(env, saved, home)).toEqual({
      mapsFolder: { value: path.join(home, 'Ext'), source: 'extension' },
      appPort: { value: 3000, source: 'extension' },
      appAutostart: { value: true, source: 'extension' },
    })
  })
})

describe('loadSettings', () => {
  it('reads a missing file as empty and drops fields of the wrong type', async () => {
    const file = path.join(tmp, 'settings.json')
    expect(await loadSettings(file)).toEqual({})
    await fs.writeFile(
      file,
      JSON.stringify({ mapsFolder: '/m', appPort: 70000, appAutostart: 'yes', other: 1 })
    )
    expect(await loadSettings(file)).toEqual({ mapsFolder: '/m' })
  })

  it('explains a broken file', async () => {
    const file = path.join(tmp, 'settings.json')
    await fs.writeFile(file, '{ nope')
    await expect(loadSettings(file)).rejects.toThrow(/not valid JSON/)
  })
})

describe('createSettingsControl', () => {
  function control(env: Record<string, string>) {
    const store = new MapStore(path.join(tmp, 'maps'))
    const app: AppControl = {
      start: vi.fn(() => Promise.resolve({ url: 'http://127.0.0.1:1', shared: false })),
      stop: vi.fn(() => Promise.resolve('off' as const)),
      status: () => ({ state: 'off', url: 'http://127.0.0.1:1' }),
    }
    const file = path.join(tmp, 'cfg', 'settings.json')
    return {
      store,
      file,
      settings: createSettingsControl({ file, env, saved: {}, store, app, home: tmp }),
    }
  }

  it('leaves values from the extension alone and says where to change them', async () => {
    const { store, settings, file } = control({
      MINDMAP_DIR: path.join(tmp, 'ext'),
      MINDMAP_PORT: '3000',
      MINDMAP_APP_AUTOSTART: 'true',
    })
    const lines = await settings.update({
      maps_folder: path.join(tmp, 'mine'),
      app_port: 4000,
      app_autostart: false,
    })
    expect(lines).toHaveLength(3)
    for (const l of lines) expect(l).toMatch(/extension's settings in Claude Desktop/)
    expect(store.dir).toBe(path.join(tmp, 'maps'))
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual({})
  })

  it('keeps the saved settings for the next start', async () => {
    const { settings, file } = control({})
    await settings.update({ maps_folder: '~/Mine', app_autostart: false })
    expect(await loadSettings(file)).toEqual({
      mapsFolder: path.join(tmp, 'Mine'),
      appAutostart: false,
    })
    expect(settings.current().mapsFolder).toEqual({
      value: path.join(tmp, 'Mine'),
      source: 'file',
    })
  })
})

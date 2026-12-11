import { test as base, expect, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

export interface CardSeed {
  id?: string
  title: string
  note?: string
  tags?: string[]
  children?: CardSeed[]
  lastReviewed?: string
  interval?: number
}

interface StoredCard {
  id: string
  title: string
  note: string
  tags: string[]
  children: StoredCard[]
  [extra: string]: unknown
}

function toStored(seed: CardSeed): StoredCard {
  const { children = [], ...rest } = seed
  return {
    ...rest,
    id: seed.id ?? randomUUID(),
    note: seed.note ?? '',
    tags: seed.tags ?? [],
    children: children.map(toStored),
  }
}

/** A map file in the server's folder, as a test sees it. */
export interface SeededMap {
  id: string
  file: string
  /** Open the map in the app. */
  open: (page: Page, query?: string) => Promise<void>
  /** The map as currently stored in its file. */
  read: () => Promise<StoredCard>
  /** Change the file directly, the way Claude's tools do. */
  edit: (change: (root: StoredCard) => void) => Promise<void>
}

const folder = (): string => {
  const dir = process.env['MINDMAP_E2E_DIR']
  if (!dir) throw new Error('MINDMAP_E2E_DIR is not set (see e2e/global-setup.ts)')
  return dir
}

export const test = base.extend<{
  seedMap: (root: CardSeed) => Promise<SeededMap>
  externalRequests: string[]
}>({
  // Every test: the app must not talk to any host but the local server, and
  // must not log errors. Checked after the test body.
  externalRequests: [
    async ({ page }, use) => {
      const external: string[] = []
      const errors: string[] = []
      page.on('request', (r) => {
        const url = new URL(r.url())
        if (url.protocol.startsWith('http') && url.hostname !== '127.0.0.1') external.push(r.url())
      })
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text())
      })
      await page.addInitScript(() => localStorage.setItem('mindmap_onboarding_seen', '1'))
      await use(external)
      expect(errors, 'console errors').toEqual([])
      expect(external, 'requests to other hosts').toEqual([])
    },
    { auto: true },
  ],
  seedMap: async ({}, use) => {
    await use(async (seed) => {
      const root = toStored(seed)
      const file = path.join(folder(), `${root.title} ${root.id.slice(0, 8)}.json`)
      await writeFile(file, JSON.stringify(root))
      const read = async () => JSON.parse(await readFile(file, 'utf8')) as StoredCard
      return {
        id: root.id,
        file,
        read,
        open: async (page, query = '') => {
          await page.goto(`/dashboard?id=${root.id}${query}`)
          await expect(page.getByRole('listbox').first()).toBeVisible()
        },
        edit: async (change) => {
          const current = await read()
          change(current)
          await writeFile(file, JSON.stringify(current))
        },
      }
    })
  },
})

export { expect }

/** A small study map used by several tests. */
export const biology: CardSeed = {
  title: 'Biology',
  children: [
    {
      title: 'Cell biology',
      note: 'The **cell** is the basic unit of life. See [[Genetics]].',
      children: [{ title: 'Organelles', note: 'Mitochondria, ribosomes' }, { title: 'Membrane' }],
    },
    { title: 'Genetics', children: [{ title: 'DNA' }, { title: 'Mutations' }] },
    { title: 'Ecology' },
  ],
}

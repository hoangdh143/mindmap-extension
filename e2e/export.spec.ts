import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { test, expect, type CardSeed } from './fixtures'

const PIXEL =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

const map: CardSeed = {
  title: 'Physics & more',
  children: [
    {
      title: 'Energy',
      note: `**Mass** and energy: $E = mc^2$. See [[Waves]].\n\n![dot](data:image/png;base64,${PIXEL})\n\nhttps://www.youtube.com/watch?v=dQw4w9WgXcQ`,
      tags: ['core'],
      children: [{ title: 'Kinetic' }, { title: 'Potential' }],
    },
    { title: 'Waves', note: 'Waves </script> carry energy.', children: [{ title: 'Sound' }] },
  ],
}

test('a map exports as a page that works on its own, opened from disk', async ({
  page,
  seedMap,
}, testInfo) => {
  const seeded = await seedMap(map)
  await seeded.open(page)
  await page.getByRole('button', { name: 'More', exact: true }).click()
  const downloading = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: 'Export as interactive page (HTML)' }).click()
  const download = await downloading
  expect(download.suggestedFilename()).toBe('Physics & more.html')
  const file = testInfo.outputPath('export.html')
  await download.saveAs(file)
  expect(await readFile(file, 'utf8')).not.toContain('lastReviewed":"')

  await page.goto(pathToFileURL(file).href)
  await expect(page).toHaveTitle('Physics & more')
  const card = (name: string) => page.getByRole('button', { name, exact: true })
  const panel = page.getByRole('complementary')

  // Folding.
  await expect(card('Kinetic')).toBeVisible()
  await card('Collapse: Energy').click()
  await expect(card('Kinetic')).toHaveCount(0)

  // Reading: math, picture and video, and a [[link]] to another card.
  await card('Energy').click()
  await expect(panel.getByRole('heading', { name: 'Energy' })).toBeVisible()
  await expect(panel.locator('.katex').first()).toBeVisible()
  await expect
    .poll(() => panel.getByAltText('dot').evaluate((i: HTMLImageElement) => i.naturalWidth))
    .toBe(1)
  await expect(panel.getByRole('link', { name: /Open on YouTube/ })).toHaveAttribute(
    'href',
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
  )
  await panel.getByRole('link', { name: 'Waves' }).click()
  await expect(panel.getByRole('heading', { name: 'Waves' })).toBeVisible()

  await expect(panel.getByText('carry energy')).toBeVisible()

  // Keyboard, and search unfolding a folded branch.
  await page.keyboard.press('ArrowRight')
  await expect(panel.getByRole('heading', { name: 'Sound' })).toBeVisible()
  await page.keyboard.press('/')
  await page.keyboard.type('kinet')
  await page.keyboard.press('Enter')
  await expect(panel.getByRole('heading', { name: 'Kinetic' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)

  // Zooming, then dragging a card: the map moves and the card is not opened.
  const root = page.getByRole('button', { name: 'Waves', exact: true })
  const before = await root.boundingBox()
  if (!before) throw new Error('no card')
  await page.mouse.move(before.x + 10, before.y + 10)
  await page.mouse.wheel(0, -300)
  await expect.poll(async () => (await root.boundingBox())?.width).toBeGreaterThan(before.width)
  const zoomed = await root.boundingBox()
  if (!zoomed) throw new Error('no card')
  await page.mouse.down()
  await page.mouse.move(before.x + 70, before.y + 50, { steps: 5 })
  await page.mouse.up()
  const moved = await root.boundingBox()
  expect(moved?.x).toBeCloseTo(zoomed.x + 60, 0)
  expect(moved?.y).toBeCloseTo(zoomed.y + 40, 0)
  await expect(panel).toHaveCount(0)
})

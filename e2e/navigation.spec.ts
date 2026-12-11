import { test, expect, biology } from './fixtures'

test('search shows results from this map and other maps as you type', async ({ page, seedMap }) => {
  const word = `Zebrafish${Date.now()}`
  const map = await seedMap({
    ...biology,
    children: [...(biology.children ?? []), { title: word }],
  })
  await seedMap({ title: 'Other map', children: [{ title: `${word} embryos` }] })
  await map.open(page)

  await page.keyboard.press('/')
  await page.keyboard.type(word)
  const results = page.locator('#search-results')
  await expect(page.getByText('In this map')).toBeVisible()
  await expect(page.getByText('In other maps')).toBeVisible()
  await expect(results.getByRole('option')).toHaveCount(2)

  await page.keyboard.press('Enter')
  await expect(page.getByRole('option', { selected: true }).filter({ hasText: word })).toBeVisible()
})

test('the command palette runs actions and switches views', async ({ page, seedMap }) => {
  const map = await seedMap(biology)
  await map.open(page)
  await page.keyboard.press('ControlOrMeta+k')
  await page.keyboard.type('outline')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('radio', { name: 'Outline' })).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByText('Organelles')).toBeVisible()

  await page.getByRole('radio', { name: 'Graph' }).click()
  await expect(page.getByRole('button', { name: 'Radial' })).toBeVisible()
  await page.getByRole('radio', { name: 'Columns' }).click()
  await expect(page.getByRole('option', { name: /Cell biology/ }).first()).toBeVisible()
})

test('Ask Claude copies a request about the selected card', async ({ page, context, seedMap }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const map = await seedMap(biology)
  await map.open(page)
  await page.getByRole('button', { name: 'Ask Claude' }).first().click()
  await page.getByRole('menuitem', { name: 'Quiz me on it' }).click()
  const copied = await page.evaluate(() => navigator.clipboard.readText())
  expect(copied).toContain('"Cell biology"')
  expect(copied).toContain('"Biology" mind map')
})

test('exports the map as Markdown', async ({ page, seedMap }) => {
  const map = await seedMap(biology)
  await map.open(page)
  await page.getByRole('button', { name: 'More' }).click()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: 'Export as Markdown' }).click(),
  ])
  expect(download.suggestedFilename()).toBe('Biology.md')
})

test('a review link opens the review of due cards', async ({ page, seedMap }) => {
  const threeDaysAgo = new Date(Date.now() - 3 * 86_400_000).toISOString()
  const map = await seedMap({
    title: 'Review',
    children: [
      {
        title: 'Osmosis',
        note: 'Water across a membrane',
        lastReviewed: threeDaysAgo,
        interval: 1,
      },
    ],
  })
  await page.goto(`/dashboard?id=${map.id}&review=1`)
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('Osmosis')).toBeVisible()
  await expect(page).not.toHaveURL(/review=1/)
})

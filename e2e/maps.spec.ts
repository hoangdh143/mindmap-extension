import { test, expect, biology } from './fixtures'

test('the maps page lists maps from the folder and opens one', async ({ page, seedMap }) => {
  const title = `Biology ${Date.now()}`
  await seedMap({ ...biology, title })
  await page.goto('/maps')
  const open = page.getByRole('button', { name: title, exact: true })
  await expect(open).toBeVisible()
  await open.click()
  await expect(page).toHaveURL(/\/dashboard\?id=/)
  await expect(page.getByRole('option', { name: /Cell biology/ }).first()).toBeVisible()
})

test('edits in the app are saved to the map file', async ({ page, seedMap }) => {
  const map = await seedMap(biology)
  await map.open(page)
  await page.keyboard.press('n')
  await page.keyboard.type('Evolution')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await expect
    .poll(async () => (await map.read()).children.map((c) => c.title), { timeout: 5000 })
    .toContain('Evolution')
})

test('a new map from a template opens with its cards', async ({ page }) => {
  await page.goto('/maps')
  await page
    .getByRole('button', { name: /new map/i })
    .first()
    .click()
  await page
    .getByRole('button', { name: /Project plan/i })
    .first()
    .click()
  await expect(page).toHaveURL(/\/dashboard\?id=/)
  await expect(page.getByRole('option').first()).toBeVisible()
})

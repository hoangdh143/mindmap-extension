import { test, expect, biology } from './fixtures'

test('on a phone the header is compact and everything is in one menu', async ({
  page,
  seedMap,
}) => {
  const map = await seedMap(biology)
  await map.open(page)
  await expect(page.getByRole('button', { name: 'All maps' })).toBeVisible()
  await expect(page.getByRole('radio', { name: 'Graph' })).toBeHidden()
  await page.getByRole('button', { name: 'More' }).click()
  await expect(page.getByRole('menuitem', { name: 'Graph' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Bookmarks' })).toBeVisible()
})

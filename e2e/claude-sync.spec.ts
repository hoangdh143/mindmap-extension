import { test, expect, biology } from './fixtures'

test("Claude's edits appear, are highlighted, and can be undone", async ({ page, seedMap }) => {
  const map = await seedMap(biology)
  await map.open(page)

  // Claude adds a card under Cell biology by writing the file.
  await map.edit((root) => {
    root.children[0]?.children.push({
      id: 'from-claude',
      title: 'Cytoskeleton',
      note: '',
      tags: [],
      children: [],
    })
  })

  const toast = page.getByText('Claude updated this map')
  await expect(toast).toBeVisible({ timeout: 10_000 })
  await expect(page.getByText('1 card added')).toBeVisible()
  await expect(page.getByText('Updated by Claude ·')).toBeVisible()

  await page.getByRole('button', { name: 'Show me' }).click()
  const card = page.getByRole('option', { name: /Cytoskeleton/ })
  await expect(card).toBeVisible()
  await expect(card.getByText('New from Claude')).toBeVisible()

  // Undo puts the map back the way it was, in the file too.
  await page.keyboard.press('ControlOrMeta+z')
  await expect(page.getByRole('option', { name: /Cytoskeleton/ })).toHaveCount(0)
  await expect
    .poll(async () => (await map.read()).children[0]?.children.map((c) => c.title), {
      timeout: 5000,
    })
    .toEqual(['Organelles', 'Membrane'])

  // And redo brings it back.
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await expect(page.getByText('Cytoskeleton').first()).toBeVisible()
})

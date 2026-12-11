import { test, expect } from './fixtures'

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="#0ea5e9"/></svg>`
const image = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`

test('notes show images, and video links as players that load only on play', async ({
  page,
  seedMap,
  externalRequests,
}) => {
  const map = await seedMap({
    title: 'Media',
    children: [
      {
        title: 'Lecture',
        note: `Slides:\n\n![Diagram](${image})\n\nhttps://www.youtube.com/watch?v=URUJD5NEXC8&t=90`,
      },
    ],
  })
  // Keep the test offline: answer the player's request locally.
  await page.route('https://www.youtube-nocookie.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<p>player</p>' })
  )
  await map.open(page)
  const card = page.getByRole('option', { name: /Lecture/ })
  await expect(card.getByRole('img', { name: 'Diagram' })).toBeVisible()
  const play = card.getByRole('button', { name: 'Play YouTube video' })
  await expect(play).toBeVisible()
  await expect(card.locator('iframe')).toHaveCount(0)
  expect(externalRequests).toEqual([])

  await play.click()
  const frame = card.locator('iframe')
  await expect(frame).toHaveAttribute(
    'src',
    'https://www.youtube-nocookie.com/embed/URUJD5NEXC8?autoplay=1&rel=0&start=90'
  )
  // The only request to another host is the one the user asked for.
  await expect.poll(() => externalRequests.length).toBeGreaterThan(0)
  expect(externalRequests.every((u) => u.startsWith('https://www.youtube-nocookie.com/'))).toBe(
    true
  )
  externalRequests.length = 0
})

test('the note editor embeds a video link and saves it', async ({ page, seedMap }) => {
  const map = await seedMap({ title: 'Editor', children: [{ title: 'Topic' }] })
  await map.open(page)
  await page.getByRole('option', { name: /Topic/ }).getByText('Click to add notes…').click()
  await page.getByRole('button', { name: 'Video', exact: true }).click()
  const url = page.getByPlaceholder(/YouTube, Vimeo/)
  await url.fill('not a video')
  await url.press('Enter')
  await expect(page.getByRole('alert')).toContainText('isn’t a video')
  await url.fill('https://youtu.be/dQw4w9WgXcQ')
  await url.press('Enter')
  await page.getByRole('button', { name: 'Save', exact: true }).click()

  await expect(page.getByRole('button', { name: 'Play YouTube video' })).toBeVisible()
  await expect
    .poll(async () => (await map.read()).children[0]?.note, { timeout: 5000 })
    .toContain('https://youtu.be/dQw4w9WgXcQ')
})

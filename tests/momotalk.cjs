const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const base = process.env.VIEWER_URL || 'http://127.0.0.1:48931/'

async function checkMomoTalk() {
  const browser = await chromium.launch({ headless: true })
  const errors = []
  const prepare = async (page) => {
    page.setDefaultTimeout(10000)
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('response', (response) => {
      if (response.status() >= 400) errors.push([response.status(), response.url()])
    })
    // In place of the user's own settings file.
    await page.route('**/settings', (route) =>
      route.fulfill({
        json: {
          username: '',
          volume: 0,
          effects: 0,
          voice: 0,
          language: 'off',
          speed: 0,
          reduce: true,
        },
      }),
    )
  }
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
    await prepare(page)
    // Older asset imports must work without running the importer again.
    await page.route('**/library.json', async (route) => {
      const response = await route.fetch()
      const data = await response.json()
      for (const ep of data) {
        if (ep.id.startsWith('r')) ep.category = 'Relationships'
        delete ep.kind
      }
      await route.fulfill({ response, json: data })
    })
    const chatReady = () => page.waitForSelector('#chat[aria-busy="false"]')
    const readerReady = () => page.waitForSelector('#reader:not([hidden]) #stage[aria-busy="false"]')
    const finishStory = async () => {
      await page.evaluate(() => {
        let beats = 0
        while (state.at < steps.length && beats++ < 2000) advance(options(steps[state.at].text)[0], true)
        if (state.at < steps.length) throw Error('Story did not end')
        finish()
      })
      await chatReady()
      assert.equal(await page.locator('#reader:visible').count(), 0)
      assert.equal(await page.locator('#modal:visible').count(), 0)
    }
    await page.goto(base)
    await page.waitForSelector('.ep')
    assert.equal(await page.locator('#tabs').getByText('Relationships', { exact: true }).count(), 0)
    assert.equal(await page.locator('#tabs button').last().textContent(), 'Custom')
    await page.locator('#tabs').getByText('MomoTalk', { exact: true }).click()
    await chatReady()
    const students = await page.evaluate(
      () => new Set(episodes.filter((e) => e.category === 'MomoTalk').map((e) => e.book)).size,
    )
    assert.equal(await page.locator('#books button').count(), students)
    assert.equal(await page.locator('#books .student').count(), students)
    await page.locator('#books').getByRole('button', { name: 'Airi', exact: true }).click()
    await chatReady()
    assert.equal(await page.locator('#showMessages').getAttribute('aria-selected'), 'true')
    assert.equal(await page.locator('#reply button').count(), 2)
    await page.locator('#reply button').nth(1).click()
    assert.match(await page.textContent('#messages'), /Perhaps if I live to see tomorrow/)
    assert.equal(await page.locator('.invite').count(), 1)
    assert.equal(await page.locator('.invite').getAttribute('data-story-id'), 'r230002')
    assert.equal(await page.locator('#reply button').count(), 0)
    assert.doesNotMatch(await page.textContent('#messages'), /Did you like the cupcake/)
    assert.match(await page.textContent('#reply'), /Read the relationship story/)

    await page.locator('.invite').click()
    await readerReady()
    assert.equal(await page.textContent('#exit'), '‹ MomoTalk')
    await page.evaluate(async () => {
      for (let i = 0; i < 4; i++) advance(options(steps[state.at].text)[0], true)
      await render()
    })
    await readerReady()
    const position = await page.evaluate(() => state.at)
    const line = await page.textContent('#line')
    await page.click('#exit')
    await chatReady()
    assert.equal(await page.locator('#reply button').count(), 0)
    assert.doesNotMatch(await page.textContent('#messages'), /Did you like the cupcake/)
    assert.deepEqual(await page.evaluate(() => read('t23000', [])), [1])
    await page.locator('.invite').click()
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    await readerReady()
    assert.equal(await page.evaluate(() => state.at), position)
    await page.click('#exit')
    await chatReady()

    // Resume must restore the conversation that launched the unfinished story.
    await page.locator('#books').getByRole('button', { name: 'Hina', exact: true }).click()
    await chatReady()
    await page.reload()
    await chatReady()
    await page.click('#resume')
    await readerReady()
    assert.equal(await page.evaluate(() => current.id), 'r230002')
    assert.equal(await page.textContent('#line'), line)
    await finishStory()
    assert.equal(await page.textContent('#contact'), 'Airi')
    assert.equal(await page.evaluate(() => read('last', '')), 't23000')
    assert.equal(await page.evaluate(() => read('r230002', {}).done), true)
    assert.match(await page.textContent('#messages'), /Did you like the cupcake today/)
    assert.equal(await page.locator('#reply button').count(), 2)
    assert.match(await page.locator('.invite').textContent(), /Replay/)

    await page.click('#showStories')
    const storyCount = await page.evaluate(
      () => episodes.filter((ep) => isRelationship(ep) && ep.book === 'Airi').length,
    )
    assert.equal(await page.locator('.story-entry').count(), storyCount)
    assert.equal(await page.locator('.story-entry[data-story-id="r230002"] em').textContent(), '✓')
    // Replaying and leaving a completed story must not lock later messages again.
    await page.click('.story-entry[data-story-id="r230002"]')
    await readerReady()
    await page.click('#exit')
    await chatReady()
    assert.equal(await page.locator('#showStories').getAttribute('aria-selected'), 'true')
    assert.equal(await page.evaluate(() => read('r230002', {}).done), true)
    await page.click('#showMessages')
    assert.match(await page.textContent('#messages'), /Did you like the cupcake today/)
    await page.click('#showStories')
    await page.click('.story-entry[data-story-id="r230003"]')
    await readerReady()
    await finishStory()
    assert.equal(await page.locator('#showStories').getAttribute('aria-selected'), 'true')
    assert.equal(await page.locator('.story-entry[data-story-id="r230003"] em').textContent(), '✓')
    await page.fill('#query', 'Dessert Over Lunch')
    await chatReady()
    assert.equal(await page.locator('#showStories').getAttribute('aria-selected'), 'true')
    assert.equal(await page.locator('.story-entry').count(), 1)
    assert.equal(await page.locator('.story-entry').getAttribute('data-story-id'), 'r230002')

    // Keep old reply choices, even if they extend beyond the first unread story.
    await page.evaluate(() => {
      localStorage.clear()
      save('shelf', { category: 'Relationships', book: 'Airi', chapter: 'Relationship Stories' })
      save('t23000', [0, 1])
    })
    await page.reload()
    await chatReady()
    assert.equal(await page.locator('#tabs .selected').textContent(), 'MomoTalk')
    assert.equal(await page.locator('#showStories').getAttribute('aria-selected'), 'true')
    await page.click('#showMessages')
    assert.doesNotMatch(await page.textContent('#messages'), /Did you like the cupcake/)
    assert.equal(await page.locator('.invite').count(), 1)
    await page.locator('.invite').click()
    await readerReady()
    await finishStory()
    assert.match(await page.textContent('#messages'), /It was super delicious!/)
    assert.deepEqual(await page.evaluate(() => read('t23000', [])), [0, 1])
    assert.equal(await page.locator('#reply button').count(), 2)
    for (let i = 0; i < 3; i++) await page.locator('#reply button').first().click()
    assert.equal(await page.locator('.invite').count(), 2)
    assert.equal(await page.locator('.invite').last().getAttribute('data-story-id'), 'r230003')
    assert.equal(await page.locator('#reply button').count(), 0)
    await page.click('#restartChat')
    assert.deepEqual(await page.evaluate(() => read('t23000', [])), [])
    assert.equal(await page.evaluate(() => read('r230002', {}).done), true)
    assert.equal(await page.locator('#reply button').count(), 2)
    await page.setViewportSize({ width: 480, height: 800 })
    await page.click('#showStories')
    assert.equal(await page.locator('.story-entry:visible').count(), storyCount)
    if (process.env.MOMOTALK_CAPTURE) await page.screenshot({ path: process.env.MOMOTALK_CAPTURE })

    // New imports identify chats and stories explicitly within the same category.
    const modern = await browser.newPage()
    await prepare(modern)
    await modern.route('**/library.json', async (route) => {
      const response = await route.fetch()
      const data = await response.json()
      for (const ep of data) {
        if (ep.id.startsWith('r') || ep.id.startsWith('t')) {
          ep.category = 'MomoTalk'
          ep.kind = ep.id.startsWith('t') ? 'chat' : 'relationship'
        }
      }
      await route.fulfill({ response, json: data })
    })
    await modern.goto(base)
    await modern.waitForSelector('.ep')
    await modern.locator('#tabs').getByText('MomoTalk', { exact: true }).click()
    await modern.waitForSelector('#chat[aria-busy="false"]')
    assert.equal(await modern.locator('#books button').count(), students)
    await modern.click('#showStories')
    assert.equal(await modern.locator('.story-entry').count(), storyCount)
    assert.deepEqual(errors, [])
    console.log(
      'Merged MomoTalk, invitation gating, completion, replay, resume, search, legacy saves and both library formats passed',
    )
  } finally {
    await browser.close()
  }
}
checkMomoTalk().catch((error) => {
  console.error(error)
  process.exitCode = 1
})

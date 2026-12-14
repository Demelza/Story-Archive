const { chromium } = require('playwright')
const assert = require('node:assert/strict')

async function sprites() {
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.setDefaultTimeout(20000)
    await page.goto('http://127.0.0.1:48931/')
    await page.waitForSelector('.ep')
    const checked = await page.evaluate(async () => {
      prefs.speed = 0
      prefs.language = 'off'
      prefs.volume = 0
      prefs.effects = 0
      settings()
      save('prefs', prefs)
      const chapter = episodes.filter(
        (e) => e.book === '2. Clockwork Flower Pavane' && e.chapter.startsWith('Chapter 1'),
      )
      let beats = 0
      for (const ep of chapter) {
        await openStory(ep)
        while (state.at < steps.length) {
          const momoi = Object.values(state.cast).filter((a) => a.model === 'momoi_spr')
          if (momoi.length > 1) throw Error(ep.id + ' duplicated Momoi at beat ' + state.at)
          beats++
          advance(options(steps[state.at].text)[0], true)
        }
      }
      await openStory(byId.get('m21010'))
      while (state.at < steps.length && !steps[state.at].text?.startsWith("I'm just happy is all."))
        advance(options(steps[state.at].text)[0], true)
      if (state.cast[3]?.position !== 1 || state.cast[3]?.face !== '03')
        throw Error('Momoi must keep her expression and move to the left')
      await render()
      return { episodes: chapter.length, beats }
    })
    assert.equal(checked.episodes, 20)
    await page.waitForFunction(
      () =>
        document.querySelectorAll('#cast img').length === 2 &&
        [...document.querySelectorAll('#cast img')].every(
          (img) => img.complete && img.naturalHeight === 1248,
        ),
    )
    let momoi = page.locator('#cast img[data-model="momoi_spr"]')
    assert.equal(await momoi.count(), 1)
    assert.equal(await momoi.evaluate((img) => img.style.left), '21.6%')
    assert.equal(await momoi.evaluate((img) => img.classList.contains('dim')), false)
    await page.click('#back')
    await page.waitForSelector('#stage[aria-busy="false"]')
    await page.keyboard.press('ArrowRight')
    await page.waitForSelector('#stage[aria-busy="false"]')
    assert.equal(await page.evaluate(() => state.cast[3].position), 1)
    await page.click('#exit')
    await page.reload()
    await page.click('#resume')
    await page.waitForSelector('#stage[aria-busy="false"]')
    await page.waitForFunction(() => state?.cast[3]?.position === 1)
    await page.waitForFunction(
      () => document.querySelectorAll('#cast img[data-model="momoi_spr"]').length === 1,
    )
    assert.match(await page.textContent('#line'), /^I'm just happy is all\./)
    await page.setViewportSize({ width: 3840, height: 2160 })
    await page.waitForFunction(() =>
      [...document.querySelectorAll('#cast img')].every(
        (img) => img.complete && img.naturalHeight === 2496,
      ),
    )
    if (process.env.VIEWER_SPRITE_CAPTURE)
      await page.screenshot({ path: process.env.VIEWER_SPRITE_CAPTURE })
    const rules = await page.evaluate(() => {
      state = initial()
      cue({ slot: 3, model: 'momoi_spr', face: '01' })
      cue({ slot: 3, action: 'm3' })
      const samePosition = !!state.cast[3]
      cue({ slot: 3, action: 'm1' })
      cue({ slot: 3, face: '03', model: 'momoi_spr' })
      const persistentPosition = state.cast[3].position === 1
      cue({ slot: 1, model: 'momoi_spr', face: '01' })
      const independentActors = Object.keys(state.cast).length === 2
      cue({ slot: 3, model: 'yuuka_spr', face: '01' })
      const replacementPosition = state.cast[3].position === 3
      cue({ slot: 3, action: 'hide' })
      const hidden = !state.cast[3]
      return { samePosition, persistentPosition, independentActors, replacementPosition, hidden }
    })
    assert.ok(Object.values(rules).every(Boolean), JSON.stringify(rules))
    const retina = await browser.newPage({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 2,
    })
    await retina.goto('http://127.0.0.1:48931/')
    await retina.waitForSelector('.ep')
    await retina.evaluate(async () => {
      prefs.speed = 0
      await openStory(byId.get('m21010'))
      while (!Object.values(state.cast).some((a) => a.model === 'momoi_spr'))
        advance(options(steps[state.at].text)[0], true)
      await render()
    })
    await retina.waitForFunction(
      () => document.querySelector('#cast img[data-model="momoi_spr"]')?.naturalHeight === 2496,
      null,
      { timeout: 20000 },
    )
    assert.deepEqual(errors, [])
    console.log(
      `Checked ${checked.episodes} Pavane episodes (${checked.beats} beats), movement, back/resume, 4K and high-DPI portraits.`,
    )
  } finally {
    await browser.close()
  }
}
sprites().catch((error) => {
  console.error(error)
  process.exitCode = 1
})

const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const base = process.env.VIEWER_URL || 'http://127.0.0.1:48931/'

async function check() {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 620 } })
    page.setDefaultTimeout(15000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('response', (r) => {
      if (r.status() >= 400) errors.push([r.status(), r.url()])
    })
    await page.goto(base)
    await page.waitForSelector('.ep')
    await page.evaluate(() => {
      Object.assign(prefs, { speed: 0, volume: 0, effects: 0.01, language: 'off' })
      settings()
    })
    const ready = () => page.waitForSelector('#stage[aria-busy="false"]')
    const key = async (name) => {
      await page.keyboard.press(name)
      await ready()
    }
    const jump = async (id) => {
      await page.evaluate(async (id) => {
        await openStory(byId.get(id))
        if (battleAt < 0) throw Error('Missing battle for ' + id)
        while (state.at < battleAt) advance(options(steps[state.at].text)[0], true)
        await render()
      }, id)
      await page.waitForSelector('#battle:visible')
      assert.equal(await page.locator('#cast img, #dialogue:visible, #choices:visible').count(), 0)
    }
    await jump('m11020')
    assert.match(await page.textContent('#battleText'), /Kata-Kata Helmet Gang/)
    assert.equal(await page.locator('#battleResult img').count(), 0)
    assert.match(await page.evaluate(() => fx.src), /se_mgshot_01.wav/)
    // The result and the post-battle scene should both play without a click.
    await key('h')
    assert.equal(await page.isVisible('#controls'), false)
    await page.waitForSelector('#battleResult img[alt="Victory"]')
    assert.equal(await page.evaluate(() => bgm.dataset.track), 'theme_23.ogg')
    await page.waitForSelector('#battle[hidden]', { state: 'attached' })
    await page.waitForSelector('#dialogue:visible')
    const after = await page.textContent('#line')
    assert.match(after, /Helmet Gang/)
    await key('ArrowLeft') // The script holds the city background before Ayane speaks.
    await key('ArrowLeft')
    assert.equal(await page.isVisible('#battleResult img'), true)
    await key('ArrowLeft')
    assert.equal(await page.isVisible('#battleResult img'), false)
    await key('ArrowLeft')
    assert.equal(await page.isVisible('#battle'), false)
    await page.evaluate(async () => {
      // Simulate a save made before interludes were inserted.
      save(current.id, { at: battleAt + 2, answers: read(current.id).answers })
      await openStory(current, true)
    })
    assert.equal(await page.textContent('#line'), after)
    await jump('m22180')
    await key('Space')
    assert.equal(await page.getAttribute('#battleResult img', 'alt'), 'Defeat')
    assert.equal(await page.evaluate(() => bgm.dataset.track), 'theme_27.ogg')
    await key('Space')
    assert.equal(await page.isVisible('#battle'), false)
    await jump('m63030')
    assert.equal(await page.evaluate(() => state.at), 0)
    await page.keyboard.press('Escape')
    await page.waitForSelector('#library:visible')
    assert.ok(await page.evaluate(() => bgm.paused && fx.paused))
    await jump('e820-345')
    await key('Space')
    await page.keyboard.press('Space')
    await page.waitForSelector('#modal[open]')
    assert.equal(await page.evaluate(() => read(current.id).done), true)
    assert.equal(await page.evaluate(() => byId.get('e820-346').battle), undefined)
    assert.equal(await page.evaluate(() => byId.get('e820-349').battle), undefined)
    assert.deepEqual(errors, [])
    console.log('Timed battle results, music, forced defeat, back, old saves and event endings passed')
  } finally {
    await browser.close()
  }
}

check().catch((error) => {
  console.error(error)
  process.exitCode = 1
})

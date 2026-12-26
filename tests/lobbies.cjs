const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const base = process.env.VIEWER_URL || 'http://127.0.0.1:48931/'

async function check() {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
  try {
    const page = await browser.newPage({ viewport: { width: 960, height: 540 } })
    page.setDefaultTimeout(15000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('response', (r) => {
      if (r.status() >= 400) errors.push([r.status(), r.url()])
    })
    const ready = () => page.waitForSelector('#reader:not([hidden]) #stage[aria-busy="false"]')
    const press = async (key) => {
      await page.keyboard.press(key)
      await ready()
    }
    await page.goto(base)
    await page.waitForSelector('.ep')
    await page.evaluate(() => {
      Object.assign(prefs, { speed: 0, voice: 0, volume: 0, effects: 0, language: 'jp' })
      settings()
    })
    await page.locator('#books button').filter({ hasText: 'Odyssey' }).click()
    assert.ok((await page.locator('.ep').count()) >= 14)
    for (let i = 9; i <= 14; i++) {
      await page.locator('.ep').nth(i - 1).click()
      await ready()
      assert.equal(await page.evaluate(() => current.id), 'm221' + String(i * 10).padStart(3, '0'))
      assert.ok(await page.evaluate(() => steps.some((s) => s.text)))
      assert.equal(await page.isVisible('#lobby'), false)
      await page.click('#exit')
    }

    // Follow Aru's chat up to the invitation that contains the lobby.
    await page.evaluate(async () => {
      for (const id of ['r100002', 'r100003', 'r100005']) save(id, { done: true })
      save('t10000', Array(30).fill(0))
      await select(byId.get('t10000'))
    })
    await page.click('.invite[data-story-id="r100006"]')
    await ready()
    const jumpToLobby = async () => {
      while (!state.lobby && state.at < steps.length) advance(options(steps[state.at].text)[0], true)
      if (!state.lobby) throw Error('Missing lobby cue')
      await render()
    }
    await page.evaluate(jumpToLobby)
    await page.waitForSelector('#lobby:visible')
    assert.equal(await page.evaluate(() => state.lobby.animation), 'Idle_01')
    await press('Space')
    await page.waitForFunction(() => voice.src.includes('/jp/') && voice.readyState >= 2)
    assert.match(await page.textContent('#line'), /Problem Solver/)
    await press('Space')
    const first = await page.screenshot()
    await page.waitForTimeout(600)
    assert.ok(!first.equals(await page.screenshot()), 'Expected visible animation')
    assert.equal(await page.evaluate(() => state.lobby.animation), 'Talk_01_M')
    await page.evaluate(() => (prefs.language = 'kr'))
    await press('Space')
    await page.waitForFunction(() => voice.src.includes('/kr/') && voice.readyState >= 2)
    assert.equal(await page.evaluate(() => state.lobby.caption), 1)
    await press('ArrowLeft')
    assert.equal(await page.evaluate(() => state.lobby.caption), 0)
    await page.click('#exit')
    await page.waitForSelector('#chat[aria-busy="false"]')
    assert.equal(await page.isVisible('#lobby'), false)
    await page.click('#resume')
    await ready()
    assert.equal(await page.evaluate(() => state.lobby.animation), 'Talk_01_M')
    await page.waitForSelector('#lobby:visible')
    await page.click('#reader .settings')
    await page.check('#reduce')
    await page.click('#close')
    await ready()
    assert.equal(await page.isVisible('#lobby'), false)
    assert.match(await page.getAttribute('#background', 'style'), /aru_home.webp/)
    await page.evaluate(() => {
      while (state.at < steps.length) advance(options(steps[state.at].text)[0], true)
      finish()
    })
    await page.waitForSelector('#chat[aria-busy="false"]')
    assert.equal(await page.evaluate(() => read('r100006').done), true)

    // On a device without WebGL, the same story must still be readable.
    await page.addInitScript(() => {
      HTMLCanvasElement.prototype.getContext = () => null
    })
    await page.reload()
    await page.waitForFunction(() => byId.has('r100006'))
    await page.evaluate(async () => {
      prefs.reduce = false
      await openStory(byId.get('r100006'))
    })
    await page.evaluate(jumpToLobby)
    await press('Space')
    assert.equal(await page.isVisible('#lobby'), false)
    assert.match(await page.getAttribute('#background', 'style'), /aru_home.webp/)
    assert.match(await page.textContent('#line'), /Problem Solver/)
    assert.deepEqual(errors, [])
    console.log('Odyssey 9–14, MomoTalk lobby, voices, navigation and reduced motion passed')
  } finally {
    await browser.close()
  }
}

check().catch((error) => {
  console.error(error)
  process.exitCode = 1
})

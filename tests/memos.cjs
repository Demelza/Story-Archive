const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const base = process.env.VIEWER_URL || 'http://127.0.0.1:48931/'

async function check() {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 680 } })
    page.setDefaultTimeout(15000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('response', (r) => {
      if (r.status() >= 400) errors.push([r.status(), r.url()])
    })
    await page.goto(base)
    await page.waitForSelector('.ep')
    await page.evaluate(() => {
      Object.assign(prefs, { voice: 0, volume: 0, language: 'jp' })
      settings()
      window.played = new Set()
      const apply = spine.Animation.prototype.apply
      spine.Animation.prototype.apply = function (...args) {
        window.played.add(this.name)
        return apply.apply(this, args)
      }
      const set = spine.AnimationState.prototype.setAnimation
      spine.AnimationState.prototype.setAnimation = function (track, name, ...args) {
        window.played.add(name)
        return set.call(this, track, name, ...args)
      }
      window.heard = []
      const start = HTMLMediaElement.prototype.play
      HTMLMediaElement.prototype.play = function () {
        window.heard.push(this)
        return start.call(this)
      }
    })
    const labels = await page.locator('#tabs button').allTextContents()
    const i = labels.indexOf('MomoTalk')
    assert.deepEqual(labels.slice(i, i + 3), ['MomoTalk', 'MemoLobbies', 'Extras'])
    const headerHeights = async () => {
      const heights = []
      for (const [width, height] of [[390, 844], [844, 390], [1100, 680]]) {
        await page.setViewportSize({ width, height })
        heights.push((await page.locator('#library header').boundingBox()).height)
      }
      return heights
    }
    const storyHeights = await headerHeights()
    await page.getByText('MemoLobbies', { exact: true }).click()
    await page.waitForSelector('.memo-card:visible')
    assert.deepEqual(await headerHeights(), storyHeights)
    assert.ok(await page.locator('.memo-card').first().evaluate((el) => el.clientHeight > 120))
    const entries = await page.evaluate(() => memoIndex)
    assert.ok(entries.length >= 275)
    assert.equal(await page.locator('.memo-card').count(), entries.length)
    const open = async (entry) => {
      await page.fill('#query', entry.name)
      await page.click('[data-model="' + entry.model + '"].memo-card')
      await page.waitForSelector('#stage.memo[aria-busy="false"] #live:visible')
      // The opening plays first. A click ends it, and does nothing else.
      await page.waitForFunction(() => [...window.played].some((name) => /^Start_Idle/i.test(name)))
      await page.mouse.click(550, 340)
      assert.ok(await page.evaluate(() => heard.every((a) => a === bgm || a.paused)))
      await page.evaluate(() => {
        window.played.clear()
        window.heard = []
      })
      assert.equal(await page.locator('#controls:visible, #progress:visible, #dialogue:visible').count(), 0)
      const rect = await page.locator('#stage').boundingBox()
      return (zone) => [
        rect.x + (zone.x / 2782 + 0.5) * rect.width,
        rect.y + (0.5 - (zone.y + 2) / 1565) * rect.height,
      ]
    }
    const drag = async ([x, y], track) => {
      await page.evaluate(() => window.played.clear())
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x - 48, y + 6, { steps: 4 })
      await page.waitForFunction((name) => window.played.has(name), track)
      await page.mouse.up()
    }
    const aru = entries.find((m) => m.name === 'Aru')
    const point = await open(aru)
    await page.mouse.click(...point({ x: 1250, y: 620 }))
    await drag(point(aru.zones.find((z) => z.kind === 'HairPatIK')), 'Pat_01_M')
    await page.waitForFunction(() => window.played.has('PatEnd_01_M'))
    assert.equal(await page.evaluate(() => heard.filter((a) => a.src.includes('/live/')).length), 0)
    assert.equal(await page.evaluate(() => window.played.has('Talk_01_M')), false)
    await page.mouse.click(...point(aru.zones.find((z) => z.kind === 'BodyTouch')))
    await page.waitForFunction(() => window.played.has('Talk_01_M') && heard.some((a) => a.src.includes('/live/jp_')))
    // Subtitles stay when the buttons are hidden. Only a click close to the buttons brings those back.
    const buttons = page.locator('#memoBar button:visible')
    const subtitles = page.locator('#captions p:visible')
    await subtitles.first().waitFor()
    assert.equal(await buttons.count(), 0)
    const corner = await page.locator('#memoHide').boundingBox()
    assert.ok(await subtitles.count())
    await page.mouse.click(550, 100)
    assert.equal(await buttons.count(), 0)
    await page.mouse.click(corner.x + corner.width / 2, corner.y + corner.height + 8)
    assert.equal(await buttons.count(), 3)
    await page.click('#memoHide')
    assert.equal(await buttons.count(), 0)
    await page.mouse.click(corner.x + corner.width / 2, corner.y + corner.height + 8)
    assert.equal(await buttons.count(), 3)
    await page.mouse.click(...point(aru.zones.find((z) => z.kind === 'BodyTouch')))
    await subtitles.first().waitFor()
    await page.click('#memoText')
    assert.equal(await subtitles.count(), 0)
    await page.click('#memoExit')
    await page.waitForSelector('#memo:visible')
    // The next lobby starts with hidden buttons and with subtitles again.
    await open(aru)
    assert.equal(await buttons.count(), 0)
    assert.equal(await page.getAttribute('#memoText', 'aria-pressed'), 'true')
    await page.keyboard.press('Escape')
    await page.waitForSelector('#memo:visible')
    assert.equal(await page.inputValue('#query'), aru.name)
    assert.equal(await page.evaluate(() => read('last', null)), null)
    assert.ok(await page.evaluate(() => bgm.paused && heard.every((a) => a.paused)))
    for (const [model, kind, track] of [
      ['ch0242_home', 'Pinch_L', 'Pinch_01_M'],
      ['ch0326_home', 'PinchIK', 'Pinch_01'],
      ['ch0310_home', 'HandFollowIK', 'HandFollow_01_M'],
      ['ch0347_home', 'TouchIK', 'Touch_01_M'],
    ]) {
      const entry = entries.find((m) => m.model === model)
      const toScreen = await open(entry)
      await drag(toScreen(entry.zones.find((z) => z.kind === kind)), track)
      await page.goBack()
      await page.waitForSelector('#memo:visible')
    }
    await page.getByText('Main Story', { exact: true }).first().click()
    await page.waitForSelector('.ep:visible')
    assert.deepEqual(errors, [])
    console.log('MemoLobbies gallery, voice, gestures, subtitles, buttons and exits passed')
  } finally {
    await browser.close()
  }
}

check().catch((error) => {
  console.error(error)
  process.exitCode = 1
})

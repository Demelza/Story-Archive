// Run against a full import. Exercise real shader compilation and draw calls
// so silently falling back to plain Spine cannot make this test pass.
const assert = require('node:assert/strict')
const { chromium } = require('playwright')
const base = process.env.VIEWER_URL || 'http://127.0.0.1:48931/'

async function check() {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
  try {
    const page = await browser.newPage({ viewport: { width: 640, height: 360 } })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (m) => {
      if (/MemoLobby .*unavailable|MemoLobby drawing failed|GL_INVALID|GL_OUT_OF_MEMORY/.test(m.text())) errors.push(m.text())
    })
    await page.addInitScript(() => {
      const gl = WebGL2RenderingContext.prototype
      const draw = gl.drawArrays, create = gl.createFramebuffer, remove = gl.deleteFramebuffer
      window.stats = { particles: 0, filters: 0, frames: 0 }
      gl.drawArrays = function (mode, start, count) {
        if (count === 3) stats.filters++
        if (count > 3) stats.particles++
        return draw.apply(this, arguments)
      }
      gl.createFramebuffer = function () {
        stats.frames++
        return create.call(this)
      }
      gl.deleteFramebuffer = function (resource) {
        stats.frames--
        return remove.call(this, resource)
      }
    })
    async function gallery() {
      await page.goto(base)
      await page.getByRole('button', { name: 'MemoLobbies', exact: true }).click()
      await page.waitForSelector('.memo-card')
    }
    async function open(model) {
      await page.locator('[data-model="' + model + '"]').evaluate((card) => card.click())
      await page.waitForSelector('#stage.memo[aria-busy="false"] #lobby:visible')
      assert.equal(await page.evaluate(() => $('background').style.backgroundImage), 'none')
    }
    const counts = () => page.evaluate(() => ({
      ...stats, error: document.getElementById('lobby').getContext('webgl2').getError(),
    }))
    async function exit() {
      await page.keyboard.press('Escape')
      await page.waitForSelector('#memo:visible')
      assert.equal((await counts()).frames, 0)
    }
    await gallery()
    // Keep an uncached request pending. No static frame should replace the
    // gallery, and cancelling must prevent late loading from opening it again.
    let unblock
    const pending = new Promise((resolve) => { unblock = resolve })
    await page.route('**/lobbies/akari_home.json', async (route) => {
      await pending
      await route.continue()
    }, { times: 1 })
    const card = page.locator('[data-model="akari_home"]')
    await card.evaluate((button) => button.click())
    await page.waitForSelector('[data-model="akari_home"][aria-busy="true"]')
    assert.equal(await page.isVisible('#reader'), false)
    await page.keyboard.press('Escape')
    unblock()
    await page.waitForFunction(() => !$('library').inert && !window.history.state?.memo)
    await open('wakamo_home')
    await page.waitForFunction(() => stats.particles && stats.filters && stats.frames)
    const first = await counts()
    assert.equal(first.error, 0)
    await page.setViewportSize({ width: 512, height: 320 })
    await page.waitForFunction(() => document.getElementById('lobby').width === 512)
    assert.ok((await counts()).filters > first.filters)
    await exit()

    const aquarium = page.waitForResponse('**/memo-fx/hoshino_home_background.skel')
    await page.locator('[data-model="hoshino_home"]').hover()
    assert.ok((await aquarium).ok())
    assert.equal(await page.isVisible('#reader'), false)
    await open('hoshino_home')
    await page.waitForFunction(() => bgm.src.endsWith('/music/theme_12.ogg') && !bgm.paused)
    assert.equal((await counts()).error, 0)
    await exit()
    assert.deepEqual(errors, [])

    // On the same canvas, the story plays its opening through the effects pipeline.
    const before = await counts()
    await page.evaluate(async () => {
      prefs.speed = 0
      await openStory(byId.get('r100006'))
      while (!state.lobby && state.at < steps.length) advance(options(steps[state.at].text)[0], true)
      await render()
    })
    await page.waitForSelector('#lobby:visible')
    const story = await counts()
    assert.ok(story.frames > 0 && story.filters > before.filters)
    assert.equal(story.error, 0)
    await page.keyboard.press('Space')
    await page.waitForFunction(() => state.lobby.caption === 0 && voice.src.includes('/jp/'))
    assert.ok((await counts()).filters > story.filters)

    // Libraries from before the effects import still support interactive replay.
    await page.route('**/memo-fx/index.json', (route) => route.fulfill({ json: {} }))
    await gallery()
    await open('aru_home')
    const legacy = await counts()
    assert.ok(legacy.frames > 0 && legacy.filters > 0)
    assert.equal(legacy.error, 0)
    await exit()
    assert.deepEqual(errors, [])
    console.log('MemoLobby particles, post-processing, resize, background, cleanup and old imports passed')
  } finally {
    await browser.close()
  }
}

check().catch((error) => {
  console.error(error)
  process.exitCode = 1
})

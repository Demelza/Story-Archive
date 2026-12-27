const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const base = process.env.VIEWER_URL || 'http://127.0.0.1:48931/'

async function test() {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 450 } })
    const errors = []
    page.on('pageerror', (err) => errors.push(err.stack))
    page.on('response', (r) => { if (r.status() >= 400) errors.push(r.url()) })
    page.on('console', (m) => {
      if (/unavailable|GL_INVALID|WebGL: INVALID|feedback loop/i.test(m.text())) errors.push(m.text())
    })
    await page.goto(base)
    await page.waitForSelector('.ep')
    await page.evaluate(async () => {
      prefs.speed = prefs.volume = 0
      prefs.language = 'off'
      settings()
      current = byId.get('m11010')
      $('reader').hidden = false
      $('library').hidden = true
      window.showGroup = async (group, index) => {
        scenery.clear()
        castView.clear()
        steps = await load('scenes/' + group)
        state = initial()
        history = []
        while (state.at < index) advance(options(steps[state.at]?.text)[0], true)
        if (state.at !== index) throw Error('Cannot reach ' + group + '/' + index)
        await render()
        stopTimer()
      }
    })
    const visit = async (group, index, label) => {
      await page.evaluate(([group, index]) => window.showGroup(group, index), [group, index])
      await page.waitForTimeout(200)
      if (process.env.VIEWER_CAPTURE) await page.screenshot({path: process.env.VIEWER_CAPTURE + label + '.png'})
      assert.deepEqual(errors, [])
    }
    await visit(10003030, 21, 'radio')
    assert.equal(await page.locator('#cast.airing img.radio').count(), 1)
    assert.equal(await page.isVisible('#weather'), true)
    await visit(1000303, 48, 'rain')
    assert.equal(await page.isVisible('#weather'), true)
    assert.equal(await page.locator('#cast.airing').count(), 0)
    const continuity = await page.evaluate(async () => {
      const actor = { slot: 3, model: 'arona_spr', face: '01' }
      steps = [
        { text: 'Call', weather: ['bg_rain_l'], cues: [actor, { slot: 3, action: 'sig' }] },
        { text: 'In person', cues: [actor] },
      ]
      state = initial()
      history = []
      advance(undefined, true)
      await render()
      const radio = !!document.querySelector('#cast.airing .radio')
      advance(undefined, true)
      await render()
      return { radio, cleared: $('weather').hidden && !document.querySelector('#cast .radio') }
    })
    assert.deepEqual(continuity, { radio: true, cleared: true })
    await visit(10000045, 1, 'shot')
    await visit(10000050, 69, 'zoom')
    const camera = await page.evaluate(() => {
      const bg = $('background')
      const movement = bg.getAnimations().find((a) => a.id === 'pan')
      movement.pause()
      const sample = (ms) => {
        movement.currentTime = ms
        return bg.getBoundingClientRect().toJSON()
      }
      return [sample(0), sample(500), sample(1000)]
    })
    assert.ok(camera[0].width < camera[1].width && camera[1].width < camera[2].width)
    assert.ok(camera[0].left > camera[1].left && camera[1].left > camera[2].left)
    await visit(10000010, 11, 'shake')
    assert.ok(await page.evaluate(() => $('background').getAnimations().some((a) => a.id === 'shake')))
    const count = await page.evaluate(async () => {
      const imported = await load('weather/index')
      const filters = ['gray', 'sepia_brown', 'night_vision'].flatMap((tone) =>
        ['shader_' + tone, 'shader_' + tone + '_bg'])
      const names = [...imported, ...filters]
      scenery.clear()
      castView.clear()
      steps = names.map((name) => ({
        text: name,
        ...(name.startsWith('bg_') || filters.includes(name) ? { weather: [name] } : { bursts: [{ effect: name }] }),
      }))
      state = initial()
      history = []
      for (const name of names) {
        advance(undefined, true)
        await render()
        if ($('weather').hidden) throw Error('Effect unavailable ' + name)
        await new Promise(requestAnimationFrame)
        const gl = $('weather').getContext('webgl2')
        if (gl.getError() !== gl.NO_ERROR) throw Error('GL error in ' + name)
        scenery.clear()
      }
      return names.length
    })
    assert.ok(count > 40)
    assert.deepEqual(errors, [])
    await page.evaluate(() => { prefs.reduce = true; settings() })
    await visit(10000050, 69, 'still')
    assert.equal(await page.evaluate(() => $('background').getAnimations().length), 0)
    await visit(1000303, 48, 'quiet')
    assert.equal(await page.isVisible('#weather'), false)
    await page.click('#exit')
    assert.equal(await page.evaluate(() => $('background').style.transform), '')
    await page.addInitScript(() => {
      const get = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        return type === 'webgl2' ? null : get.call(this, type, ...args)
      }
    })
    await page.reload()
    await page.waitForSelector('.ep')
    await page.evaluate(async () => {
      prefs.speed = 0
      await openStory(byId.get('m11010'))
      advance(undefined, true)
      await render()
    })
    assert.ok(await page.isVisible('#cast img.radio'))
    assert.equal(await page.isVisible('#weather'), false)
    assert.match(await page.textContent('#line'), /Good morning/)
    if (errors.at(-1)?.includes('WebGL 2 is required')) errors.pop()
    assert.deepEqual(errors, [])
    console.log('Verified camera, radio, reduced motion and ' + count + ' story effects')
  } finally {
    await browser.close()
  }
}
test().catch((e) => { console.error(e); process.exitCode = 1 })

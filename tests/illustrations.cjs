// Exercise real scene scripts and Spine tracks against a full import.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const base = process.env.VIEWER_URL || 'http://127.0.0.1:48931/'

async function test() {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
  try {
    const page = await browser.newPage({ viewport: { width: 640, height: 360 } })
    const errors = []
    page.on('pageerror', e => errors.push(e.stack))
    page.on('response', r => { if (r.status() >= 400) errors.push(r.url()) })
    page.on('console', m => {
      if (/drawing failed|unavailable|GL_INVALID|GL_OUT_OF_MEMORY|using the .*still/i.test(m.text())) errors.push(m.text())
    })
    await page.goto(base)
    await page.waitForSelector('.ep')
    await page.evaluate(() => {
      Object.assign(prefs, { speed: 0, volume: 0, effects: 0, voice: 0, language: 'off' })
      settings()
      $('reader').hidden = false
      $('library').hidden = true
      const apply = spine.Animation.prototype.apply
      spine.Animation.prototype.apply = function (sk, last, time, ...rest) {
        const sample = window.samples[this.name] ??= { first: time, frames: 0 }
        sample.last = time
        sample.frames++
        return apply.call(this, sk, last, time, ...rest)
      }
      window.visit = async (group, index) => {
        current = episodes.find(e => e.groups.includes(group))
        steps = await load('scenes/' + group)
        state = initial()
        history = []
        while (state.at < index) advance(options(steps[state.at]?.text)[0], true)
        window.samples = {}
        await render()
        stopTimer()
        const cue = state.illustration
        return { cue, visible: lobby.active, names: Object.keys(samples) }
      }
    })
    const models = new Set()
    let count = 0
    for (const file of fs.readdirSync('Assets/scenes')) {
      const source = fs.readFileSync('Assets/scenes/' + file, 'utf8')
      if (!source.includes('"illustration":')) continue
      const rows = JSON.parse(source)
      for (const [index, row] of rows.entries()) {
        if (!row.illustration) continue
        const model = row.bg.slice(0, -5)
        const scene = await page.evaluate(([g, i]) => visit(g, i), [parseInt(file), index])
        assert.deepEqual(errors, [])
        assert.ok(scene.visible, model)
        assert.equal(scene.cue.at, index, model)
        assert.equal(scene.cue.model, model)
        if (row.illustration !== 'Idle_01') assert.ok(scene.names.includes(row.illustration), JSON.stringify(scene))
        if (!models.has(model)) {
          const tracks = JSON.parse(fs.readFileSync('Assets/illustrations/' + model + '.json')).rigs[model].animations
          const intro = tracks.find(name => /^start_idle_0?1$/i.test(name))
          if (intro) assert.ok(scene.names.includes(intro), model)
          if (model.startsWith('sc200004_')) assert.ok(scene.names.includes('Idle_BG' + model.slice(-2)), model)
          await page.waitForFunction(() => Object.values(samples).some(s => s.last > s.first && s.frames > 1))
          if (process.env.VIEWER_CAPTURE) await page.screenshot({path: process.env.VIEWER_CAPTURE + model + '.png'})
          models.add(model)
        }
        count++
      }
    }
    assert.ok(models.size >= 18)
    console.log('Played ' + count + ' animation cues across ' + models.size + ' illustrations')
    await page.evaluate(() => visit(11020, 10))
    await page.keyboard.press('Space')
    await page.waitForFunction(() => !presenting && state.at === 13)
    assert.ok(await page.evaluate(() => samples.Start_Idle_01.last >= 2.5))
    await page.evaluate(() => visit(51245, 83))
    assert.ok(await page.evaluate(() => Math.abs(samples.Talk_03_M.first - 5 / 3) < 0.01))
    await page.keyboard.press('Space')
    await page.waitForFunction(() => !presenting && state.at === 85)
    assert.ok(await page.evaluate(() => samples.Talk_03_M.last >= 4.25))
    await page.keyboard.press('ArrowLeft')
    await page.waitForFunction(() => !presenting && state.at === 83)
    await page.evaluate(() => visit(63100, 440))
    assert.ok(await page.evaluate(() => samples.Talk_01_M.first === 2))
    await page.evaluate(async () => {
      await openStory(byId.get('m51240'))
      const target = steps.findIndex(s => s.illustration === 'Talk_03_M')
      while (state.at < target || !steps[state.at]?.speech) {
        if (state.at >= steps.length) throw Error('Missing voiced illustration')
        advance(options(steps[state.at].text)[0], true)
      }
      await render()
      await exit()
      await openStory(byId.get('m51240'), true)
    })
    assert.ok(await page.evaluate(() => lobby.active && state.illustration.animation === 'Talk_03_M' && steps[state.at].speech))
    await page.evaluate(async () => { prefs.reduce = true; await render() })
    assert.equal(await page.isVisible('#lobby'), false)
    assert.match(await page.getAttribute('#background', 'style'), /sc51000_02.webp/)
    await page.evaluate(async () => { prefs.reduce = false; await visit(51245, 179) })
    assert.equal(await page.isVisible('#lobby'), false)
    assert.deepEqual(errors, [])
    console.log('Opening timing, talk continuation, Back, resume, reduced motion and cleanup passed')
  } finally {
    await browser.close()
  }
}
test().catch(error => { console.error(error); process.exitCode = 1 })

const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const base = process.env.VIEWER_URL || 'http://127.0.0.1:48931/'

async function test() {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader'] })
  try {
    // These voiced scenes also run the Spine and particle renderer in software.
    const page = await browser.newPage({ viewport: { width: 640, height: 360 } })
    page.setDefaultTimeout(7500)
    const errors = []
    page.on('pageerror', (err) => errors.push(err.stack))
    page.on('response', (r) => { if (r.status() >= 400) errors.push(r.url()) })
    await page.goto(base)
    await page.waitForSelector('.ep')
    await page.evaluate(async () => {
      Object.assign(prefs, { speed: 0, volume: 0, language: 'both', effects: 0.1, voice: 0 })
      settings()
      current = byId.get('m11010')
      $('reader').hidden = false
      $('library').hidden = true
      window.plays = []
      const start = HTMLMediaElement.prototype.play
      HTMLMediaElement.prototype.play = function () {
        plays.push({ path: this.getAttribute('src'), volume: this.volume })
        return start.call(this)
      }
      window.show = async (rows, index = 0) => {
        steps = rows
        state = initial()
        history = []
        while (state.at < index && state.at < steps.length)
          advance(options(steps[state.at]?.text)[0], true)
        if (state.at >= steps.length) throw Error('Unreachable story cue')
        await render()
      }
      window.musicCue = async (group) => {
        const rows = await load('scenes/' + group)
        const cue = rows.find((s) => s.musicKorean)
        await show([{ ...cue, text: 'Music' }])
      }
      await musicCue(12195)
    })
    const language = async (value) => {
      await page.click('#reader .settings')
      await page.selectOption('#language', value)
      await page.click('#close')
    }
    const song = (name) => page.waitForFunction(
      (name) => bgm.src.endsWith(name) && bgm.readyState >= 2 && !bgm.paused, name)
    await song('targetforlove_short_en.ogg')
    await language('kr')
    await song('targetforlove_short_kr.ogg')
    await page.evaluate(() => musicCue(34230))
    await song('theme_136_song_kr.ogg')
    await language('off')
    await song('theme_136_song.ogg')
    await page.evaluate(async () => show(await load('scenes/51245'), 70))
    assert.ok(await page.evaluate(() => voice.paused && !speech.pending))
    await language('jp')
    // Both lines share a recording with the next caption. The 40 ms cue
    // expires during typing, and the name label has a zero-length cue.
    for (const [group, index, speed] of [[10052195, 285, 10], [51245, 96, 0]]) {
      await page.evaluate(async ([group, index, speed]) => {
        prefs.speed = speed
        auto = true
        const rows = await load('scenes/' + group)
        const line = $('line')
        let complete
        window.held = null
        const observer = new MutationObserver(() => {
          if (line.textContent === rows[index].text) complete = performance.now()
          else if (complete) {
            observer.disconnect()
            window.held = performance.now() - complete
          }
        })
        observer.observe(line, { childList: true })
        await show(rows, index)
      }, [group, index, speed])
      await page.waitForFunction(() => window.held !== null)
      const held = await page.evaluate(() => window.held)
      assert.ok(held >= 1400, `Auto held ${group}/${index} for only ${held} ms after typing`)
    }
    await page.evaluate(async () => {
      auto = false
      await show(await load('scenes/10052195'), 285)
    })
    await page.waitForTimeout(1600)
    assert.equal(await page.evaluate(() => state.at), 285, 'Manual mode should wait for input')
    await page.evaluate(async () => {
      auto = true
      await show(await load('scenes/51245'), 70)
    })
    await page.waitForFunction(() => voice.src.endsWith('jp_main_51000_004.ogg') && voice.readyState >= 2)
    assert.equal(await page.evaluate(() => state.at), 70)
    assert.equal(await page.evaluate(() => plays.filter(p => p.path.includes('51000_003')).length), 1)
    await page.evaluate(async () => {
      auto = false
      await show(await load('scenes/51245'), 83)
    })
    await page.waitForFunction(() => voice.src.endsWith('51000_006.ogg') && voice.currentTime > 0)
    await page.evaluate(() => advance())
    await page.waitForFunction(() => !presenting && state.at === 85)
    assert.equal(await page.evaluate(() => plays.filter(p => p.path.includes('51000_006')).length), 1)
    await page.evaluate(() => render())
    await page.waitForFunction(() => voice.readyState >= 2 && voice.currentTime >= 2.6)
    await language('kr')
    await page.evaluate(async () => show(await load('scenes/10052195'), 297))
    await page.waitForFunction(() => voice.src.endsWith('kr_main_90002000_012.ogg') && voice.currentTime >= 1.3)
    await page.evaluate(async () => {
      const row = (await load('scenes/10035130'))[19]
      plays.length = 0
      await show([{ sound: 'se_book_02.wav' }, { ...row, sound: 'se_radio_01.wav' }])
    })
    assert.deepEqual(await page.evaluate(() => plays.map(p => p.path).sort()),
      ['/effects/se_book_02.wav', '/effects/se_radio_01.wav', '/emotes/emote_respond.wav'])
    await page.evaluate(async () => {
      plays.length = 0
      await show([{ sound: 'se_book_02.wav', wait: 300 }, { text: 'After' }])
    })
    assert.equal(await page.evaluate(() => state.at), 0)
    await page.waitForFunction(() => state.at === 1 && !presenting)
    assert.deepEqual(await page.evaluate(() => plays), [{ path: '/effects/se_book_02.wav', volume: 0.1 }])
    await page.evaluate(async () => {
      await show(await load('scenes/51245'), 70)
      if (!speech.pending) throw Error('Expected a second voice cue')
      await exit()
    })
    assert.ok(await page.evaluate(() => !speech.pending && voice.paused && bgm.paused))
    assert.deepEqual(errors, [])
    console.log('Story voice timing, language variants, overlapping effects and cleanup passed.')
  } finally {
    await browser.close()
  }
}
test().catch((error) => { console.error(error); process.exitCode = 1 })

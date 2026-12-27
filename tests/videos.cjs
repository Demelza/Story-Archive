// Run from the project root against the same imported library as the server.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const base = process.env.VIEWER_URL || 'http://127.0.0.1:48931/'

async function check() {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 450 } })
    page.setDefaultTimeout(7500)
    const errors = []
    page.on('pageerror', (err) => errors.push(err.stack))
    await page.goto(base)
    await page.waitForSelector('.ep')
    await page.click('#books button')
    const episodes = await page.evaluate(() => {
      Object.assign(prefs, { speed: 0, volume: 0.01, effects: 0, language: 'off' })
      settings()
      const play = HTMLMediaElement.prototype.play
      HTMLMediaElement.prototype.play = function () {
        if (this instanceof HTMLAudioElement && this.src.includes('/video/')) window.track = this
        return play.call(this)
      }
      window.jump = async (id, video) => {
        await openStory(byId.get(id))
        const at = steps.findIndex((s) => s.video === video)
        while (state.at < at) advance(options(steps[state.at].text)[0], true)
        if (state.at !== at) throw Error('Missed video ' + video + ' in ' + id)
        await render()
      }
      return episodes
    })
    async function playing(id) {
      await page.waitForFunction((id) => {
        const film = $('film')
        const [picture, audio] = videos[id]
        return !film.hidden && film.src.endsWith(picture) && film.videoWidth && film.currentTime > 0.05 &&
          !film.paused && track.src.endsWith(audio) && !track.paused && track.currentTime > 0 &&
          Math.abs(film.currentTime - track.currentTime) < 0.3 && bgm.paused && $('dialogue').hidden
      }, id)
    }
    const seen = new Set()
    for (const ep of episodes) {
      for (const group of ep.groups) {
        const rows = JSON.parse(fs.readFileSync('Assets/scenes/' + group + '.json', 'utf8'))
        for (const { video } of rows) {
          if (!video) continue
          await page.evaluate(([ep, id]) => jump(ep, id), [ep.id, video])
          try {
            await playing(video)
          } catch (error) {
            console.error(ep.id, video, await page.evaluate(() => [
              $('filmStatus').textContent, $('film').readyState, $('film').error?.message, window.track?.error?.message,
            ]))
            throw error
          }
          seen.add(video)
        }
      }
    }
    assert.ok(seen.size >= 73)
    console.log('Started ' + seen.size + ' scripted story videos and matching audio tracks')

    // Let the reader preload the title from the preceding dialogue. A slow
    // soundtrack must hold the picture until both are ready.
    let release
    const pending = new Promise((resolve) => { release = resolve })
    await page.route('**/video/10000_title_sound.ogg', async (route) => {
      await pending
      await route.continue()
    })
    await page.evaluate(async () => {
      await openStory(byId.get('e801-2'))
      const at = steps.findIndex((s) => s.video)
      const before = steps.findLastIndex((s, i) => s.text && i < at)
      while (state.at < before) advance(options(steps[state.at].text)[0], true)
      await render()
    })
    await page.waitForFunction(() => $('film').hidden && $('film').readyState >= 1)
    await page.keyboard.press('Space')
    await page.waitForSelector('#film:visible')
    await page.waitForFunction(() => $('film').readyState >= 3)
    assert.ok(await page.evaluate(() => $('film').paused && $('film').currentTime === 0))
    release()
    await playing('10000')
    await page.click('#reader .settings')
    assert.ok(await page.evaluate(() => track.paused && $('film').paused))
    await page.fill('#volume', '0')
    assert.equal(await page.evaluate(() => track.volume), 0)
    await page.click('#close')
    await playing('10000')
    await page.keyboard.press('h')
    await page.evaluate(() => { $('film').currentTime = $('film').duration - 0.5 })
    await page.waitForSelector('#dialogue:visible')
    assert.match(await page.textContent('#line'), /Festivalgoers/)
    assert.ok(await page.evaluate(() => track.paused && $('film').hidden))
    await page.keyboard.press('ArrowLeft')
    await playing('10000')
    await page.keyboard.press('Space')
    await page.waitForSelector('#dialogue:visible')
    assert.match(await page.textContent('#line'), /Festivalgoers/)

    // Test a browser refusing autoplay, followed by user-initiated playback.
    await page.evaluate(async () => {
      $('film').play = function () {
        delete this.play
        return Promise.reject(new DOMException('Blocked', 'NotAllowedError'))
      }
      await jump('m13290', '11006')
    })
    await page.getByRole('button', { name: 'Play video' }).click()
    await playing('11006')
    await page.keyboard.press('Escape')
    await page.waitForSelector('#library:visible')
    assert.ok(await page.evaluate(() => track.paused && !$('film').hasAttribute('src')))
    await page.click('#resume')
    await playing('11006')
    await page.click('#film')
    await page.waitForSelector('#dialogue:visible')
    assert.match(await page.textContent('#line'), /Things Unknown/)

    const unavailable = await page.evaluate(() => videos['10044'][0])
    await page.route('**/video/' + unavailable, (route) => route.abort())
    await page.evaluate(() => jump('e846-731', '10044'))
    await page.waitForSelector('#filmStatus button.gold')
    await page.getByRole('button', { name: 'Skip', exact: true }).click()
    await page.waitForSelector('#modal[open]')
    assert.equal(await page.textContent('#modalTitle'), 'Episode complete')
    assert.deepEqual(errors, [])
    console.log('Movie completion, volume, pause, Back, skip, autoplay recovery and resume passed')
  } finally {
    await browser.close()
  }
}
check().catch((error) => { console.error(error); process.exitCode = 1 })

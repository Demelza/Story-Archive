const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const base = process.env.VIEWER_URL || 'http://127.0.0.1:48931/'

async function actors() {
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 960, height: 540 } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('response', (r) => {
      if (r.status() >= 400) errors.push(r.url())
    })
    await page.goto(base)
    await page.waitForSelector('.ep')
    await page.evaluate(async () => {
      prefs.speed = prefs.volume = 0
      prefs.language = 'off'
      settings()
      await openStory(byId.get('m11010'))
      advance(undefined, true)
      await render()
      for (const animation of $('cast').getAnimations({ subtree: true })) {
        animation.pause()
        animation.currentTime = 550
      }
    })
    const layer = page.locator('#cast .actor')
    assert.equal(await layer.locator('.emote').getAttribute('data-emote'), 'twinkle')
    assert.ok(await layer.evaluate((el) =>
      Number(getComputedStyle(el.querySelector('.emote')).zIndex) >
      Number(getComputedStyle(el.querySelector('img')).zIndex)))
    assert.match(await layer.evaluate((el) => el.sound.src), /emote_twinkle\.wav$/)
    assert.deepEqual(await layer.evaluate((el) =>
      el.getAnimations().map((a) => a.animationName || a.id).sort()), ['fade', 'sc-greeting'])
    if (process.env.VIEWER_CAPTURE) await page.screenshot({ path: process.env.VIEWER_CAPTURE })

    const result = await page.evaluate(async () => {
      castView.clear()
      prefs.effects = 0
      const pose = (face) => ({ slot: 3, model: 'momoi_spr', face })
      const action = (action, emote) => ({ slot: 3, action, emote })
      steps = [
        { text: 'Start', cues: [pose('01'), action('ar')] },
        { text: 'Move', cues: [pose('03'), action('m1'), action('jump'), action('em', 'exclaim')] },
        { text: 'Change', cues: [pose('04')] },
        { wait: 1500, cues: [action('falldownr')] },
        { text: 'After' },
        { text: 'Still', cues: [pose('01'), action('shake'), action('em', 'sweat')] },
      ]
      state = initial()
      history = []
      const step = async () => {
        advance(undefined, true)
        await render()
      }
      await step()
      const actor = $('cast').firstElementChild
      actor.getAnimations().find((a) => a.id === 'slide').finish()
      await step()
      const movement = actor.getAnimations().find((a) => a.id === 'slide')
      const mark = actor.querySelector('[data-emote="exclaim"] span')
      const jump = actor.getAnimations().find((a) => a.animationName === 'sc-jump')
      for (const a of actor.getAnimations({ subtree: true })) {
        a.pause()
        a.currentTime = 100
      }
      const x = (el) => el.getBoundingClientRect().left
      const gap = x(mark) - x(actor.firstElementChild)
      movement.currentTime = 350
      const drift = x(mark) - x(actor.firstElementChild) - gap
      await step()
      const same = actor === $('cast').firstElementChild && actor.contains(mark) &&
        actor.firstElementChild.dataset.face === '04' && actor.getAnimations().includes(jump)
      movement.finish()
      await step()
      const fall = actor.getAnimations().find((a) => a.animationName === 'sc-falldownr')
      stopTimer()
      fall.finish()
      await new Promise((resolve) => actor.addEventListener('animationend', resolve, { once: true }))
      await new Promise(requestAnimationFrame)
      return { drift, same, removed: !actor.isConnected, silent: !actor.sound, at: state.at }
    })
    assert.ok(Math.abs(result.drift) < 1)
    assert.ok(result.same && result.removed && result.silent)
    assert.equal(result.at, 3)
    await page.keyboard.press('Space')
    await page.waitForFunction(() => $('line').textContent === 'After')
    await page.keyboard.press('ArrowLeft')
    await page.waitForFunction(() => $('line').textContent === 'Change')
    await page.evaluate(async () => {
      prefs.reduce = true
      settings()
      while (state.at < 5) advance(undefined, true)
      await render()
    })
    assert.equal(await layer.locator('[data-emote="sweat"] span').first().isVisible(), true)
    assert.equal(await layer.evaluate((el) => el.getAnimations({ subtree: true }).length), 0)
    await page.click('#exit')
    assert.equal(await layer.count(), 0)
    assert.deepEqual(errors, [])
    console.log('Story emotes, sound, slides, jumps, falls, expression changes and reduced motion passed.')
  } finally {
    await browser.close()
  }
}

actors().catch((error) => {
  console.error(error)
  process.exitCode = 1
})

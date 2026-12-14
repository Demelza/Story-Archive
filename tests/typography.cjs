const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const base = process.env.VIEWER_URL || 'http://127.0.0.1:48931/'
const near = (actual, expected) =>
  assert.ok(Math.abs(actual - expected) < 0.15, `${actual} != ${expected}`)

async function typography() {
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
    page.setDefaultTimeout(15000)
    const errors = []
    const requested = new Set()
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('response', (response) => {
      if (response.status() >= 400) errors.push([response.status(), response.url()])
    })
    let releaseFonts
    const delayedFonts = new Promise((resolve) => {
      releaseFonts = resolve
    })
    await page.route('**/fonts/*.ttf', async (route) => {
      requested.add(route.request().url())
      await delayedFonts
      await route.continue()
    })
    await page.goto(base, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('.ep')
    await page.evaluate(() => {
      prefs.speed = 0
      prefs.language = 'off'
      prefs.volume = prefs.effects = 0
      prefs.reduce = true
      settings()
      window.openingFontStory = openStory(byId.get('r230002'))
    })
    await page.waitForSelector('#reader:not([hidden]) #stage[aria-busy="true"]')
    await page.waitForTimeout(200)
    assert.equal(await page.textContent('#line'), '')
    assert.equal(requested.size, 2, 'Both original font weights should preload')
    releaseFonts()
    await page.evaluate(() => window.openingFontStory)
    await page.evaluate(async () => {
      while (state.at < steps.length && !(steps[state.at].name && steps[state.at].club))
        advance(options(steps[state.at].text)[0], true)
      if (state.at >= steps.length) throw Error('Could not find a student name and club')
      await render()
    })
    await page.waitForSelector('#stage[aria-busy="false"]')
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('DOM.enable')
    await cdp.send('CSS.enable')
    const actualFonts = async (selector) => {
      const { root } = await cdp.send('DOM.getDocument')
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector })
      return (await cdp.send('CSS.getPlatformFontsForNode', { nodeId })).fonts
    }
    for (const selector of ['#line', '#speaker', '#club']) {
      const fonts = await actualFonts(selector)
      assert.ok(fonts.length > 0)
      assert.ok(
        fonts.every((font) => font.isCustomFont && font.familyName === 'Noto Sans'),
        JSON.stringify(fonts),
      )
      assert.ok(
        fonts.every((font) => /Bold/.test(font.postScriptName) === (selector !== '#line')),
        JSON.stringify(fonts),
      )
    }
    const metrics = () =>
      page.evaluate(() => {
        const line = getComputedStyle($('line'))
        const speaker = getComputedStyle($('speaker'))
        const club = getComputedStyle($('club'))
        return {
          height: $('stage').clientHeight,
          dialogue: parseFloat(line.fontSize),
          name: parseFloat(speaker.fontSize),
          club: parseFloat(club.fontSize),
          lineHeight: parseFloat(line.lineHeight),
          nameSpacing: parseFloat(speaker.letterSpacing),
        }
      })
    for (const viewport of [
      { width: 1920, height: 1080 },
      { width: 1280, height: 720 },
      { width: 800, height: 900 },
    ]) {
      await page.setViewportSize(viewport)
      const m = await metrics()
      const scale = m.height / 1440
      near(m.dialogue, 58 * scale)
      near(m.name, 86 * 0.9 * scale)
      near(m.club, 62 * 0.9 * scale)
      near(m.lineHeight, 90 * scale)
      near(m.nameSpacing, scale)
    }
    await page.setViewportSize({ width: 1920, height: 1080 })
    if (process.env.TYPOGRAPHY_CAPTURE) await page.screenshot({ path: process.env.TYPOGRAPHY_CAPTURE })

    // Long dialogue still fits, and its reduced font size scales with the stage.
    await page.evaluate(async () => {
      steps = [
        {
          text: 'A longer sentence that must remain readable inside the dialogue panel. '.repeat(9),
          name: 'Airi',
          club: 'After-School Sweets Club',
        },
      ]
      state = initial()
      history = []
      advance(undefined, true)
      await render()
    })
    const shrunk = await metrics()
    assert.ok(shrunk.dialogue < (58 * shrunk.height) / 1440)
    const fit = await page.evaluate(() => ({
      text: $('line').scrollHeight,
      limit: parseFloat(getComputedStyle($('line')).maxHeight),
      bottom: $('line').getBoundingClientRect().bottom,
      stageBottom: $('stage').getBoundingClientRect().bottom,
    }))
    assert.ok(fit.text <= fit.limit + 1 && fit.bottom < fit.stageBottom, JSON.stringify(fit))
    await page.setViewportSize({ width: 1280, height: 720 })
    const smaller = await metrics()
    near(smaller.dialogue, (shrunk.dialogue * smaller.height) / shrunk.height)
    await page.evaluate(async () => {
      steps = [{ text: '[s1] First reply\n[s2] Second reply' }]
      state = initial()
      history = []
      advance(undefined, true)
      await render()
    })
    const choices = await actualFonts('#choices button')
    assert.ok(
      choices.every(
        (font) =>
          font.isCustomFont && font.familyName === 'Noto Sans' && !/Bold/.test(font.postScriptName),
      ),
    )
    assert.deepEqual(errors, [])
    console.log(
      'Original font files, real regular/bold glyphs, delayed loading, game text metrics, resizing, choices and long dialogue passed',
    )
  } finally {
    await browser.close()
  }
}
typography().catch((error) => {
  console.error(error)
  process.exitCode = 1
})

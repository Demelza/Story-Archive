const { chromium } = require('playwright')
const assert = require('node:assert/strict')

async function timing() {
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
    page.setDefaultTimeout(20000)
    let release,
      requested = false
    let releaseCancelled,
      cancelling = false
    const slow = new Promise((resolve) => {
      release = resolve
    })
    const cancelled = new Promise((resolve) => {
      releaseCancelled = resolve
    })
    await page.route('**/pose/momoi_spr/03.webp?*', async (route) => {
      requested = true
      await slow
      await route.continue()
    })
    await page.route('**/pose/momoi_spr/04.webp?*', async (route) => {
      cancelling = true
      await cancelled
      await route.continue()
    })
    await page.goto('http://127.0.0.1:48931/')
    await page.waitForSelector('.ep')
    await page.evaluate(async () => {
      prefs.speed = 0
      prefs.language = 'off'
      prefs.volume = prefs.effects = 0
      settings()
      current = byId.get('m21010')
      $('reader').hidden = false
      $('library').hidden = true
      steps = [
        {
          text: 'Previous line.',
          speaker: 3,
          name: 'Momoi',
          cues: [{ slot: 3, model: 'momoi_spr', face: '01' }],
        },
        {
          text: 'New dialogue starts with the character movement.',
          speaker: 3,
          name: 'Momoi',
          cues: [
            { slot: 3, model: 'momoi_spr', face: '03' },
            { slot: 3, action: 'm1' },
            { slot: 3, action: 'hophop' },
          ],
        },
        {
          text: 'This pending line should be cancelled.',
          speaker: 3,
          cues: [{ slot: 3, model: 'momoi_spr', face: '04' }],
        },
      ]
      state = initial()
      history = []
      advance(undefined, true)
      await render()
      prefs.speed = 30
      window.observed = []
      $('cast').addEventListener('animationstart', (event) => {
        window.observed.push({ kind: 'motion', time: performance.now(), name: event.animationName })
      })
      new MutationObserver(() => {
        if ($('line').textContent.startsWith('N') && !window.observed.some((e) => e.kind === 'text')) {
          const img = $('cast').querySelector('[data-model="momoi_spr"]')
          window.observed.push({
            kind: 'text',
            time: performance.now(),
            ready: img.complete && img.naturalWidth > 0,
            face: img.dataset.face,
            left: img.style.left,
            motion: img.classList.contains('hophop'),
          })
        }
      }).observe($('line'), { childList: true, subtree: true, characterData: true })
    })
    for (let i = 0; i < 50 && !requested; i++) await page.waitForTimeout(20)
    assert.ok(requested, 'The next expression should preload while the previous line is displayed')
    await page.keyboard.press('Space')
    await page.waitForSelector('#stage[aria-busy="true"]')
    await page.waitForTimeout(400)
    assert.equal(await page.textContent('#line'), 'Previous line.')
    assert.equal(await page.locator('#cast img').getAttribute('data-face'), '01')
    assert.equal(await page.evaluate(() => window.observed.length), 0)
    for (let i = 0; i < 4; i++) await page.keyboard.press('Space')
    assert.equal(await page.evaluate(() => state.at), 1, 'Loading must not skip dialogue')
    release()
    await page.waitForSelector('#stage[aria-busy="false"]')
    await page.waitForFunction(() => window.observed.some((e) => e.kind === 'text'))
    const observations = await page.evaluate(() => window.observed)
    const text = observations.find((e) => e.kind === 'text')
    const motion = observations.find((e) => e.kind === 'motion')
    assert.ok(text.ready && text.face === '03' && text.motion, JSON.stringify(observations))
    assert.equal(text.left, '21.6%')
    assert.ok(motion && Math.abs(motion.time - text.time) < 100, JSON.stringify(observations))

    // Reveal the rest of the line, then start the next beat while its image is delayed.
    await page.keyboard.press('Space')
    await page.keyboard.press('Space')
    await page.waitForSelector('#stage[aria-busy="true"]')
    for (let i = 0; i < 50 && !cancelling; i++) await page.waitForTimeout(20)
    assert.ok(cancelling)
    await page.click('#exit')
    releaseCancelled()
    await page.waitForTimeout(500)
    assert.equal(await page.locator('#reader').isVisible(), false)
    assert.equal(await page.evaluate(() => presenting), false)

    for (const choice of [false, true, 'current']) {
      const ahead = await browser.newPage({ viewport: { width: 800, height: 450 } })
      ahead.setDefaultTimeout(20000)
      const faces = []
      ahead.on('request', (request) => {
        const face = request.url().match(/pose\/momoi_spr\/(\d+)\.webp/)
        if (face) faces.push(face[1])
      })
      await ahead.goto('http://127.0.0.1:48931/')
      await ahead.waitForSelector('.ep')
      await ahead.evaluate(async (choice) => {
        prefs.speed = 0
        prefs.language = 'off'
        prefs.volume = prefs.effects = 0
        settings()
        current = byId.get('m21010')
        $('reader').hidden = false
        $('library').hidden = true
        const line = (face) => ({
          text: 'Dialogue ' + face,
          cues: [{ slot: 3, model: 'momoi_spr', face }],
        })
        steps = [line('01'), line('03'), line('04'), line('05'), line('06')]
        if (choice) {
          steps[2] = { text: '[s1] First reply\n[s2] Second reply' }
          steps[3].branch = 1
          steps[4].branch = 2
        }
        if (choice === 'current') {
          steps = [
            { text: '[s1] First reply\n[s2] Second reply' },
            line('03'),
            line('04'),
            line('05'),
            line('06'),
          ]
          steps[1].branch = 1
          steps[2] = { branch: 2, video: '10000' }
        }
        state = initial()
        history = []
        advance(undefined, true)
        await render()
      }, choice)
      if (choice === 'current') {
        await ahead.waitForTimeout(100)
        assert.deepEqual(faces, [], 'A displayed choice must not preload a branch')
        await ahead.locator('#choices button').first().click()
        await ahead.waitForSelector('#stage[aria-busy="false"]')
        await ahead.waitForFunction(() => [...preloaded.keys()].some((url) => url.includes('/06.webp')))
        assert.ok(
          faces.includes('03') && faces.includes('05') && faces.includes('06') && !faces.includes('04'),
          faces.join(','),
        )
        await ahead.close()
        continue
      }
      await ahead.waitForFunction(
        (face) => [...preloaded.keys()].some((url) => url.includes('/' + face + '.webp')),
        choice ? '03' : '05',
      )
      await ahead.waitForTimeout(100)
      assert.ok(faces.includes('03'))
      if (choice) {
        assert.ok(
          !faces.includes('04') && !faces.includes('05') && !faces.includes('06'),
          faces.join(','),
        )
      } else {
        assert.ok(faces.includes('04') && faces.includes('05') && !faces.includes('06'), faces.join(','))
        await ahead.evaluate(async () => {
          stopPreloading()
          window.hops = 0
          $('cast').addEventListener('animationstart', () => window.hops++)
          const line = {
            text: 'Repeated movement.',
            cues: [
              { slot: 3, model: 'momoi_spr', face: '03' },
              { slot: 3, action: 'hophop' },
            ],
          }
          steps = [line, line]
          state = initial()
          history = []
          advance(undefined, true)
          await render()
        })
        await ahead.waitForFunction(() => window.hops === 1)
        await ahead.waitForTimeout(750)
        await ahead.keyboard.press('Space')
        await ahead.waitForFunction(() => window.hops === 2)
      }
      await ahead.close()
    }
    console.log(
      'Delayed portraits, movement/text synchronization, three-line preloading, choices, rapid clicks and cancellation passed.',
    )
  } finally {
    await browser.close()
  }
}
timing().catch((error) => {
  console.error(error)
  process.exitCode = 1
})

const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const base = process.env.VIEWER_URL || 'http://127.0.0.1:48931/'

async function smoke() {
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('response', (r) => {
      if (r.status() >= 400) errors.push([r.status(), r.url()])
    })
    page.on('request', (r) => {
      if (!r.url().startsWith(base)) errors.push(r.url())
    })
    page.setDefaultTimeout(5000)
    const ready = () => page.waitForSelector('#stage[aria-busy="false"]')
    await page.goto(base)
    await page.waitForSelector('.ep')
    const battleVideoBehavior = await page.evaluate(() => {
      const episode = episodes.find((item) => item.battle)
      if (!episode) return null
      const groups = Array.from({ length: (episode.battle.boundary ?? 0) + 1 }, () => [])
      const sequence = storySteps(groups, { battle: episode.battle, groups: groups.map((_, i) => i), id: episode.id })
      return {
        sceneGroups: sequence.filter((step) => step.reset).length,
        expectedSceneGroups: groups.length,
        battleSteps,
        fallback: sequence.filter((step) => step.battle).length,
      }
    })
    assert.ok(battleVideoBehavior)
    assert.deepEqual(
      battleVideoBehavior,
      {
        sceneGroups: battleVideoBehavior.expectedSceneGroups,
        expectedSceneGroups: battleVideoBehavior.expectedSceneGroups,
        battleSteps: 2,
        fallback: 2,
      },
    )
    assert.deepEqual(
      await page.evaluate(() => [
        bannerUrl('bg_view_schale'),
        bannerUrl('event_image_701.webp'),
        bannerUrl('covers/event_image_701.webp'),
      ]),
      ['/images/bg_view_schale.jpg', '/covers/event_image_701.webp', '/covers/event_image_701.webp'],
    )
    assert.equal(await page.locator('#tabs button').last().textContent(), 'Custom')
    assert.equal(await page.locator('#tabs').getByText('Special Operations', { exact: true }).count(), 0)
    assert.ok(
      await page.evaluate(() => {
        const volumes = episodes.filter((e) => /Decagrammaton|Lore Pursuit/.test(e.book))
        return volumes.length > 0 && volumes.every((e) => e.category === 'Main Story')
      }),
    )
    await page.locator('#tabs').getByText('Custom', { exact: true }).click()
    assert.equal(await page.textContent('#books'), 'No custom stories yet.')
    assert.equal(await page.locator('.ep:visible').count(), 0)
    await page.locator('#tabs').getByText('Main Story', { exact: true }).click()
    assert.deepEqual(await page.locator('#books .act-heading').allTextContents(), ['Act 1', 'Act 1.5', 'Act 2'])
    const act15Volumes = await page.locator('#books .act-heading').filter({ hasText: 'Act 1.5' }).evaluate((heading) => {
      let sibling = heading.nextElementSibling
      const titles = []
      while (sibling && !sibling.classList.contains('act-heading')) {
        if (sibling.classList.contains('book')) titles.push(sibling.querySelector('span').textContent.trim())
        sibling = sibling.nextElementSibling
      }
      return titles
    })
    const expectedAct15Volumes = await page.evaluate(() =>
      manualActs[0].entries.map((entry) => episodes.find((episode) => episode.bannerKey === entry.bannerKey)?.book),
    )
    assert.equal(act15Volumes.length, 5)
    assert.ok(expectedAct15Volumes.every((title, i) => title && act15Volumes[i].endsWith(title)))
    const act1Volumes = await page.locator('#books .act-heading').first().evaluate((heading) => {
      let sibling = heading.nextElementSibling
      const titles = []
      while (sibling && !sibling.classList.contains('act-heading')) {
        if (sibling.classList.contains('book')) titles.push(sibling.querySelector('span').textContent.trim())
        sibling = sibling.nextElementSibling
      }
      return titles.join('\n')
    })
    const fullyAssignedTitles = await page.evaluate(() =>
      ['act1-volume5', 'act1-volume6'].map(
        (key) => episodes.find((episode) => episode.bannerKey === key)?.book,
      ),
    )
    assert.ok(fullyAssignedTitles.every((title) => title && !act1Volumes.includes(title)))
    await page.locator('#books .act-heading').filter({ hasText: 'Act 1.5' }).evaluate((heading) => {
      heading.nextElementSibling.click()
    })
    assert.equal(await page.locator('#chapter option').count(), 1)
    assert.match(await page.locator('#chapter').inputValue(), /^Chapter 2(?:\s|$)/)
    const act1Volume4 = await page.evaluate(() => episodes.find((episode) => episode.bannerKey === 'act1-volume4')?.book)
    assert.ok(act1Volume4)
    await page.locator('#books .act-heading').first().evaluate((heading, title) => {
      let sibling = heading.nextElementSibling
      while (sibling && !sibling.classList.contains('act-heading')) {
        if (sibling.classList.contains('book') && sibling.textContent.includes(title)) {
          sibling.click()
          return
        }
        sibling = sibling.nextElementSibling
      }
    }, act1Volume4)
    assert.equal(await page.locator('#chapter option').evaluateAll((options) =>
      options.some((option) => /^Chapter 2(?:\s|$)/.test(option.value)),
    ), false)
    const exBook = await page.evaluate(() =>
      episodes.find((episode) => episode.bannerKey === 'special-operation-act1-volume1')?.book,
    )
    assert.ok(exBook)
    const act1Order = await page.locator('#books .act-heading').first().evaluate((heading) => {
      let sibling = heading.nextElementSibling
      const titles = []
      while (sibling && !sibling.classList.contains('act-heading')) {
        if (sibling.classList.contains('book')) titles.push(sibling.querySelector('span').textContent.trim())
        sibling = sibling.nextElementSibling
      }
      return titles
    })
    const act1Volume2 = await page.evaluate(() => episodes.find((episode) => episode.bannerKey === 'act1-volume2')?.book)
    assert.ok(act1Volume2)
    assert.ok(act1Order.findIndex((title) => title.includes(exBook)) === act1Order.findIndex((title) => title.includes(act1Volume2)) + 1)
    const act1ExEpisodeCount = await page.evaluate(() =>
      episodes.filter((episode) =>
        episode.bannerKey === 'special-operation-act1-volume1' &&
        episode.chapter.startsWith('Chapter 1') &&
        episode.episodeNumber >= 1 &&
        episode.episodeNumber <= 12,
      ).length,
    )
    assert.equal(act1ExEpisodeCount, 12)
    await page.locator('#books .act-heading').first().evaluate((heading, title) => {
      let sibling = heading.nextElementSibling
      while (sibling && !sibling.classList.contains('act-heading')) {
        if (sibling.classList.contains('book') && sibling.textContent.includes(title)) {
          sibling.click()
          return
        }
        sibling = sibling.nextElementSibling
      }
    }, exBook)
    const act1ExChapter1 = await page.locator('#chapter option').evaluateAll((options) =>
      options.find((option) => /^Chapter 1(?:\s|$)/.test(option.value))?.value,
    )
    assert.ok(act1ExChapter1)
    await page.selectOption('#chapter', act1ExChapter1)
    assert.equal(await page.locator('#episodes .ep').count(), 12)
    const act15ExBook = await page.evaluate(() =>
      episodes.find((episode) => episode.bannerKey === 'special-operation-act1-volume1')?.book,
    )
    await page.locator('#books .act-heading').filter({ hasText: 'Act 1.5' }).evaluate((heading, title) => {
      let sibling = heading.nextElementSibling
      while (sibling && !sibling.classList.contains('act-heading')) {
        if (sibling.classList.contains('book') && sibling.textContent.includes(title)) {
          sibling.click()
          return
        }
        sibling = sibling.nextElementSibling
      }
    }, act15ExBook)
    const act15ExChapter1 = await page.locator('#chapter option').evaluateAll((options) =>
      options.find((option) => /^Chapter 1(?:\s|$)/.test(option.value))?.value,
    )
    const expectedAct15ExCount = await page.evaluate(() =>
      episodes.filter((episode) =>
        episode.bannerKey === 'special-operation-act1-volume1' &&
        episode.chapter.startsWith('Chapter 1') &&
        episode.episodeNumber > 12,
      ).length,
    )
    assert.ok(act15ExChapter1)
    assert.ok(expectedAct15ExCount > 0)
    await page.selectOption('#chapter', act15ExChapter1)
    assert.equal(await page.locator('#episodes .ep').count(), expectedAct15ExCount)
    const expectedAct15EpisodeNumbers = await page.evaluate(() =>
      episodes
        .filter((episode) =>
          episode.bannerKey === 'special-operation-act1-volume1' &&
          episode.chapter.startsWith('Chapter 1') &&
          episode.episodeNumber > 12,
        )
        .map((episode) => String(episode.episodeNumber).padStart(2, '0')),
    )
    assert.deepEqual(await page.locator('#episodes .ep b').allTextContents(), expectedAct15EpisodeNumbers)
    assert.equal(expectedAct15EpisodeNumbers[0], '13')
    await page.locator('#books button').filter({ hasText: '1. Foreclosure Task Force' }).first().click()
    assert.deepEqual(
      await page.evaluate(() => [
        Object.hasOwn(art, 'act1-prologue'),
        Object.hasOwn(art, 'act2-prologue'),
      ]),
      [true, true],
    )
    assert.deepEqual(await page.locator('#books .act-heading').allTextContents(), ['Act 1', 'Act 1.5', 'Act 2'])
    assert.equal(
      await page.locator('#books .book > span').evaluateAll((titles) =>
        titles.some((title) => /^Act \d+ · /.test(title.textContent.trim())),
      ),
      false,
    )
    await page.locator('#books button').filter({ hasText: '1. Foreclosure Task Force' }).click()
    const chapterBanner = await page.evaluate(() => {
      const options = [...$('chapter').options]
      const chapter2 = options.find((option) => /^Chapter 2(?:\s|$)/.test(option.value))
      const chapter3 = options.find((option) => /^Chapter 3(?:\s|$)/.test(option.value))
      const volume1 = episodes.find((ep) => ep.book === '1. Foreclosure Task Force')
      if (!chapter2 || !chapter3 || volume1?.bannerKey !== 'act1-volume1') return null
      chapterArt[volume1.bannerKey] = { 2: ['bg_view_sky2', 'aris'] }
      $('chapter').value = chapter2.value
      $('chapter').dispatchEvent(new Event('change'))
      const override = $('banner').style.backgroundImage
      const overrideCharacter = $('lead').dataset.model
      $('chapter').value = chapter3.value
      $('chapter').dispatchEvent(new Event('change'))
      return [override, overrideCharacter, $('banner').style.backgroundImage, $('lead').dataset.model]
    })
    assert.ok(chapterBanner)
    assert.match(chapterBanner[0], /bg_view_sky2\.jpg/)
    assert.equal(chapterBanner[1], 'aris_spr')
    assert.match(chapterBanner[2], /bg_abydoscouncilroom\.jpg/)
    assert.equal(chapterBanner[3], 'shiroko_spr')
    await page.click('header .settings')
    const savedMenuMusicOff = page.waitForResponse(
      (response) => response.url() === base + 'settings' && response.request().method() === 'PUT',
    )
    await page.locator('#menuMusic').setChecked(false)
    await savedMenuMusicOff
    assert.equal(await page.evaluate(() => bgm.dataset.track), '')
    assert.equal((await (await page.request.get(base + 'settings')).json()).menuMusic, false)
    const savedMenuMusicOn = page.waitForResponse(
      (response) => response.url() === base + 'settings' && response.request().method() === 'PUT',
    )
    await page.locator('#menuMusic').setChecked(true)
    await savedMenuMusicOn
    assert.equal(await page.evaluate(() => bgm.dataset.track), 'theme_12.ogg')
    assert.equal((await (await page.request.get(base + 'settings')).json()).menuMusic, true)
    await page.selectOption('#speed', '0')
    await page.fill('#username', 'Test')
    await page.click('#close')
    await page.locator('.ep').first().click()
    await page.waitForSelector('#reader')
    await ready()
    await page.keyboard.press('Space')
    await ready()
    await page.waitForSelector('#cast img')
    await page.waitForFunction(() => document.querySelector('#cast img').naturalWidth > 0)
    assert.equal(await page.textContent('#speaker'), 'Arona')
    assert.equal(await page.textContent('#line'), 'Good morning, Sensei!')
    await page.waitForFunction(() => voice.readyState >= 2 && bgm.readyState >= 2)
    await page.keyboard.press('ArrowLeft')
    await ready()
    assert.match(await page.textContent('#line'), /Foreclosure/)
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Space')
      await ready()
    }
    await page.click('#choices button')
    await ready()
    const line = await page.textContent('#line')
    await page.click('#exit')
    await page.reload()
    await page.click('#resume')
    await page.waitForSelector('#reader')
    await ready()
    assert.equal(await page.textContent('#line'), line)
    await page.click('#log')
    await page.locator('.history').first().click()
    await ready()
    await page.click('#exit')
    await page.selectOption('#chapter', { index: 2 })
    assert.equal(await page.locator('.ep').count(), 43)
    for (const category of ['Events', 'Mini Stories', 'Group Stories']) {
      await page.locator('#tabs').getByText(category, { exact: true }).click()
      await page.locator('.ep').first().click()
      await page.waitForSelector('#reader')
      await ready()
      await page.click('#exit')
    }
    await page.locator('#tabs').getByText('MomoTalk').click()
    await page.locator('#reply button').first().click()
    await page.locator('.invite').first().click()
    if (await page.locator('#modal').isVisible()) await page.locator('#modal .gold').click()
    await page.waitForSelector('#reader')
    await ready()
    await page.click('#exit')
    await page.waitForSelector('#chat')
    await page.fill('#query', 'Strange Days for the Task Force')
    await page.waitForSelector('.ep')
    assert.equal(await page.locator('.ep').count(), 20)
    await page.evaluate(async () => {
      const ep = byId.get('r100006')
      await openStory(ep)
      while (state.at < steps.length && !state.bg.endsWith('.webp')) {
        const opt = options(steps[state.at].text)[0]
        advance(opt, true)
      }
      await render()
    })
    await page.waitForFunction(() => state.bg === 'aru_home.webp')
    await page.waitForTimeout(300)
    if (process.env.VIEWER_CAPTURE) await page.screenshot({ path: process.env.VIEWER_CAPTURE })
    await page.click('#exit')
    await page.evaluate(async () => {
      await openStory(byId.get('m10000'))
      while (state.at < steps.length && options(steps[state.at].text).length < 2) {
        advance(options(steps[state.at].text)[0], true)
      }
      await render()
    })
    await page.locator('#choices button').nth(1).click()
    await ready()
    assert.equal(await page.evaluate(() => state.branch), 2)
    await page.click('#exit')
    await page.evaluate(async () => {
      await openStory(byId.get('m11010'))
      for (let i = 0; state.at < steps.length && i < 500; i++)
        advance(options(steps[state.at].text)[0], true)
      finish()
    })
    await page.waitForSelector('#modal')
    await page.locator('#modal .gold').click()
    await page.waitForFunction(() => current.id === 'm11020')
    await page.click('#exit')
    const media = await page.request.get(base + 'video/10000_title_video_en.mp4', {
      headers: { Range: 'bytes=0-63' },
    })
    assert.equal(media.status(), 206)
    assert.equal((await media.body()).length, 64)
    assert.deepEqual(errors, [])
    console.log('Library, media, reader, choices, MomoTalk, saved position and next episode passed')
  } finally {
    await browser.close()
  }
}
smoke().catch((e) => {
  console.error(e)
  process.exitCode = 1
})

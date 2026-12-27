'use strict'
const $ = (id) => document.getElementById(id)
const load = async (path) => {
  const r = await fetch('/' + path + '.json')
  if (!r.ok) throw Error('Could not open ' + path)
  return r.json()
}
const read = (key, fallback) => JSON.parse(localStorage.getItem('archive.' + key) ?? 'null') ?? fallback
const save = (key, value) => localStorage.setItem('archive.' + key, JSON.stringify(value))
const storyFonts = Promise.allSettled([
  document.fonts.load('400 32px "Archive Story"'),
  document.fonts.load('700 32px "Archive Story"'),
])
const prefs = {
  username: '',
  volume: 0.22,
  effects: 0.32,
  voice: 0.8,
  menuMusic: true,
  language: 'jp',
  speed: 22,
  reduce: false,
}
// Settings are kept in UserAssets/settings.json. People may edit that file, so anything in it that makes no sense is
// left at its default.
const level = (v) => v >= 0 && v <= 1
const sensible = {
  username: (v) => v.length <= 24,
  volume: level,
  effects: level,
  voice: level,
  menuMusic: () => true,
  language: (v) => ['both', 'jp', 'kr', 'off'].includes(v),
  speed: (v) => [42, 22, 10, 0].includes(v),
  reduce: () => true,
}
function adopt(stored) {
  for (const key of Object.keys(prefs)) {
    let value = stored?.[key]
    // Earlier versions stored numbers as text.
    if (typeof prefs[key] === 'number' && typeof value === 'string' && value.trim()) value = Number(value)
    if (typeof value === typeof prefs[key] && sensible[key](value)) prefs[key] = value
  }
}
// Whatever is wrong with the settings, the library must still open.
async function loadPrefs() {
  try {
    const answer = await fetch('/settings')
    const missing = answer.status === 204
    if (answer.ok && !missing) return adopt(await answer.json())
    const kept = read('prefs', null)
    if (!kept) return
    // No file yet: take over what earlier versions kept in the browser, where "any" was only the default voice.
    if (missing && kept.language === 'both') delete kept.language
    adopt(kept)
    if (missing) await writePrefs()
  } catch (error) {
    console.warn('Settings could not be read', error)
  }
}
let writing = 0
async function writePrefs() {
  clearTimeout(writing)
  writing = 0
  const answer = await fetch('/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(prefs),
    keepalive: true,
  }).catch(() => null)
  // Other devices on the network keep settings of their own, in the browser.
  if (answer?.ok) localStorage.removeItem('archive.prefs')
  else save('prefs', prefs)
}
// Sliders change many times a second.
function savePrefs() {
  clearTimeout(writing)
  writing = setTimeout(writePrefs, 300)
}
window.addEventListener('pagehide', () => writing && writePrefs())
const named = (s) => (s || '').replace(/\[USERNAME\]\s*/gi, prefs.username ? prefs.username + ' ' : '')
const display = (s) => named(s).trim()
const element = (tag, text, cls) => {
  const el = document.createElement(tag)
  if (text) el.textContent = text
  if (cls) el.className = cls
  return el
}
const button = (text, action, cls) => {
  const b = element('button', text, cls)
  b.onclick = action
  return b
}
function image(path, cls, onError) {
  let img = element('img', '', cls)
  img.alt = ''
  if (onError) img.addEventListener('error', onError, { once: true })
  img.src = '/' + path
  return img
}
// Where the game's screen puts characters: their five places, and how far left of those they stand. In units of
// which the stage is 2960 wide.
const PLACES = [-925, -435, 0, 435, 925],
  ASIDE = -33,
  TALL = 1.11044, // The height of their pictures, in stages.
  CLOSER = 1.4
function portraitSource(model, face, height) {
  const pixels = height * (window.devicePixelRatio || 1)
  const size = [832, 1248, 1664, 2496, 3328].find((n) => n + 1 >= pixels) || 3328
  return '/pose/' + model + '/' + face + '.webp?height=' + size + '&v=3'
}
function portrait(img, model, face, height) {
  img.dataset.model = model
  img.dataset.face = face
  const src = portraitSource(model, face, height)
  if (img.getAttribute('src') !== src) img.src = src
}
let resizeTimer
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer)
  resizeTimer = setTimeout(() => {
    for (const img of document.querySelectorAll('#cast img, #lead:not([hidden])')) {
      if (img.dataset.model)
        portrait(img, img.dataset.model, img.dataset.face, img.getBoundingClientRect().height)
    }
  }, 150)
})
const distinct = (a) => [...new Set(a)]
const categories = [
  'Main Story',
  'Events',
  'Group Stories',
  'Mini Stories',
  'MomoTalk',
  'MemoLobbies',
  'Extras',
  'Custom',
]
let episodes = [],
  videos = {},
  byId,
  selection = read('shelf', { category: 'Main Story', book: '1. Foreclosure Task Force' }),
  list = []
if (selection.category === 'Special Operations') selection.category = 'Main Story'
if (selection.category === 'Relationships') selection.category = 'MomoTalk'
if (/^Act \d+ · /.test(selection.book || '')) {
  selection.act = Number(selection.book.match(/^Act (\d+) · /)[1])
  selection.book = selection.book.replace(/^Act \d+ · /, '')
}
const isChat = (ep) => ep?.kind === 'chat' || (ep?.id.startsWith('t') && !ep.groups.length)
const isRelationship = (ep) => ep?.kind === 'relationship' || ep?.id.startsWith('r')
let current,
  thread,
  storyOrigin,
  chatView = 'messages',
  request = 0,
  steps = [],
  battleAt = -1,
  battleSteps = 0,
  history = [],
  state,
  auto = false,
  typing,
  timer,
  locationTimer,
  frameId = 0,
  presenting = false
const fx = new Audio(),
  bgm = new Audio(),
  voice = new Audio(),
  sound = new Audio()
bgm.loop = true
function settings() {
  bgm.volume = Number(prefs.volume)
  fx.volume = Number(prefs.effects)
  voice.volume = Number(prefs.voice)
  document.body.classList.toggle('reduce', prefs.reduce)
  syncMenuMusic()
}
function syncMenuMusic() {
  if (!current) music(prefs.menuMusic ? 'theme_12.ogg' : '')
}
document.addEventListener('pointerdown', syncMenuMusic, { once: true })
function modal(title) {
  stopTimer()
  $('modalTitle').textContent = title
  $('content').replaceChildren()
  $('modal').showModal()
  panning?.pause()
  return $('content')
}
$('close').onclick = () => $('modal').close()
$('modal').onclose = () => {
  if (panning?.playState === 'paused') panning.play()
  // A film that ended behind the dialog still has to move on.
  if (current && !$('film').hidden && $('film').ended) next(true)
  else if (current) schedule()
}
for (let b of document.querySelectorAll('.settings'))
  b.onclick = () => {
    const area = modal('Settings')
    area.append($('prefs').content.cloneNode(true))
    for (let key of Object.keys(prefs)) {
      const input = $(key),
        attr = input.type === 'checkbox' ? 'checked' : 'value'
      input[attr] = prefs[key]
      input.oninput = () => {
        prefs[key] = typeof prefs[key] === 'number' ? Number(input[attr]) : input[attr]
        savePrefs()
        settings()
        if (key === 'language') voice.pause()
      }
    }
    $('full').onclick = () =>
      document.fullscreenElement
        ? document.exitFullscreen()
        : document.documentElement.requestFullscreen()
  }
window.onunhandledrejection = (e) => (modal('Unable to open').textContent = e.reason.message)
function updateResume() {
  const last = byId.get(read('last', ''))
  $('resume').hidden = !last
  if (last) {
    $('resume').title = last.title
    $('resume').onclick = async () => {
      const origin = read(last.id, null)?.origin
      if (isRelationship(last) && isChat(byId.get(origin?.id))) {
        const conversation = byId.get(origin.id)
        await select({
          ...conversation,
          chapter: origin.view === 'stories' ? 'Relationship Stories' : 'Messages',
        })
      } else await select(last)
      if (!isChat(last)) await openStory(last, true)
    }
  }
}
function select(ep) {
  $('query').value = ''
  selection = { category: ep.category, book: ep.book, chapter: ep.chapter, act: actNumber(ep) }
  return renderLibrary(true)
}
const actNumber = (episode) => {
  const keyedAct = episode.bannerKey?.match(/(?:^|-)act(\d+)(?:-|$)/)?.[1]
  const titledAct = episode.book.match(/^Act (\d+) · /)?.[1]
  return Number(keyedAct || titledAct || (episode.category === 'Main Story' ? 1 : 0)) || null
}
const shelfId = (episode) => `${episode.category}|${actNumber(episode) || ''}|${episode.book}`
const volumeTitle = (book) => book.replace(/^Act \d+ · /, '')
// Manually curated Act 1.5 list. Omit chapters to include every chapter in that volume.
const manualActs = [
  {
    act: 1.5,
    entries: [
      { bannerKey: 'act1-volume4', chapters: ['2'] },
      { bannerKey: 'act1-volume5' },
      { bannerKey: 'act1-volume1', chapters: ['3'] },
      { bannerKey: 'act1-volume6' },
      {
        bannerKey: 'special-operation-act1-volume1',
        excludeEpisodes: { chapter: '1', from: 1, through: 12 },
        placeAct1After: 'act1-volume2',
      },
    ],
  },
]
// Banner entries accept bg_* names from Assets/images or .webp files from Assets/covers.
// Cover paths may be bare filenames or start with "covers/".
const art = {
  'act1-volume1': ['bg_cs_pv_24', ''],
  'act1-volume2': ['bg_gamedevroom', ''],
  'act1-volume3': ['bg_cs_pv2_36', ''],
  'act1-volume4': ['bg_srtcampsite', ''],
  'act1-volume5': ['bg_hyakkayourangarden', ''],
  'act1-volume6': ['bg_ruinschoolcorridor_sunset', ''],
  'act1-final': ['bg_cs_pv4_017', ''],
  'special-operation-act1-volume1': ['bg_specialoperationroom', ''],
  'act1-prologue': ['bg_view_schale', ''],
  'act2-prologue': ['bg_cs_pr2_23', ''],
  'act2-volume1': ['bg_cs_pr2_22', ''],
  'act2-volume2': ['bg_gehennacentral', ''],
  'act2-volume3': ['bg_bridgewingdeck', ''],
  'special-operation-act2-volume1': ['bg_foxhqroom', ''],
}
// Optional per-chapter overrides. Key by act and volume, then chapter number;
// chapters without an entry keep using the volume art as filler.
const chapterArt = {
	'act1-volume1': {
		2: ['bg_schoolfrontgate', ''],
		3: ['bg_abydoscouncilroom', ''],
	},
	'act1-volume2': {
		2: ['bg_view_eridu', ''],
	},
	'act1-volume3': {
		2: ['bg_cs_pv2_55', ''],
		3: ['bg_cs_pv2_29', ''],
		4: ['bg_cs_arius_02_2', ''],
	},
	'act1-volume4': {
		2: ['bg_cs_pv4_5_01', ''],
	},
	'act1-volume5': {
		2: ['bg_hyakkayourantatamiroom_sunset', ''],
	},
	'act1-volume6': {
		2: ['bg_ariusporta', ''],
		3: ['bg_cs_arius_20', ''],
	},
	'act1-final': {
		2: ['event_image_821.webp', ''],
		3: ['event_image_822.webp', ''],
		4: ['event_image_823.webp', ''],
	},
	'special-operation-act1-volume1': {
		2: ['bg_frozenseaoperationroom', ''],
		3: ['bg_decagrammatonaircraftcockpit', ''],
	},
	'act2-volume2': {
		2: ['bg_cs_gehenna_05', ''],
	},
	'special-operation-act2-volume1': {
		2: ['bg_warehousefront_night', ''],
	},
}
const bannerUrl = (asset) =>
  asset.startsWith('covers/')
    ? '/' + asset
    : asset.toLowerCase().endsWith('.webp')
      ? '/covers/' + asset
      : '/images/' + asset + '.jpg'
function updateBanner(first, chapterTitle) {
  const legacyKey = first.book.split(' ')[0]
  const inferredKey = /^\d+\.$/.test(legacyKey)
    ? `act1-volume${Number.parseInt(legacyKey, 10)}`
    : legacyKey === 'Final:'
      ? 'act1-final'
      : legacyKey.toLowerCase() === 'prologue'
        ? 'act1-prologue'
        : legacyKey
  const bannerKey = first.bannerKey || inferredKey
  const chapter = chapterTitle.match(/^Chapter (\d+)/)?.[1] || chapterTitle
  const [background, model] =
    chapterArt[bannerKey]?.[chapter] || art[bannerKey] || art[legacyKey] || ['bg_view_schale', '']
  const event = first.category === 'Events' && first.art
  $('banner').style.backgroundImage = `url("${bannerUrl(event ? 'covers/' + first.art : background)}")`
  const lead = $('lead')
  const cast = first.icon
    ? first.icon.replace(/^(student|npc)_portrait_/, '').replace('.webp', '')
    : model
  lead.hidden = !cast
  lead.onerror = () => (lead.hidden = true)
  if (cast) portrait(lead, cast + '_spr', '01', lead.getBoundingClientRect().height)
}
async function renderLibrary(scroll = false) {
  syncMenuMusic()
  const q = $('query').value.toLowerCase().trim()
  const cat = selection.category
  $('tabs').replaceChildren(
    ...categories.map((c) =>
      button(
        c,
        () => {
          $('query').value = ''
          selection = { category: c }
          $('books').scrollTop = 0
          renderLibrary(true)
        },
        c === cat && (!q || cat === 'MemoLobbies') ? 'selected' : '',
      ),
    ),
  )
  const gallery = cat === 'MemoLobbies'
  $('shelves').hidden = gallery
  $('memo').hidden = !gallery
  $('query').placeholder = gallery ? 'Find student' : 'Search all stories'
  $('query').setAttribute('aria-label', $('query').placeholder)
  if (gallery) {
    thread = null
    save('shelf', selection)
    return renderMemos(q, ++request)
  }
  const all = episodes.filter((e) =>
    q
      ? [e.book, e.chapter, e.title, e.id, e.groups.join(' ')].join(' ').toLowerCase().includes(q)
      : e.category === cat,
  )
  const shelves = Map.groupBy(all, shelfId)
  if (!q && cat === 'Main Story') {
    const remaining = new Map(shelves)
    for (const section of manualActs) {
      for (const entry of section.entries) {
        const source = [...remaining.values()]
          .flat()
          .filter((episode) => episode.bannerKey === entry.bannerKey)
        if (!source.length) continue
        const items = source.filter((episode) => {
          const chapter = episode.chapter.match(/^Chapter (\d+)/)?.[1]
          if (entry.chapters && !entry.chapters.includes(chapter)) return false
          const excluded = entry.excludeEpisodes
          return !(
            excluded &&
            chapter === excluded.chapter &&
            episode.episodeNumber >= (excluded.from ?? 1) &&
            episode.episodeNumber <= excluded.through
          )
        })
        if (!items.length) continue
        const assigned = new Set(items.map((episode) => episode.id))
        for (const [id, group] of remaining) {
          if (!group.some((episode) => assigned.has(episode.id))) continue
          const rest = group.filter((episode) => !assigned.has(episode.id))
          if (rest.length) {
            remaining.set(id, rest)
            shelves.set(id, rest)
          } else {
            remaining.delete(id)
            shelves.delete(id)
          }
        }
        shelves.set(`${cat}|${section.act}|${items[0].book}`, items)
      }
    }
  }
  let key = `${cat}|${selection.act ?? (cat === 'Main Story' ? 1 : '')}|${selection.book}`
  if (!shelves.has(key)) key = shelves.keys().next().value
  const side = $('books')
  side.replaceChildren()
  if (!key) {
    ++request
    thread = null
    side.textContent = !q && cat === 'Custom' ? 'No custom stories yet.' : 'No matching stories.'
    $('details').hidden = $('chat').hidden = true
    return
  }
  const group = shelves.get(key),
    first = group[0]
  selection.category = first.category
  selection.book = first.book
  selection.act = Number(key.split('|')[1]) || actNumber(first)
  const chapters = distinct(group.map((e) => e.chapter))
  if (first.category === 'MomoTalk') {
    if (!['Messages', 'Relationship Stories'].includes(selection.chapter)) selection.chapter = 'Messages'
  } else if (!chapters.includes(selection.chapter)) selection.chapter = chapters[0]
  if (!q) save('shelf', selection)
  const shelfEntries = [...shelves]
  if (cat === 'Main Story')
    shelfEntries.sort(([a], [b]) => Number(a.split('|')[1] || 99) - Number(b.split('|')[1] || 99))
  if (cat === 'Main Story') {
    for (const entry of manualActs.flatMap((section) => section.entries)) {
      if (!entry.placeAct1After) continue
      const moving = shelfEntries.findIndex(
        ([id, items]) => Number(id.split('|')[1]) === 1 && items.some((episode) => episode.bannerKey === entry.bannerKey),
      )
      const anchor = shelfEntries.findIndex(
        ([id, items]) => Number(id.split('|')[1]) === 1 && items.some((episode) => episode.bannerKey === entry.placeAct1After),
      )
      if (moving < 0 || anchor < 0 || moving === anchor + 1) continue
      const [volume] = shelfEntries.splice(moving, 1)
      const newAnchor = shelfEntries.findIndex(
        ([id, items]) => Number(id.split('|')[1]) === 1 && items.some((episode) => episode.bannerKey === entry.placeAct1After),
      )
      shelfEntries.splice(newAnchor + 1, 0, volume)
    }
  }
  let shownAct = null
  for (const [id, items] of shelfEntries) {
    const e = items[0],
      student = e.category === 'MomoTalk',
      act = cat === 'Main Story' ? Number(id.split('|')[1]) || actNumber(e) : null
    if (act && act !== shownAct) {
      side.append(element('div', `Act ${act}`, 'act-heading'))
      shownAct = act
    }
    const b = button(
      '',
      () => {
        selection = { category: e.category, book: e.book, act }
        renderLibrary()
      },
      'book' + (id === key ? ' selected' : '') + (student ? ' student' : ''),
    )
    const specialOperationEx = items.some(
      (episode) => episode.bannerKey === 'special-operation-act1-volume1',
    )
    const shelfAct = id.split('|')[1]
    const isAct1Ex = specialOperationEx && shelfAct === '1'
    const isAct15Ex = specialOperationEx && shelfAct === '1.5'
    const thumb = isAct1Ex
      ? 'digest_1_9.webp'
      : isAct15Ex
        ? 'specialoperation_volume_1.webp'
        : e.art || e.icon
    const pic = thumb
      ? image(
          'covers/' + thumb,
          null,
          isAct1Ex
            ? () => console.error('Act 1 EX volume-list cover failed to load: /covers/event_image_701.webp')
            : undefined,
        )
      : element('div', e.book[0], 'placeholder')
    pic.loading = 'lazy'
    const title = element('span', volumeTitle(e.book))
    if (!student || q)
      title.prepend(element('small', q ? e.category.toUpperCase() : items.length + ' EPISODES'))
    b.append(pic, title)
    side.append(b)
    if (scroll && id === key)
      requestAnimationFrame(() => b.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
  }
  const chat = first.category === 'MomoTalk'
  ++request
  $('details').hidden = chat
  $('chat').hidden = !chat
  if (chat) {
    const conversation = episodes.find((e) => isChat(e) && e.book === first.book)
    const stories = episodes.filter((e) => isRelationship(e) && e.book === first.book)
    const mode =
      selection.chapter === 'Relationship Stories' || (q && group.every((e) => !isChat(e)))
        ? 'stories'
        : 'messages'
    return openChat(conversation || first, stories, mode, q ? new Set(group.map((e) => e.id)) : null)
  }
  thread = null
  $('book').textContent = first.book
  $('book').style.fontSize = first.book.length > 50 ? 'clamp(16px,1.8vw,28px)' : ''
  $('kind').textContent = first.category
  updateBanner(first, selection.chapter)
  $('chapter').replaceChildren(...chapters.map((c) => new Option(c, c, false, c === selection.chapter)))
  $('chapter').onchange = () => {
    selection.chapter = $('chapter').value
    if (!q) save('shelf', selection)
    updateBanner(first, selection.chapter)
    showEpisodes(group, q)
  }
  showEpisodes(group, q)
}
function showEpisodes(group, q) {
  list = group.filter((e) => e.chapter === selection.chapter)
  $('amount').textContent = list.length + (list.length === 1 ? ' episode' : ' episodes')
  $('episodes').replaceChildren(
    ...list.map((e, i) => {
      const progress = read(e.id, null)
      const el = button('', () => start(e), 'ep')
      const name = element('span', e.title)
      if (progress?.at > 0 && !progress.done) name.prepend(element('small', 'IN PROGRESS'))
      const number =
        !q && selection.act === 1.5 && e.bannerKey === 'special-operation-act1-volume1' &&
        /^Chapter 1(?:\s|$)/.test(e.chapter)
          ? e.episodeNumber
          : i + 1
      el.append(
        element('b', q ? '›' : String(number).padStart(2, '0')),
        name,
        element('em', progress?.done ? '✓' : '▶'),
      )
      return el
    }),
  )
  $('episodes').scrollTop = 0
}
$('query').oninput = () => renderLibrary(true)
function start(ep) {
  const progress = read(ep.id, null)
  if (!progress?.at || progress.done) {
    openStory(ep)
    return
  }
  const area = modal('Continue reading?')
  area.append(
    element('p', ep.title),
    button('Continue', () => openStory(ep, true), 'gold'),
    button('Start over', () => openStory(ep)),
  )
}

// Follow the message group links. Only messages with condition 3 are replies.
async function openChat(ep, stories, mode = 'messages', matches = null) {
  const ticket = ++request
  thread = isChat(ep) ? ep : null
  chatView = mode
  $('contact').textContent = ep.book
  $('chat').setAttribute('aria-busy', 'true')
  $('messages').textContent = 'Loading conversation…'
  $('reply').replaceChildren()
  $('relationshipStories').replaceChildren()
  $('showMessages').disabled = $('showStories').disabled = $('restartChat').disabled = true
  let messages
  try {
    messages = isChat(ep) ? await load('scenes/' + ep.id) : []
  } finally {
    if (ticket === request) $('chat').setAttribute('aria-busy', 'false')
  }
  if (ticket !== request) return
  const groups = Map.groupBy(messages, (m) => m.group)
  const chat = $('messages')
  let answers = read(ep.id, [])
  const draw = () => {
    chat.replaceChildren()
    $('reply').replaceChildren()
    const seen = new Set()
    let id = messages[0]?.group,
      i = 0,
      pending = false
    conversation: while (id && !seen.has(id) && groups.has(id)) {
      seen.add(id)
      const block = groups.get(id),
        reply = block[0].reply
      if (reply && answers[i] === undefined) {
        block.forEach((m, index) =>
          $('reply').append(
            button(display(m.text) || 'Reply', () => {
              answers[i] = index
              save(ep.id, answers)
              save('last', ep.id)
              updateResume()
              draw()
            }),
          ),
        )
        break
      }
      const show = reply ? [block[answers[i++]] || block[0]] : block
      for (const m of show) {
        const row = element('div', '', reply ? 'bubble mine' : 'bubble')
        if (!reply && ep.icon) row.append(image('covers/' + ep.icon, 'avatar'))
        const body = element('div')
        if (!reply) body.append(element('b', ep.book))
        if (m.text) body.append(element('p', display(m.text)))
        if (m.image) body.append(image('images/' + m.image, 'attachment'))
        row.append(body)
        chat.append(row)
        const story = byId.get('r' + m.story)
        if (story) {
          const progress = read(story.id, null)
          const invitation = button(
            (progress?.done ? '✓  ' : '♡  ') + story.title + (progress?.done ? '   Replay' : '   ▶'),
            () => start(story),
            'invite',
          )
          invitation.dataset.storyId = story.id
          chat.append(invitation)
          if (!progress?.done) {
            pending = true
            break conversation
          }
        }
      }
      id = show.at(-1).next
    }
    if (!$('reply').childElementCount)
      $('reply').textContent = pending
        ? 'Read the relationship story to continue.'
        : 'End of conversation'
    chat.scrollTop = chat.scrollHeight
  }
  const foundStories = matches && stories.some((story) => matches.has(story.id))
  $('relationshipStories').replaceChildren(
    ...stories
      .filter((story) => !foundStories || matches.has(story.id))
      .map((story, i) => {
        const progress = read(story.id, null)
        const entry = button('', () => start(story), 'story-entry')
        entry.dataset.storyId = story.id
        const title = element('span', story.title)
        if (progress?.at > 0 && !progress.done) title.prepend(element('small', 'IN PROGRESS'))
        entry.append(
          element('b', String(i + 1).padStart(2, '0')),
          title,
          element('em', progress?.done ? '✓' : '▶'),
        )
        return entry
      }),
  )
  if (!stories.length) $('relationshipStories').textContent = 'No relationship stories available.'
  const showView = (view) => {
    chatView = view
    const reading = view === 'messages'
    $('messages').hidden = $('reply').hidden = !reading
    $('relationshipStories').hidden = reading
    $('restartChat').hidden = !reading
    for (const [id, active] of [
      ['showMessages', reading],
      ['showStories', !reading],
    ]) {
      $(id).classList.toggle('selected', active)
      $(id).setAttribute('aria-selected', String(active))
    }
    selection.chapter = reading ? 'Messages' : 'Relationship Stories'
    if (!$('query').value.trim()) save('shelf', selection)
  }
  $('showStories').textContent = 'Stories (' + stories.length + ')'
  $('showMessages').disabled = !isChat(ep)
  $('showStories').disabled = $('restartChat').disabled = false
  $('showMessages').onclick = () => showView('messages')
  $('showStories').onclick = () => showView('stories')
  $('restartChat').onclick = () => {
    answers = []
    save(ep.id, answers)
    draw()
  }
  draw()
  showView(isChat(ep) ? mode : 'stories')
}

// The camera showing a picture as usual; see aim.
const WHOLE = { x: 0, y: 0, width: 3160 }
// Apply commands up to a visible beat. Capture the stage at each stop for back/log.
const initial = () => ({
  at: -1,
  cast: {},
  leaving: {}, // Characters fading out on this beat.
  branch: 0,
  bg: 'bg_black.jpg',
  anim: '',
  music: '',
  popup: '',
  place: '',
  camera: WHOLE,
  weather: [], // Effects over the picture.
  marks: [], // Effects set off on this beat.
  emotes: [], // Emotes that pop up on this beat.
  captions: [], // Timed subtitles still on screen.
  cinema: false, // Within a passage that plays by itself.
})
// Whether a command places a character. A few do so without naming a face.
const places = (c) => !!(c.face || c.model)
function cue(c, scene = state) {
  let slot = c.slot || 0
  if (c.action === 'hide' && !slot) {
    scene.cast = {}
    scene.leaving = {}
    return
  }
  if (places(c) || c.action === 'hide') delete scene.leaving?.[slot]
  if (places(c)) {
    if (c.model) {
      const previous = scene.cast[slot]
      scene.cast[slot] = {
        model: c.model,
        face: c.face || (previous?.model === c.model && previous.face) || '01',
        radio: c.radio,
        action: (previous?.model === c.model && previous.action) || '',
        enters: previous?.model === c.model && previous.enters,
        depth: (previous?.model === c.model && previous.depth) || 0,
        position: previous?.model === c.model ? previous.position : slot,
      }
    } else delete scene.cast[slot]
  }
  const actor = scene.cast[slot]
  if (c.action === 'fx') {
    const mark = { effect: c.effect, slot, place: PLACES[(actor?.position ?? slot) - 1] ?? 0, x: c.x || 0, y: c.y || 0, key: `${scene.at}/${scene.marks.length}` }
    // This one flickers on until the script places the character anew or takes it away.
    if (c.effect !== 'p_glitch') scene.marks.push(mark)
    else if (actor) actor.mark = { ...mark, key: `${scene.at}/${slot}` }
    return
  }
  if (!actor) return
  if (c.action === 'em') {
    scene.emotes.push({ emote: c.effect, slot, key: `${scene.at}/${scene.emotes.length}` })
    return
  }
  if (['d', 'dl', 'dr', 'hide', 'falldownl', 'falldownr'].includes(c.action)) {
    if (c.action !== 'hide') (scene.leaving ??= {})[slot] = { ...actor, exit: c.action }
    delete scene.cast[slot]
  } else if (['a', 'al', 'ar'].includes(c.action)) actor.enters = c.action
  else if (/^m[1-5]$/.test(c.action)) {
    // Script slots identify actors throughout a scene. Movement only changes
    // their screen position. Later expressions still address the original slot.
    actor.position = Number(c.action[1])
  } else if (c.action === 'closeup') actor.close = true
  else if (c.action === 'black') actor.black = true
  else if (c.action === 'white') actor.white = true
  // On a call: the same look as characters whose name in the script says they are on the radio.
  else if (c.action === 'sig') actor.radio = true
  else if (['greeting', 'jump', 'hophop', 'shake', 'stiff'].includes(c.action)) actor.action = c.action
}
function direct(step, scene = state) {
  // Of several characters named together, the later ones stand in front. Being named alone changes nothing.
  const order = [...new Set((step.cues || []).filter(places).map((c) => c.slot || 0))]
  for (const command of step.cues || []) cue(command, scene)
  if (order.length > 1)
    order.forEach((slot, i) => {
      for (const group of [scene.cast, scene.leaving ?? {}]) if (group[slot]) group[slot].depth = i
    })
  light(step, scene)
}
// Who is lit and who stands back. As in the game: the speaker is lit, or without a line the character listed last, and
// whoever the script highlights. A voice from elsewhere darkens everyone. Rows that list nobody change nothing.
function light({ cues = [], speaker, name, text, type, timed }, scene) {
  const listed = cues.filter(places).map((c) => c.slot || 0),
    lit = cues.filter((c) => c.action === 'h').map((c) => c.slot || 0),
    // Narration and sounds have no name, and leave the characters as they are.
    elsewhere = !!text && !!name && !speaker && !type && !timed && !options(text).length
  const anew = listed.length > 0 || elsewhere
  if (speaker) lit.push(speaker)
  else if (listed.length && !elsewhere) lit.push(listed.at(-1))
  for (const [slot, actor] of [...Object.entries(scene.cast), ...Object.entries(scene.leaving ?? {})]) {
    if (lit.includes(Number(slot))) actor.dim = false
    else if (anew) actor.dim = true
  }
}
// The files of a film: picture and sound. In-game cutscenes are recordings that the reader has put in UserAssets/Cutscenes.
const isCutscene = (s) => /^sccutscene_/.test(s.video ?? '')
const footage = (s) =>
  isCutscene(s)
    ? ['cutscenes/' + s.video]
    : s.battleVideo
      ? ['battlevideos/' + s.battleVideo]
      : videos[s.video]?.map((name) => name && 'video/' + name)
function advance(choice, quiet = false, hurry = false) {
  if (presenting && !quiet) return
  if (state.at >= steps.length) return
  if (choice !== undefined) {
    state.branch = choice.id
    history.at(-1).answer = choice
  }
  // What a pause without a line has shown, moved or sounded goes on into the next beat.
  const before = history.at(-1),
    passing = !!before && silent(before)
  for (const a of Object.values(state.cast)) {
    a.action = ''
    a.goes = passing
    a.enters = false
    if (!passing) a.close = false
  }
  if (!passing) state.leaving = {}
  for (const a of Object.values(state.leaving ?? {})) a.goes = true
  if (!passing) state.popup = ''
  state.shake = false
  delete state.timeline
  delete state.pan
  delete state.view
  const moving = state.anim
  let fade = null,
    first = null
  const onward = before && (before.timeline || (before.cinema && passing))
  // Only the fades of ordinary backgrounds can be cut short.
  const present = () => render(fade && { ...fade, brief: !moving && !state.anim && !(state.cinema && state.timeline) }, onward && (state.cinema || state.timeline), passing, state.timeline ? null : first)
  state.effect = ''
  state.marks = []
  state.emotes = []
  if (steps[state.at]?.battleVideo && steps[state.at + 1]?.result) state.at++
  while (++state.at < steps.length) {
    const s = steps[state.at]
    if (s.reset) {
      state.cast = {}
      state.leaving = {}
      state.branch = 0
      state.place = ''
      state.camera = WHOLE
      state.weather = []
      state.captions = []
      state.cinema = false
      delete state.said
      continue
    }
    if (s.branch && s.branch !== state.branch) continue
    if (s.battle || s.battleVideo) {
      Object.assign(state, { cast: {}, leaving: {}, place: '', anim: '', camera: WHOLE, weather: [], captions: [], cinema: false, rolling: false })
      delete state.said
    }
    if (hurry) state.leaving = {}
    if (s.fade) [fade, first] = [joined(fade, s.fade), null]
    else if (fade && !first && (s.cues || s.sound || s.shake)) first = opening()
    if (s.menu) state.cinema = s.menu === 'hide'
    if (s.clear || s.menu === 'show') state.captions = []
    // The last line stays in its box during a pause, until the script clears it or the picture changes.
    if (s.clear || s.menu || s.bg || s.fade || s.video || s.battleVideo || s.boxless) delete state.said
    if (s.camera) turn(s.camera)
    if (s.shake) state.shake = true
    if (s.weather) state.weather = s.weather
    if (s.bg) {
      state.leaving = {}
      state.bg = s.bg
      state.anim = s.anim || ''
      state.zoom = s.zoom || 1
      state.place = ''
    }
    if (s.music !== undefined) state.music = track(s)
    if (s.sound) state.effect = s.sound
    if (s.popup) state.popup = s.popup
    direct(s)
    if (startsTimed(state.at) || flickers(state.at)) {
      delete state.said
      collectTimeline()
      history.push(structuredClone(state))
      if (!quiet) present()
      state.place = ''
      return
    }
    if (s.type === 'place') {
      state.place = s.text
      continue
    }
    if (
      s.text ||
      footage(s) ||
      // A click ends all pauses up to the next picture or move of the camera.
      (pauses(state.at, state) && !(hurry && !s.bg && !(s.camera?.time > CUT)))
    ) {
      if (s.text && !s.timed) state.rolling = false
      if (s.text) state.said = s.type || s.battle || s.timed || options(s.text).length ? undefined : state.at
      if (s.text) state.captions = []
      history.push(structuredClone(state))
      if (!quiet) present()
      state.place = ''
      return
    }
  }
  if (quiet) return
  if (fade && !fade.cross && !prefs.reduce && state.bg === 'bg_black.jpg') fadeOut(fade)
  else finish()
}
// What a fade reveals. As in the game, whatever the script does in the rows after it waits until it is over.
function opening() {
  const { cast, leaving, marks, emotes, shake, effect } = structuredClone(state)
  for (const actor of [...Object.values(state.cast), ...Object.values(state.leaving ?? {})])
    Object.assign(actor, { goes: true, enters: false, action: '' })
  return { cast, leaving, marks, emotes, shake, effect }
}
// The song for the chosen voices: a few have a Korean version.
const track = (s) => (prefs.language === 'kr' && s.musicKorean) || s.music
// Whether the story rests at this step although nobody speaks: for every pause of the script, as in the game.
const pauses = (at, scene) => steps[at].wait > 0 || passes(at, scene)
// How long a picture stays before another one takes its place, or null if something is said over it first.
function hold(at, scene) {
  let ms = steps[at].wait || 0
  if (steps[at].text) return null
  for (let i = at + 1; i < steps.length; i++) {
    const s = steps[i]
    if (s.branch && s.branch !== scene.branch) continue
    if (s.bg) return s.bg === steps[at].bg ? null : { ms, next: s }
    // Longer pauses on a picture without characters and moves of the camera are beats of their own.
    const alone = steps[at].bg !== 'bg_black.jpg' && !Object.keys(scene.cast).length
    if (s.reset || s.text || s.video || (s.camera?.time > CUT && s.wait) || (alone && s.wait >= 750)) return null
    ms += s.wait || 0
  }
  return null
}
// A picture without a pause that fades in only to give way to the next.
function passes(at, scene) {
  const { bg, anim, fade } = steps[at]
  if (!bg || anim || bg === 'bg_black.jpg' || bg === 'bg_white.jpg') return false
  const held = hold(at, scene)
  if (!held || held.ms) return false
  return !!held.next.fade?.cross || (fade ? (fade.cross ? fade.out : fade.in) >= 100 : false)
}
// Pictures that flash by one after another. They are played as one sequence, which keeps better time.
function flickers(at) {
  const held = !state.anim && steps[at].bg && hold(at, state)
  return !!held && held.ms > 0 && held.ms < 750 && !held.next.fade && !held.next.anim && !held.next.text
}
// Point the camera somewhere else. A move is drawn by the beat it belongs to; scripts set where it starts by a move of 10 ms.
const CUT = 10
function turn({ x = 0, y = 0, width, time = 0 }) {
  if (time > CUT) state.pan = { from: state.camera, time }
  else delete state.pan
  state.camera = { x, y, width }
}
// The last picture of a story fades away before the reader is asked what to do next.
async function fadeOut(fade) {
  stopMedia()
  const ticket = ++frameId
  presenting = true
  if (!(await veil(true, { ...fade, brief: true }, fade.out, ticket))) return
  window.live?.hide()
  calm()
  commitCast([])
  $('background').style.backgroundImage = 'none'
  $('dialogue').hidden = $('popup').hidden = true
  finish()
}
// Passing several backgrounds at once also joins their fades into one.
function joined(before, after) {
  if (!before) return after
  // Black or white, then melting into the next picture: the same as fading back in.
  if (after.cross && !before.cross) return { ...before, in: after.out }
  if (before.cross && !after.cross) return after
  return { ...after, out: Math.max(before.out, after.out) }
}
// Animated scenes with timed subtitles play by themselves, as in the game.
function startsTimed(from) {
  if (!state.anim) {
    // Over ordinary pictures each picture, and each fade, is a sequence of its own.
    for (let i = from; i < steps.length; i++) {
      const s = steps[i]
      if (s.branch && s.branch !== state.branch) continue
      if (s.timed && (s.text || state.cinema)) return true
      if (s.reset || s.text || s.video || (i > from && (s.bg || s.fade || s.menu))) return false
    }
    return false
  }
  for (let i = from; i < steps.length; i++) {
    const s = steps[i]
    if (s.reset) return false
    if (s.branch && s.branch !== state.branch) continue
    if (s.timed) return true
    if (s.text || s.video || (s.bg && !s.anim)) return false
  }
  return false
}
const RESTING = 'Talk_Rest'
let flashes = new Map() // The pictures of a sequence of flashes, ready to be shown.
function paintBackground(picture) {
  const { style, dataset } = $('background')
  style.backgroundImage = 'url("' + picture.src + '")'
  $('background').picture = picture
  dataset.shape = picture.src.endsWith('.webp') ? 0 : picture.naturalWidth / picture.naturalHeight
}
// White silhouettes are mixed with what is behind them in linear light in the game, but not by the browser. Their opacity
// makes up for that, for the shade that most of the picture behind them has.
function blendWhite() {
  const canvas = element('canvas'),
    size = 32
  canvas.width = canvas.height = size
  const context = canvas.getContext('2d', { willReadFrequently: true })
  let shade = 0
  if ($('background').picture) {
    context.drawImage($('background').picture, 0, 0, size, size)
    const { data } = context.getImageData(0, 0, size, size)
    const shades = Array.from({ length: size * size }, (_, i) => (data[4 * i] + data[4 * i + 1] + data[4 * i + 2]) / 765)
    shade = Math.min(shades.sort((a, b) => a - b)[shades.length >> 1], 0.9)
  }
  const light = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  const screen = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)
  const table = Array.from({ length: 256 }, (_, i) => (screen(i / 255 + (1 - i / 255) * light(shade)) - shade) / (1 - shade))
  const curve = document.querySelector('#linear feFuncA')
  curve.setAttribute('type', 'table')
  curve.setAttribute('tableValues', table.map((v) => Math.max(0, v).toFixed(4)).join(' '))
}
// Whether an animation starts before the next timed subtitle.
function animatesFirst(from) {
  for (let i = from; i < steps.length; i++) {
    const s = steps[i]
    if (s.branch && s.branch !== state.branch) continue
    if (s.anim) return true
    if (s.reset || s.timed) return false
  }
  return false
}
// In "Never Letting Go Part 2" the English names run into the club beside them, in the game too. Later episodes have
// six spaces before the club in the same place, so do the same here, unless the game's text has gained its own.
function clubSpacing(subtitle, at) {
  while (at > 0 && !steps[at].reset) at--
  const [first, ...rest] = subtitle.parts
  if (steps[at].group !== 12195 || subtitle.x !== -900 || first?.text !== 'Foreclosure Task Force') return subtitle
  return { ...subtitle, parts: [{ ...first, text: '      ' + first.text }, ...rest] }
}
// Gather the whole automatic sequence into one beat, so that Back, the log and
// saved progress treat it as a unit.
function collectTimeline() {
  const timeline = { anim: state.anim, music: state.music, actions: [], captions: state.captions, bg: state.bg }
  // Where the camera is when it begins; state.camera ends up where it is at the end.
  const { pan } = state
  state.view = state.camera
  timeline.weather = state.weather
  state.rolling = true
  const add = (action) => timeline.actions.push(action)
  // After a choice the line before it is over, so do not play it again: rest until the next one.
  // No animation has this name, which leaves the scene in its idle loop.
  if (!steps[state.at].bg && animatesFirst(state.at)) timeline.anim = RESTING
  let flashing = flickers(state.at) // Whether the picture on screen gives way to the next one within this sequence.
  for (let i = state.at; i < steps.length; i++) {
    const s = steps[i]
    if (i > state.at) {
      if (s.reset) break
      if (s.branch && s.branch !== state.branch) continue
      const flash = flashing && s.bg && !s.anim && !s.fade && !s.cues && !!hold(i, state)
      if ((s.text && !s.timed) || s.video || (s.bg && !flash && (s.bg !== state.bg || !s.anim))) break
      if (!state.anim && (s.fade || s.menu)) break
      if (flash) {
        add({ picture: (state.bg = s.bg), camera: state.camera })
        flashing = flickers(i)
      }
      if (s.camera) {
        turn(s.camera)
        add({ camera: state.camera, pan: state.pan })
        delete state.pan
      }
      if (s.shake) add({ shake: true })
      if (s.weather) add({ weather: (state.weather = s.weather) })
      direct(s)
      if (s.anim && s.anim !== state.anim) add({ anim: (state.anim = s.anim) })
      if (s.music !== undefined) add({ music: (state.music = track(s)) })
      if (s.sound) add({ sound: s.sound })
    }
    if (s.clear) {
      add({ clear: true })
      state.captions = []
    }
    if (s.timed) {
      const subtitle = clubSpacing(s.timed, i)
      add({ subtitle, voice: spoken(s) })
      state.captions = [...state.captions, subtitle]
    }
    if (s.wait) add({ wait: s.wait })
    state.at = i
  }
  state.timeline = timeline
  if (pan) state.pan = pan
}
const CANVAS = 2973 // Width of the game's subtitle canvas, measured from four recordings; it is 16:9.
const SURFACING = 2000 // How long the game takes over a line that fades in, before it goes on.
const typeDelay = 40 // Milliseconds per character, on top of the script's pauses. Measured from two recordings.
let playing = 0
// Count only time the animation also advances: not while a dialog is open, and
// at most 100 ms per frame, so a hidden tab pauses both together.
// A pause ends on a frame, a little late. The next one makes up for it, so long scenes keep time with their music.
let late = 0
function sleep(ms, ticket, progress) {
  return new Promise((resolve) => {
    const whole = ms
    let last = performance.now()
    ms -= late
    late = 0
    const tick = (now) => {
      if (ticket !== frameId) return resolve(false)
      if (!$('modal').open) ms -= Math.min(Math.max(now - last, 0), 100)
      last = now
      progress?.(whole - ms)
      if (ms <= 0) {
        late = -ms
        resolve(true)
      }
      else requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}
// Show the part of the picture that the camera points at. Measured from recordings: the game shows 0.936 of the width
// the script asks for, and a move goes evenly, in place as well as in size.
const VISIBLE = 0.93613
let panning = null,
  shaking = null
function aim(camera, pan) {
  const picture = $('background')
  panning?.cancel()
  panning = null
  const shape = Number(picture.dataset.shape)
  // Stills of animated scenes and very wide pictures simply fill the stage.
  if (!(shape < 16 / 9)) {
    picture.style.cssText += ';inset:0;width:auto;height:auto;transform:none'
    return
  }
  const place = ({ x, y, width }) =>
    `translate(-50%, -50%) scale(${WHOLE.width / width}) translate(${(-x / WHOLE.width) * 100}%, ${(y / WHOLE.width) * shape * 100}%)`
  picture.style.inset = '50% auto auto 50%'
  picture.style.width = 100 / VISIBLE + '%'
  picture.style.height = ((100 / VISIBLE) * 16) / 9 / shape + '%'
  picture.style.transform = place(camera)
  if (pan && !prefs.reduce)
    panning = picture.animate([{ transform: place(pan.from) }, { transform: place(camera) }], { duration: pan.time })
}
// The picture shakes sideways, less and less: the curve set in the game's own screen, 60 values a second, in units of
// the whole picture, which is 3160 wide.
function shake() {
  shaking?.cancel()
  if (prefs.reduce) return
  const swings = [
    0, 18.4, 58.2, 95, 104.3, 78.6, 35, -7.6, -30.3, -18.6, 15.2, 49, 61.8, 56.1, 41.7, 23.1, 4.8, -8.8, -13.4, -10.4,
    -3.7, 4.7, 13, 19.4, 21.9, 20.4, 16.4, 11, 5.5, 1.1, -1.3, -3, -4.2, -4.7, -4.3, -2.9, 0,
  ]
  shaking = $('scenery').animate(
    { translate: swings.map((way) => way / 31.6 + 'cqw 0') },
    { duration: 600 },
  )
}
// Close or lift the veil the way the game does: slowly at first when closing, slowly at last when lifting. The
// game mixes it in linear light, so the opacity is bent to look the same in screen colours.
let hurried = false // The reader has clicked during a fade that may be cut short.
async function veil(closing, { white, brief, swipe }, ms, ticket) {
  const { style } = $('veil')
  style.background = white ? 'white' : swipe ? SHEET : 'black'
  $('veil').classList.toggle('sheet', !!swipe)
  let gone = late,
    last = performance.now()
  late = 0
  while (gone < ms) {
    const now = await new Promise(requestAnimationFrame)
    if (ticket !== frameId) return false
    if (hurried && brief) break
    if (!$('modal').open) gone += Math.min(Math.max(now - last, 0), 100)
    last = now
    const share = Math.min(gone / ms, 1)
    if (swipe) {
      // Half the time it moves and half the time it waits, covering everything.
      const moved = Math.min(Math.max(share * 2 - (closing ? 0 : 1), 0), 1),
        along = moved * moved * (3 - 2 * moved) - (closing ? 1 : 0)
      style.transform = `translateX(${along * swipe * 100}%)`
      style.opacity = 1
      continue
    }
    const strength = closing ? share ** 2 : (1 - share) ** 2
    style.opacity = white ? strength ** 0.68 : 1 - (1 - strength) ** (1 / 2.2)
  }
  style.transform = ''
  style.opacity = closing ? 1 : 0
  late = Math.max(gone - ms, 0)
  return true
}

// The sheet that swipes draw across the screen: black, with the game's soft edges. How much of the light it blocks every
// 8/512 of its width, from either end.
const SHEET = (() => {
  const edge = [0, 0.039, 0.078, 0.133, 0.204, 0.29, 0.392, 0.498, 0.612, 0.725, 0.831, 0.925, 1].map(
    (blocks, i) => [1 - (1 - blocks) ** (1 / 2.2), ((i * 8 + 4) / 512) * 100],
  )
  const stops = [...edge, ...edge.map(([a, at]) => [a, 100 - at]).reverse()]
  return `linear-gradient(90deg, ${stops.map(([a, at]) => `rgb(0 0 0 / ${a.toFixed(3)}) ${at.toFixed(2)}%`).join(', ')})`
})()
// Let the picture before melt into the one that is there now.
async function melt({ brief }, ms, ticket) {
  const { style } = $('former')
  let gone = late,
    last = performance.now()
  late = 0
  while (gone < ms && !(hurried && brief)) {
    const now = await new Promise(requestAnimationFrame)
    if (ticket !== frameId) return false
    if (!$('modal').open) gone += Math.min(Math.max(now - last, 0), 100)
    last = now
    style.opacity = 1 - Math.min(gone / ms, 1)
  }
  style.opacity = 0
  late = Math.max(gone - ms, 0)
  return true
}
// Milliseconds the current talk still needs. In story cutscenes talks are padded to 20 seconds or so, and the game
// goes on by the script's pauses alone.
const talking = () => (state.bg.startsWith('sc') ? 0 : window.live?.remaining() || 0)
async function finishTalk(ticket) {
  while (talking() > 50) if (!(await sleep(50, ticket))) return false
  return true
}
// The recording of a line for the chosen voices.
const spoken = (s) => ({ kr: s.korean, jp: s.japanese, both: s.japanese || s.korean })[prefs.language]
// An empty subtitle in its place. With complete, one that has been there for a while.
function caption({ x = 0, y = 0, size = 60, parts, align = '', style }, complete = false) {
  const line = element('p', '', align)
  const across = (x / CANVAS) * 100
  if (align === 'right') line.style.right = 50 - across + '%'
  else line.style.left = 50 + across + '%'
  line.style.top = 50 - ((y / CANVAS) * 1600) / 9 + '%'
  line.style.fontSize = (size / CANVAS) * 100 + 'cqw'
  if (complete) line.append(...parts.map((part) => coloured(named(part.text), part.colour)))
  else line.classList.toggle('smooth', style === 'smooth')
  return line
}
// A piece of a subtitle in the colour the script gives it.
function coloured(text, colour) {
  const piece = element('span', text)
  if (colour) piece.style.color = colour
  return piece
}
// Write a subtitle on the screen at the script's own pace. False if something else has begun in the meantime.
async function write(subtitle, ticket) {
  const line = caption(subtitle)
  $('captions').append(line)
  for (const part of subtitle.parts) {
    if (part.wait && !(await sleep(part.wait, ticket))) return false
    const text = named(part.text), // Spaces next to a pause stay.
      piece = coloured('', part.colour)
    line.append(piece)
    if (subtitle.style) {
      piece.textContent = text
      continue
    }
    const type = (gone) => (piece.textContent = text.slice(0, gone / typeDelay))
    if (text && !(await sleep(text.length * typeDelay, ticket, type))) return false
  }
  return subtitle.style !== 'smooth' || sleep(SURFACING, ticket)
}
async function playTimeline(timeline, ticket) {
  const area = $('captions'),
    scene = state.bg,
    options = liveOptions
  playing = ticket
  for (const action of timeline.actions) {
    if (action.anim) {
      if (!(await finishTalk(ticket))) return
      if (!prefs.reduce) await window.live?.show(scene, action.anim, options)
    }
    if (ticket !== frameId) return
    if (action.music !== undefined) music(action.music)
    if (action.sound && prefs.effects > 0) play(fx, 'effects/' + action.sound)
    if (action.picture) paintBackground(flashes.get(action.picture))
    if (action.camera) aim(action.camera, action.pan)
    if (action.shake) shake()
    if (action.weather && !prefs.reduce) window.weather?.show(action.weather, blowing, onAir())
    if (action.clear) area.replaceChildren()
    if (action.subtitle) {
      if (action.voice) play(voice, action.voice)
      if (!(await write(action.subtitle, ticket))) return
    }
    if (action.wait && !(await sleep(action.wait, ticket))) return
  }
  if (!(await finishTalk(ticket))) return
  playing = 0
  advance()
}
// What the effects over a picture need to know. They grow with it when the camera comes closer, but always about the
// middle of the screen. Measured from a recording.
const blowing = () => {
  const picture = $('background')
  const zoom =
    picture.dataset.shape < 16 / 9
      ? (picture.getBoundingClientRect().width / $('scenery').getBoundingClientRect().width) * VISIBLE
      : 1
  return { volume: Number(prefs.effects), zoom: zoom || 1, still: prefs.reduce }
}
// Whether someone on screen is seen over the radio.
// Flashes and flickering are left out for those who want less motion.
const setOff = (view = state) =>
  prefs.reduce || state.anim ? [] : [...Object.values(view.cast).flatMap(({ mark }) => mark ?? []), ...(view.marks ?? [])]
// Where the characters stand, for their emotes.
const spots = (view = state) =>
  Object.fromEntries(
    [...Object.entries(view.leaving ?? {}), ...Object.entries(view.cast)].map(([slot, { position = Number(slot), close, enters, exit, goes, action }]) => [
      slot,
      {
        place: PLACES[position - 1] ?? 0,
        scale: close ? CLOSER : 1,
        from: SLIDES[enters]?.[slot - 1],
        to: goes ? undefined : SLIDES[exit]?.[slot - 1],
        motion: goes && exit ? '' : window.motions.has(exit) ? exit : action,
      },
    ]),
  )
// Nothing over the picture any more.
function calm() {
  window.emotes?.clear()
  window.weather?.show([])
  window.weather?.burst([], undefined, true)
}
const onAir = () => !state.anim && [state.cast, state.leaving ?? {}].some((group) => Object.values(group).some((actor) => actor.radio))
let zoom = 1 // How much closer the animated scene on screen is shown.
const liveOptions = () => ({
  zoom,
  language: prefs.language,
  volume: Number(prefs.voice),
  // A line with its own recording takes priority over the scene's voice.
  muted: !voice.paused,
})
function options(text) {
  if (!/^\s*\[n?s\d*\]/i.test(text) && !text?.includes('[as1]')) return []
  return [...text.matchAll(/\[[na]?s(\d*)\]\s*([\s\S]*?)(?=\[[na]?s\d*\]|$)/gi)].map((m) => ({
    id: Number(m[1]),
    text: m[2].trim(),
  }))
}
function snapshot(done = false) {
  save(current.id, {
    at: state.at,
    battleAt: battleAt >= 0 ? battleAt : undefined,
    battleSteps: battleSteps || undefined,
    done: done || !!read(current.id, null)?.done,
    answers: history.filter((x) => x.answer).map((x) => x.answer),
    origin: storyOrigin,
  })
  save('last', current.id)
}
function storySteps(groups, { battle, groups: ids }) {
  const sequence = []
  battleAt = -1
  battleSteps = 0
  for (let i = 0; i <= groups.length; i++) {
    if (battle && i === (battle.boundary ?? 0)) {
      battleAt = sequence.length
      battleSteps = 2
      const message = battle.opponent
        ? 'Your students fought ' + battle.opponent + '.'
        : 'Your students engaged the enemy.'
      sequence.push(
        { battle: true, text: message, sound: battle.sound, wait: 2700 },
        { battle: true, result: true, text: battle.defeat ? 'Defeat' : 'Victory', wait: 3800 },
      )
    }
    if (i < groups.length) sequence.push({ reset: true, group: Number(ids[i]) }, ...groups[i])
  }
  return sequence
}

async function openStory(ep, resume = false) {
  const origin =
    isRelationship(ep) && thread?.book === ep.book ? { id: thread.id, view: chatView } : null
  $('modal').close()
  stopPreloading()
  stopMedia()
  ++frameId
  presenting = true
  $('stage').setAttribute('aria-busy', 'true')
  const ticket = ++request
  let parts
  try {
    parts = await Promise.all(ep.groups.map((id) => load('scenes/' + id)))
  } catch (error) {
    if (ticket === request) presentationReady()
    throw error
  }
  if (ticket !== request) return
  window.live?.hide()
  calm()
  window.emotes?.load()
  $('background').style.backgroundImage = 'none' // Not the picture the last story ended on.
  steps = storySteps(parts, ep)
  current = ep
  storyOrigin = origin
  $('exit').textContent = origin ? '‹ MomoTalk' : '‹ Library'
  auto = false
  $('auto').classList.remove('on')
  $('reader').hidden = false
  $('library').hidden = true
  $('stage').classList.remove('clean')
  state = initial()
  history = []
  const saved = resume ? read(ep.id, null) : null
  // Keep old saves on the same line across imports that add or move a battle.
  const savedBattleSteps = saved?.battleSteps ?? (saved?.battleAt >= 0 ? 2 : 0)
  if (saved && (saved.battleAt !== battleAt || savedBattleSteps !== battleSteps)) {
    const inBattle = saved.battleAt >= 0 &&
      saved.at >= saved.battleAt && saved.at < saved.battleAt + savedBattleSteps
    if (saved.battleAt >= 0 && saved.at >= saved.battleAt + savedBattleSteps)
      saved.at -= savedBattleSteps
    else if (inBattle) saved.at = saved.battleAt
    if (battleAt >= 0 && saved.at >= battleAt && !(inBattle && saved.at === battleAt))
      saved.at += battleSteps
  }
  advance(undefined, true)
  let choice = 0
  while (saved && state.at < saved.at && state.at < steps.length) {
    const answer = options(steps[state.at].text).length ? saved.answers[choice++] : undefined
    advance(answer, true)
  }
  if (state.at >= steps.length) return finish()
  // As in the game, an animated scene cannot be resumed partway: go back to where it begins.
  const start = sceneStart(history.length - 1)
  if (start < history.length - 1) {
    history.length = start + 1
    delete history[start].answer
    state = structuredClone(history[start])
  }
  await render()
}
function presentationReady() {
  presenting = false
  $('stage').setAttribute('aria-busy', 'false')
}
function stopTimer() {
  clearTimeout(timer)
}
// Going on within a passage that plays by itself keeps its subtitles and voice until something replaces them.
function stopMedia(keep = false, passing = false) {
  stopTimer()
  playing = 0
  if (!keep) late = 0
  if (!keep) $('captions').replaceChildren()
  $('veil').style.opacity = $('former').style.opacity = 0
  hurried = false
  clearInterval(typing)
  typing = null
  if (!passing) clearTimeout(locationTimer)
  voice.onended = null
  if (!passing) fx.pause()
  if (!keep) voice.pause()
  sound.pause()
  $('film').pause()
  $('film').hidden = $('cutscene').hidden = true
}
function play(audio, path) {
  audio.src = '/' + path
  audio.play().catch(() => {
    if (audio === bgm && !current && prefs.menuMusic && bgm.dataset.track === 'theme_12.ogg')
      delete bgm.dataset.track
  })
}
function music(path) {
  if (bgm.dataset.track === path) return
  bgm.dataset.track = path
  bgm.pause()
  if (path && path !== 'mute.ogg') play(bgm, 'music/' + path)
}
// Whether the next beat would cut off the animation that is speaking now.
function leavesAnimation() {
  for (let i = state.at + 1; i < steps.length; i++) {
    const s = steps[i]
    if (s.reset) break
    if (s.branch && s.branch !== state.branch) continue
    if (s.bg) return s.bg !== state.bg || (s.anim || '') !== state.anim
    if (s.text) return false
  }
  return true
}
function schedule() {
  stopTimer()
  if (!current || presenting || state.timeline || $('modal').open || typing || !$('choices').hidden || !$('film').hidden)
    return
  const s = steps[state.at]
  if (!s) return
  if (s.battle) {
    timer = setTimeout(() => {
      // Keep playing with hidden controls, then restore the dialogue UI.
      if (s.result) $('stage').classList.remove('clean')
      advance()
    }, s.wait)
    return
  }
  // The card in place of a cutscene stays until the reader goes on.
  if (isCutscene(s)) {
    if (auto) timer = setTimeout(() => next(true), 3000)
    return
  }
  // A line on a plain picture that continues a scene playing by itself does not wait for the reader either.
  const rolling = state.rolling && s.timed
  if (!s.text || auto || rolling) {
    const proceed = () => {
      if (voice.paused || voice.ended || (state.cinema && !s.text)) next(true)
      else
        voice.onended = () => {
          if ((auto || rolling) && !$('modal').open) next(true)
        }
    }
    timer = setTimeout(
      () => {
        const left = auto && leavesAnimation() ? talking() : 0
        if (left > 0) timer = setTimeout(proceed, left)
        else proceed()
      },
      !s.text
        ? resting(state)
        : Math.max(1450, display(s.text).length * 27, rolling ? Math.max(1900, pauseAfter(state.at)) : 0),
    )
  }
}
// Characters appear out of black and leave into it, evenly in linear light.
const FADING = 700
function fadeActor(img, leaves, from = 0) {
  if (img.classList.contains('black') && !leaves) return
  const white = img.classList.contains('white')
  const own = img.classList.contains('black') ? 0 : img.classList.contains('dim') && !white ? DIMMED : 1
  const shades = Array.from({ length: 21 }, (_, i) => {
    const light = (1 - Math.cos((Math.PI * i) / 20)) / 2
    const shade = light <= 0.0031308 ? light * 12.92 : 1.055 * light ** (1 / 2.4) - 0.055
    const left = (own * shade).toFixed(4)
    return { filter: white ? `brightness(0) invert(${left}) url('#linear')` : `brightness(${left})` }
  })
  const fading = img.animate(leaves ? shades.reverse() : shades, { duration: FADING, id: 'fade', fill: leaves ? 'forwards' : 'none' })
  fading.currentTime = from
  if (leaves) fading.onfinish = () => img.remove()
}
// Or they slide in from the side and out to it. Where that begins and ends for each place is set in the game's own
// screen, as are the time and the easing, which moves from place to place share (see #cast img in style.css).
const SLIDES = {
  al: [3500, 3200, 2331, 3000, 3000],
  ar: [-2500, -2333, -3000, -3000, -3000],
  dl: [-3000, -3000, -3000, -3000, -3000],
  dr: [3500, 3200, 3000, 3200, 3200],
}
const across = (x) => 50 + (x + ASIDE) / 29.6 + '%'
function slideActor(img, way, leaves) {
  const left = across(SLIDES[way][img.dataset.slot - 1] ?? 0)
  const sliding = img.animate(leaves ? { left: [getComputedStyle(img).left, left] } : { left: [left, img.style.left] }, {
    duration: 600,
    easing: 'cubic-bezier(0.3333, 0.6667, 0.6667, 1)',
    id: 'slide',
    fill: leaves ? 'forwards' : 'none',
  })
  if (leaves) sliding.onfinish = () => img.remove()
}
const DIMMED = 2 / 3 // As in style.css.
function commitCast(actors) {
  const cast = $('cast')
  const keep = new Set()
  for (const fresh of actors) {
    const previous = [...cast.children].find(
      (img) => img.dataset.slot === fresh.dataset.slot && img.dataset.model === fresh.dataset.model,
    )
    // Already gone by the end of a pause.
    if (fresh.dataset.leaves && fresh.dataset.goes && !previous?.dataset.leaves) continue
    const img = previous?.src === fresh.src ? previous : fresh
    const target = fresh.style.left
    const running = (kind) => previous?.getAnimations().find(({ id, playState }) => id === kind && playState === 'running')
    const under = running('fade'),
      moving = running('motion')
    if (img === previous) {
      if (!fresh.dataset.goes) under?.cancel()
      img.className = fresh.className
      img.style.cssText = fresh.style.cssText
    } else if (previous) {
      // A new expression can arrive on the same beat as a move. Decode first,
      // then start its transition from the actor's current on-screen position.
      fresh.style.left = getComputedStyle(previous).left
      cast.replaceChild(fresh, previous)
      fresh.getBoundingClientRect()
      fresh.style.left = target
    } else cast.append(img)
    const { leaves, enters, goes, motion } = fresh.dataset
    if (motion) {
      moving?.cancel()
      window.motions.play(img, motion)
      img.dataset.motion = motion
    } else if (moving && img !== previous) {
      // A new expression does not cut a motion short.
      window.motions.play(img, previous.dataset.motion, { from: moving.currentTime })
      img.dataset.motion = previous.dataset.motion
    }
    if (leaves) {
      if (!img.dataset.leaves || !goes) {
        if (SLIDES[leaves]) slideActor(img, leaves, true)
        else if (window.motions.has(leaves)) window.motions.play(img, leaves, { keep: true }).onfinish = () => img.remove()
        else fadeActor(img, true)
      }
      img.dataset.leaves = leaves
    } else if (enters) SLIDES[enters] ? slideActor(img, enters, false) : fadeActor(img, false)
    else if (under && img !== previous && fresh.dataset.goes) fadeActor(img, false, under.currentTime)
    keep.add(img)
  }
  for (const img of [...cast.children]) if (!keep.has(img)) img.remove()
}
let preloadController
const preloaded = new Map()
let preloadedPixels = 0
function stopPreloading() {
  preloadController?.abort()
}
function upcomingAssets() {
  if (options(steps[state.at]?.text).length || steps[state.at]?.video) return []
  const preview = structuredClone(state)
  preview.popup = ''
  for (const actor of Object.values(preview.cast)) actor.close = false
  const assets = new Set()
  let count = 0
  const height = $('stage').clientHeight * TALL
  for (let i = state.at + 1; i < steps.length && count < 3; i++) {
    const step = steps[i]
    if (step.reset) {
      preview.cast = {}
      preview.branch = 0
      continue
    }
    if (step.branch && step.branch !== preview.branch) continue
    if (step.video) break
    if (step.battle) {
      if (current.battle.badge) assets.add('/images/' + current.battle.badge)
      count++
      continue
    }
    if (step.bg) {
      preview.bg = step.bg
    }
    if (step.popup) preview.popup = step.popup
    direct(step, preview)
    if (step.type === 'place') continue
    if (!step.text && !pauses(i, preview)) continue
    assets.add('/images/' + preview.bg)
    if (preview.popup) assets.add('/images/' + preview.popup)
    for (const actor of Object.values(preview.cast)) {
      const face = /^[a-zA-Z0-9_-]+$/.test(actor.face) ? actor.face : '01'
      assets.add(portraitSource(actor.model, face, height * (actor.close ? CLOSER : 1)))
      actor.close = false
    }
    if (step.text || step.bg) count++
    preview.popup = ''
    // Future commands depend on the response. Continue warming after it is chosen.
    if (options(step.text).length) break
  }
  return [...assets].map((path) => new URL(path, location.href).href)
}
function preloadNext(stamp) {
  stopPreloading()
  const controller = (preloadController = new AbortController())
  const assets = upcomingAssets()
  setTimeout(async () => {
    // Load in reading order, one at a time. Advancing invalidates the remaining
    // work so speculative renders cannot queue ahead of the visible line.
    for (const url of assets) {
      if (stamp !== frameId || !current || controller.signal.aborted) return
      if (preloaded.has(url)) continue
      const img = new Image()
      img.fetchPriority = 'low'
      const cancel = () => img.removeAttribute('src')
      controller.signal.addEventListener('abort', cancel, { once: true })
      try {
        img.src = url
        await img.decode()
        if (controller.signal.aborted) return
        preloaded.set(url, img)
        preloadedPixels += img.naturalWidth * img.naturalHeight
        // Keep decoded images around for fast swaps with a bounded memory cost.
        while (preloadedPixels > 32000000 && preloaded.size > 1) {
          const oldest = preloaded.keys().next().value
          const image = preloaded.get(oldest)
          preloadedPixels -= image.naturalWidth * image.naturalHeight
          preloaded.delete(oldest)
        }
      } catch {
      } finally {
        controller.signal.removeEventListener('abort', cancel)
      }
    }
  }, 0)
}
// The pictures of the characters on screen.
function figures({ cast, leaving }) {
  const gone = prefs.reduce ? {} : (leaving ?? {})
  return [...Object.entries(gone), ...Object.entries(cast)].map(([slot, a]) => {
    const face = /^[a-zA-Z0-9_-]+$/.test(a.face) ? a.face : '01'
    const img = element('img')
    img.alt = ''
    img.dataset.slot = slot
    if (a.action && !prefs.reduce) img.dataset.motion = a.action
    portrait(img, a.model, face, $('stage').clientHeight * TALL * (a.close ? CLOSER : 1))
    const place = (a.position ?? Number(slot)) - 1
    img.style.left = across(PLACES[place])
    // Whoever was named later in the script stands in front, or else whoever is nearer to the middle.
    img.style.zIndex = String((a.depth || 0) * 10 + ([1, 3, 5, 4, 2][place] ?? 1))
    img.classList.toggle('dim', !!a.dim)
    img.classList.toggle('black', !!a.black)
    img.classList.toggle('white', !!a.white)
    img.classList.toggle('radio', !!a.radio)
    img.classList.toggle('closeup', !!a.close)
    if (a.goes) img.dataset.goes = 1
    if (gone[slot] === a) img.dataset.leaves = a.exit
    else if (a.enters && !prefs.reduce) img.dataset.enters = a.enters
    return img
  })
}
async function render(fade = null, onward = false, passing = false, first = null) {
  stopMedia(onward, passing)
  const stamp = ++frameId
  // A timed sequence shows no dialogue box; playTimeline draws its subtitles.
  const s = state.timeline ? {} : steps[state.at],
    view = history.at(-1),
    said = !s?.text && state.said !== undefined ? steps[state.said] : null
  if (!s) return
  presenting = true
  $('stage').setAttribute('aria-busy', 'true')
  if (prefs.reduce || !fade) fade = first = null
  const actors = figures(state),
    before = first && figures(first)
  const background = image('images/' + (state.timeline?.bg ?? state.bg))
  flashes = new Map(
    (state.timeline?.actions ?? []).flatMap(({ picture }) => (picture ? [[picture, image('images/' + picture)]] : [])),
  )
  const popup = state.popup ? image('images/' + state.popup) : null
  const badge = s.result && current.battle.badge ? image('images/' + current.battle.badge) : null
  const loaded = Promise.allSettled([
    storyFonts,
    badge?.decode(),
    ...[...actors, ...(before ?? []), background, ...flashes.values(), ...(popup ? [popup] : [])].map((img) => img.decode()),
  ])
  // Music changes as soon as the fade begins.
  if (fade && (isCutscene(s) || !footage(s))) music(state.timeline?.music ?? state.music)
  if (fade && !fade.cross && !(await veil(true, fade, fade.out, stamp))) return
  await loaded
  if (stamp !== frameId || !current || state.at !== view.at) return
  if (s.battle && !s.result && !s.battleVideoFailed) {
    delete s.battleVideo
    try {
      const response = await fetch('/battlevideos/' + encodeURIComponent(current.id), { method: 'HEAD', cache: 'no-store' })
      if (response.status === 200) s.battleVideo = current.id
      else if (response.status !== 204) console.error('Battle video lookup failed:', response.status, current.id)
    } catch (error) {
      console.error('Battle video lookup failed:', current.id, error)
    }
    if (stamp !== frameId || !current || state.at !== view.at) return
  }
  // Commit the prepared visuals, motion, audio and text in one browser frame.
  // Image rendering or LAN transfer latency can delay the beat, never its
  // character update relative to dialogue that has already started.
  commitCast(before ?? actors)
  if (!fade) presentationReady()
  snapshot()
  $('back').disabled = history.length < 2
  $('progress').value = (state.at + 1) / steps.length
  $('battle').hidden = !s.battle
  if (s.battle) {
    // Nothing of the scene before it stays, and the curtain it may have ended on lifts at once.
    window.live?.hide()
    calm()
    $('veil').style.opacity = $('former').style.opacity = 0
    presentationReady()
    $('dialogue').hidden = $('choices').hidden = $('popup').hidden = $('location').hidden = true
    if (s.battleVideo) {
      $('battle').hidden = true
      music('')
      $('film').hidden = false
      play($('film'), 'battlevideos/' + s.battleVideo)
      return
    }
    $('battleText').textContent = steps[battleAt].text
    $('battleResult').replaceChildren()
    music(s.result ? current.battle.music || '' : '')
    if (s.result) {
      if (badge?.naturalWidth) {
        badge.alt = s.text
        $('battleResult').append(badge)
      } else $('battleResult').textContent = s.text
    } else if (s.sound && prefs.effects > 0) play(fx, 'effects/' + s.sound)
    schedule()
    preloadNext(stamp)
    return
  }
  if (fade?.cross) {
    // As it was, wherever the camera had got to.
    const old = $('background'),
      image = $('former').firstElementChild
    image.style.cssText = old.style.cssText
    image.style.transform = getComputedStyle(old).transform
    image.picture = old.picture
    $('former').style.opacity = 1
  }
  paintBackground(background)
  if (actors.some((img) => img.classList.contains('white'))) blendWhite()
  aim(state.view ?? state.camera, state.pan)
  const opened = first ?? state
  if (opened.shake) shake()
  window.weather?.show(prefs.reduce ? [] : (state.timeline?.weather ?? state.weather ?? []), blowing, onAir())
  const react = (view) => {
    window.weather?.burst(setOff(view), blowing, prefs.reduce || !!state.anim)
    window.emotes?.show(view.emotes ?? [], spots(view), { volume: Number(prefs.effects), still: prefs.reduce })
  }
  react(opened)
  $('captions').replaceChildren(...(state.timeline?.captions ?? state.captions).map((line) => caption(line, true)))
  if (prefs.reduce) window.live?.hide()
  else {
    if (state.timeline && state.timeline.anim !== RESTING) window.live?.restart()
  }
  zoom = state.zoom || 1
  const shown = prefs.reduce
    ? null
    : window.live?.show(state.bg, state.timeline?.anim ?? state.anim, liveOptions)
  $('popup').hidden = !state.popup
  if (state.popup) $('popup').src = '/images/' + state.popup
  if (view.place || !passing) {
    clearTimeout(locationTimer)
    $('location').hidden = !view.place
    $('location').textContent = display(view.place)
    locationTimer = setTimeout(() => ($('location').hidden = true), 2600)
  }
  const film = footage(s)
  const roll = () => {
    $('film').hidden = false
    play($('film'), film[0])
    if (film[1]) play(sound, film[1])
  }
  // Films have music of their own. The story's goes on through cutscenes.
  music(film && !isCutscene(s) ? '' : (state.timeline?.music ?? state.music))
  // A cutscene begins once the fade before it is over.
  if (film && !(fade && isCutscene(s))) roll()
  if (opened.effect && prefs.effects > 0) play(fx, 'effects/' + opened.effect)
  if (fade) {
    // Text and pauses begin only once the new picture is fully there.
    $('dialogue').hidden = $('choices').hidden = true
    await Promise.resolve(shown).catch(() => {})
    if (stamp !== frameId) return
    if (!(await (fade.cross ? melt(fade, fade.out, stamp) : veil(false, fade, fade.in, stamp)))) return
    if (first) {
      commitCast(actors)
      react(state)
      if (state.shake && !first.shake) shake()
      if (state.effect && state.effect !== first.effect && prefs.effects > 0) play(fx, 'effects/' + state.effect)
    }
    if (film && isCutscene(s)) roll()
    presentationReady()
  }
  const clip = spoken(s)
  if (clip) {
    window.live?.hush()
    play(voice, clip)
  }
  const text = display((said ?? s).text)
  const choices = options(text)
  $('choices').hidden = !choices.length
  $('choices').replaceChildren(...choices.map((c) => button(c.text, () => advance(c))))
  if (text.includes('[as1]')) $('choices').prepend(element('strong', text.split('[as1]')[0]))
  $('dialogue').hidden = !!choices.length || !text
  const centered =
    ['title', 'next'].includes(s.type) || (s.type === 'caption' && !state.bg.endsWith('.webp'))
  $('dialogue').classList.toggle('center', centered)
  $('dialogue').dataset.type = s.type || ''
  $('dialogue').classList.toggle('smooth', centered && s.timed?.style === 'smooth')
  const parts = centered && s.type !== 'caption' ? text.split(';') : [text]
  $('speaker').textContent = parts.length > 1 ? parts.shift() : display((said ?? s).name)
  $('club').textContent = display((said ?? s).club)
  const line = $('line'),
    full = parts.join(';')
  line.style.fontSize = ''
  line.textContent = full
  if (centered && s.timed?.parts.some((part) => part.colour))
    line.replaceChildren(...s.timed.parts.map((part) => coloured(named(part.text), part.colour)))
  if (!centered && !choices.length && text) {
    const style = getComputedStyle(line)
    const limit = parseFloat(style.maxHeight)
    const baseSize = parseFloat(style.fontSize)
    let size = baseSize
    while (line.scrollHeight > limit + 1 && size > baseSize * 0.55) {
      size -= baseSize * 0.03
      line.style.fontSize = (size / $('stage').clientWidth) * 100 + 'cqw'
    }
  }
  if (!centered && !choices.length && text && !said && Number(prefs.speed) > 0 && !prefs.reduce) {
    let n = 0
    line.textContent = ''
    typing = setInterval(() => {
      line.textContent = full.slice(0, ++n)
      if (n >= full.length) {
        clearInterval(typing)
        typing = null
        schedule()
      }
    }, Number(prefs.speed))
  }
  schedule()
  preloadNext(stamp)
  if (state.timeline) {
    const timeline = state.timeline
    // Start the clock only once the rig is on screen.
    await Promise.resolve(shown).catch((error) => console.warn('Animated scene unavailable', error))
    if (stamp === frameId && current) playTimeline(timeline, stamp)
  }
}
// Whether this passes by itself, without a line.
const silent = (view) => !view.timeline && !steps[view.at].text && !steps[view.at].video && !steps[view.at].battleVideo
// The same within an animated scene, where the reader cannot hurry it either.
const moment = (view) => !!view.anim && !prefs.reduce && silent(view)
// How long a silent beat stays. Scripts also fade from white to white, or from black to black, to stay there longer.
// If a line or a pause follows, that beat draws the fade itself.
function resting(view) {
  const { wait = 0 } = steps[view.at]
  let ms = 0
  if (!['bg_white.jpg', 'bg_black.jpg'].includes(view.bg)) return wait
  for (let i = view.at + 1; i < steps.length; i++) {
    const s = steps[i]
    if (s.branch && s.branch !== view.branch) continue
    if (s.bg && s.bg !== view.bg) return wait + ms
    if (s.reset || s.text || s.video || s.wait) return wait
    if (s.bg && s.fade) ms += s.fade.out + s.fade.in
  }
  return wait
}
// The script's pauses between a line and whatever comes next.
function pauseAfter(at) {
  let sum = 0
  for (const part of steps[at].timed?.parts || []) sum += part.wait || 0
  for (let i = at + 1; i < steps.length; i++) {
    const s = steps[i]
    if (s.branch && s.branch !== state.branch) continue
    if (s.reset || s.text || s.bg || s.video) break
    sum += s.wait || 0
  }
  return sum
}
function next(due = false) {
  if (presenting) hurried = true
  if (!current || presenting || $('modal').open || state.at >= steps.length) return
  if ($('stage').classList.contains('clean')) {
    $('stage').classList.remove('clean')
    return
  }
  if (typing) {
    clearInterval(typing)
    typing = null
    $('line').textContent = display(steps[state.at].text)
    schedule()
    return
  }
  // Animated scenes and films move on by themselves, and must not be skipped while they load either.
  if (state.timeline ? state.anim || state.cinema : !due && moment(state)) return
  // The same goes for cutscenes. One that the browser has paused goes on with a click.
  const film = $('film')
  if (!due && !film.hidden && !film.ended && isCutscene(steps[state.at])) {
    if (film.paused) film.play().catch(() => {})
    return
  }
  if ($('choices').hidden) advance(undefined, false, !due && silent(state))
}
// Where the animated scene around this point of the history begins.
function sceneStart(index) {
  const { bg, anim } = history[index]
  while (index > 0 && anim && history[index - 1].anim && history[index - 1].bg === bg) index--
  return index
}
function seek(index) {
  if (index < 0) return
  // Scenes that play by themselves start over, opening included. Others go back line by line.
  const start = sceneStart(index)
  if (history[start].anim && history[start].timeline) {
    index = start
    window.live?.hide()
    if (!prefs.reduce) window.live?.cover()
  }
  history.length = index + 1
  delete history.at(-1).answer
  state = structuredClone(history.at(-1))
  $('modal').close()
  render()
  state.place = ''
}
// To the line before this one. Moments without a line would only play forward again.
function back() {
  let index = history.length - 2
  while (index > 0 && silent(history[index])) index--
  seek(index)
}
async function exit() {
  const origin = storyOrigin
  const completed = current && read(current.id, null)?.done
  stopMedia()
  stopPreloading()
  music('')
  current = null
  storyOrigin = null
  window.live?.hide()
  zoom = 1 // The MemoLobbies tab draws with it too.
  calm()
  ++frameId
  ++request
  presentationReady()
  $('reader').hidden = true
  $('library').hidden = false
  $('modal').close()
  if (origin && byId.has(origin.id)) {
    if (completed) save('last', origin.id)
    const conversation = byId.get(origin.id)
    selection = {
      category: 'MomoTalk',
      book: conversation.book,
      chapter: origin.view === 'stories' ? 'Relationship Stories' : 'Messages',
    }
  }
  updateResume()
  const pos = $('episodes').scrollTop
  await renderLibrary()
  $('episodes').scrollTop = pos
}
function finish() {
  stopMedia()
  stopPreloading()
  ++frameId
  presentationReady()
  music('')
  snapshot(true)
  if (storyOrigin) {
    exit()
    return
  }
  const area = modal('Episode complete')
  const following = list[list.indexOf(current) + 1]
  area.append(element('p', current.title))
  if (following && list.includes(current))
    area.append(button('Next  ›  ' + following.title, () => openStory(following), 'gold'))
  area.append(
    button('Replay', () => openStory(current)),
    button('Back to library', exit),
  )
}
$('film').onended = () => {
  // Hidden controls would hold the story up here.
  if (!$('modal').open) $('stage').classList.remove('clean')
  next(true)
}
// No recording of this cutscene, or one that the browser cannot play.
$('film').onerror = () => {
  const s = current && steps[state.at]
  if (!s || $('film').hidden) return
  if (s.battleVideo) {
    console.error('User-provided battle video could not be played:', s.battleVideo)
    delete s.battleVideo
    s.battleVideoFailed = true
    render()
    return
  }
  if (!isCutscene(s)) return
  $('film').hidden = true
  $('cutscene').hidden = false
  schedule()
}
$('stage').onclick = (e) => {
  if (e.target.closest('button')) return
  if (current && (isCutscene(steps[state.at]) || steps[state.at]?.battleVideo)) next(true)
  else next()
}
$('exit').onclick = exit
$('back').onclick = back
$('hide').onclick = () => $('stage').classList.toggle('clean')
$('auto').onclick = () => {
  auto = !auto
  $('auto').classList.toggle('on', auto)
  schedule()
}
$('log').onclick = () => {
  const area = modal('Story log')
  history.forEach((v, i) => {
    let s = steps[v.at]
    if (v.timeline) {
      const lines = v.timeline.actions.filter((a) => a.subtitle)
      s = { text: lines.map((a) => a.subtitle.parts.map((p) => p.text || '').join('')).join('\n') }
    }
    if (!s.text) return
    const item = button(display(v.answer?.text || s.text), () => seek(i), 'history')
    if (s.name) item.prepend(element('b', s.name + '  '))
    area.append(item)
  })
  area.scrollTop = area.scrollHeight
}
document.addEventListener('keydown', (e) => {
  if (!current || $('modal').open) return
  if (!$('choices').hidden) {
    if (['1', '2', '3', '4'].includes(e.key))
      $('choices').querySelectorAll('button')[Number(e.key) - 1]?.click()
    if (['Enter', ' '].includes(e.key) && e.target.closest('#choices')) return
  }
  if ([' ', 'ArrowRight', 'Enter'].includes(e.key)) {
    e.preventDefault()
    // Holding the key runs through ordinary text, but not through an animated scene.
    if (!(e.repeat && state.anim)) next()
  }
  if (e.key === 'ArrowLeft') back()
  if (e.key === 'Escape') exit()
  if (e.key.toLowerCase() === 'h') $('hide').click()
})
$('modal').oncancel = (e) => {
  if (current && state.at >= steps.length) {
    e.preventDefault()
    exit()
  }
}
Promise.all([load('library'), load('video/index'), loadPrefs()]).then(([data, films]) => {
  settings()
  episodes = data.map((ep) => ({
    ...ep,
    category: ep.category === 'Relationships' ? 'MomoTalk' : ep.category,
    kind: ep.kind || (isChat(ep) ? 'chat' : isRelationship(ep) ? 'relationship' : undefined),
  }))
  videos = films
  byId = new Map(episodes.map((e) => [e.id, e]))
  renderLibrary(true)
  updateResume()
})

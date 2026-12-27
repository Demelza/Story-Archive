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
const prefs = read('prefs', {
  username: '',
  volume: 0.22,
  effects: 0.32,
  voice: 0.8,
  language: 'both',
  speed: 22,
  reduce: false,
})
const display = (s) =>
  (s || '').replace(/\[USERNAME\]\s*/gi, prefs.username ? prefs.username + ' ' : '').trim()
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
function image(path, cls) {
  let img = element('img', '', cls)
  img.alt = ''
  img.src = '/' + path
  return img
}
function portraitSource(model, face, height) {
  const pixels = height * (window.devicePixelRatio || 1)
  const size = [832, 1248, 1664, 2496, 3328].find((n) => n + 1 >= pixels) || 3328
  return '/pose/' + model + '/' + face + '.webp?height=' + size + '&v=2'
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
const isChat = (ep) => ep?.kind === 'chat' || (ep?.id.startsWith('t') && !ep.groups.length)
const isRelationship = (ep) => ep?.kind === 'relationship' || ep?.id.startsWith('r')
let current,
  thread,
  storyOrigin,
  chatView = 'messages',
  request = 0,
  steps = [],
  battleAt = -1,
  history = [],
  state,
  auto = false,
  typing,
  timer,
  locationTimer,
  frameId = 0,
  presenting = false
prefs.effects ??= 0.32
const fx = new Audio(),
  bgm = new Audio(),
  voice = new Audio()
bgm.loop = true
function settings() {
  bgm.volume = Number(prefs.volume)
  storyVideo.volume(prefs.volume)
  fx.volume = Number(prefs.effects)
  storySounds.volume()
  voice.volume = Number(prefs.voice)
  document.body.classList.toggle('reduce', prefs.reduce)
}
function modal(title) {
  stopTimer()
  storyVideo.pause()
  $('modalTitle').textContent = title
  $('content').replaceChildren()
  $('modal').showModal()
  return $('content')
}
$('close').onclick = () => $('modal').close()
$('modal').onclose = () => {
  storyVideo.resume()
  if (current) schedule()
}
for (let b of document.querySelectorAll('.settings'))
  b.onclick = () => {
    const area = modal('Settings')
    area.append($('prefs').content.cloneNode(true))
    for (let key of Object.keys(prefs)) {
      const input = $(key),
        attr = key === 'reduce' ? 'checked' : 'value'
      input[attr] = prefs[key]
      input.oninput = () => {
        prefs[key] = input[attr]
        save('prefs', prefs)
        settings()
        if (key === 'language') {
          lobby.cancelSpeech()
          speech.stop()
          if (current && !steps[state.at]?.battle && $('film').hidden) music(storyMusic(), true)
        }
        if (key === 'reduce' && current && steps[state?.at] && $('film').hidden) render()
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
  selection = { category: ep.category, book: ep.book, chapter: ep.chapter }
  return renderLibrary(true)
}
const art = {
  '1.': ['bg_abydoscouncilroom', 'shiroko'],
  '2.': ['bg_view_sky', 'aris'],
  '3.': ['bg_view_sky2', 'hihumi'],
  '4.': ['bg_view_schale', 'miyako'],
  '5.': ['bg_view_sky2', 'ch0222'],
  '6.': ['bg_view_sky', 'saori'],
  'Final:': ['bg_view_schale_erode', 'shiroko'],
  Prologue: ['bg_aronaroom', 'arona'],
}
async function renderLibrary(scroll = false) {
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
  if (!gallery && !$('memo').hidden) lobby.close()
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
  const shelves = Map.groupBy(all, (e) => e.category + '|' + e.book)
  let key = cat + '|' + selection.book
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
  const chapters = distinct(group.map((e) => e.chapter))
  if (first.category === 'MomoTalk') {
    if (!['Messages', 'Relationship Stories'].includes(selection.chapter)) selection.chapter = 'Messages'
  } else if (!chapters.includes(selection.chapter)) selection.chapter = chapters[0]
  if (!q) save('shelf', selection)
  for (const [id, items] of shelves) {
    const e = items[0],
      student = e.category === 'MomoTalk'
    const b = button(
      '',
      () => {
        selection = { category: e.category, book: e.book }
        renderLibrary()
      },
      'book' + (id === key ? ' selected' : '') + (student ? ' student' : ''),
    )
    const thumb = e.art || e.icon
    const pic = thumb ? image('covers/' + thumb) : element('div', e.book[0], 'placeholder')
    pic.loading = 'lazy'
    const title = element('span', e.book)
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
  const [background, model] = art[first.book.split(' ')[0]] || ['bg_view_schale', '']
  const event = first.category === 'Events' && first.art
  $('banner').style.backgroundImage =
    'url("/' + (event ? 'covers/' + first.art : 'images/' + background + '.jpg') + '")'
  const lead = $('lead')
  const cast = first.icon
    ? first.icon.replace(/^(student|npc)_portrait_/, '').replace('.webp', '')
    : model
  lead.hidden = !cast
  lead.onerror = () => (lead.hidden = true)
  if (cast) portrait(lead, cast + '_spr', '01', lead.getBoundingClientRect().height)
  $('chapter').replaceChildren(...chapters.map((c) => new Option(c, c, false, c === selection.chapter)))
  $('chapter').onchange = () => {
    selection.chapter = $('chapter').value
    if (!q) save('shelf', selection)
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
      el.append(
        element('b', q ? '›' : String(i + 1).padStart(2, '0')),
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

// Apply commands up to a visible beat. Capture the stage at each stop for back/log.
const initial = () => ({
  ...scenery.initial(),
  at: -1,
  cast: {},
  leaving: {},
  branch: 0,
  bg: 'bg_black.jpg',
  lobby: null,
  illustration: null,
  music: '',
  effects: [],
  popup: '',
  place: '',
})
function cue(c, scene = state) {
  const slot = c.slot || 0
  if (c.action === 'hide' && !slot) {
    scene.cast = {}
    scene.leaving = {}
    return
  }
  if (c.face || c.model || c.action === 'hide') delete scene.leaving[slot]
  if (c.face || c.model) {
    if (c.model) {
      const previous = scene.cast[slot]
      const same = previous?.model === c.model
      scene.cast[slot] = {
        ...(same ? previous : { action: '', position: slot }),
        model: c.model,
        face: c.face || (same && previous.face) || '01',
        radio: !!c.radio,
        glitch: null,
        black: false,
        white: false,
      }
    } else delete scene.cast[slot]
  }
  const actor = scene.cast[slot]
  if (!actor) return
  if (c.action === 'hide') delete scene.cast[slot]
  else if (['d', 'dl', 'dr', 'falldownl', 'falldownr', 'falldownlauto'].includes(c.action)) {
    const exit = c.action === 'falldownlauto' ? 'falldownl' : c.action
    scene.leaving[slot] = { ...actor, exit }
    delete scene.cast[slot]
  } else if (['a', 'al', 'ar'].includes(c.action)) actor.enter = c.action
  else if (c.action === 'em') actor.emote = c.emote
  else if (c.action === 'sig') actor.radio = true
  else if (/^m[1-5]$/.test(c.action)) {
    // Script slots identify actors throughout a scene. Movement only changes
    // their screen position. Later expressions still address the original slot.
    actor.moved = actor.position !== Number(c.action[1])
    actor.position = Number(c.action[1])
  } else if (c.action === 'closeup') actor.close = true
  else if (c.action === 'black') actor.black = true
  else if (c.action === 'white') actor.white = true
  else if (['greeting', 'jump', 'hophop', 'shake', 'stiff'].includes(c.action)) actor.action = c.action
}
// Keep the focus through movement-only pauses. A script can also explicitly
// highlight other students alongside the speaker.
function focusCast(step) {
  const cues = step.cues || []
  const focus = step.speaker || cues.findLast((c) => c.model)?.slot
  const highlighted = cues.filter((c) => c.action === 'h').map((c) => c.slot)
  for (const [slot, actor] of Object.entries(state.cast)) {
    if (highlighted.includes(Number(slot))) actor.dim = false
    else if (focus) actor.dim = Number(slot) !== focus
  }
}
// A script can put a pause between a motion and the next line, sometimes
// clearing the stage during that gap. Give the motion its own auto-advancing
// frame without adding a row to the script or shifting saved line numbers.
function motionWait(scene, step) {
  return step.wait > 0 && !step.text && !step.video && !scene.lobby && !step.battle &&
    (scene.illustration?.lead || step.sound || step.emoteSound || scene.pan || scene.shake || scene.weatherChanged || scene.bursts.length ||
     Object.keys(scene.leaving).length > 0 || Object.values(scene.cast).some(
      (actor) => actor.action || actor.enter || actor.moved || actor.emote))
}
// A single animated background can span several sound cues, captions and
// choices. Store script time in history so Back and Continue can seek it.
function directIllustration(scene, step, at) {
  if (step.reset || step.battle || step.video || step.bg) {
    scene.illustration = step.illustration
      ? { model: step.bg.slice(0, -5), animation: step.illustration, at, offset: 0, lead: true }
      : null
  }
  const cue = scene.illustration
  if (!cue) return
  cue.offset += cue.wait || 0
  cue.wait = step.wait || 0
  if (step.text) {
    cue.lead = false
    if (step.speech) cue.spoken = true
  }
}
function resetActions(scene) {
  scene.leaving = {}
  scene.pan = null
  scene.shake = scene.weatherChanged = false
  scene.bursts = []
  for (const actor of Object.values(scene.cast)) {
    actor.action = actor.enter = actor.emote = ''
    actor.close = actor.moved = false
  }
}
function advance(choice, quiet = false) {
  if (presenting && !quiet) return
  if (state.at >= steps.length) return
  if (choice !== undefined) {
    state.branch = choice.id
    history.at(-1).answer = choice
  }
  resetActions(state)
  state.popup = ''
  let changed = false
  state.effects = []
  while (++state.at < steps.length) {
    const s = steps[state.at]
    if (!s.reset && s.branch && s.branch !== state.branch) continue
    directIllustration(state, s, state.at)
    if (s.reset) {
      Object.assign(state, scenery.initial())
      state.cast = {}
      state.leaving = {}
      state.lobby = null
      state.branch = 0
      state.place = ''
      continue
    }
    if (s.battle) {
      Object.assign(state, scenery.initial())
      state.cast = {}
      state.leaving = {}
      state.lobby = null
      state.place = ''
    }
    if (s.bg) {
      changed = state.bg !== s.bg
      if (changed) state.leaving = {}
      state.bg = s.bg
      state.place = ''
      state.lobby =
        s.lobbyAnimation && isRelationship(current)
          ? lobby.cue(steps, state.at, state.branch)
          : null
    }
    if (s.music !== undefined) {
      state.music = s.musicEnglish || s.music
      state.musicKorean = s.musicKorean
    }
    for (const cue of [...(s.before || []), s]) {
      if (cue.branch && cue.branch !== state.branch) continue
      if (cue.sound) state.effects.push({ sound: cue.sound })
      if (cue.emoteSound) state.effects.push({ emoteSound: cue.emoteSound })
    }
    if (s.popup) state.popup = s.popup
    for (const c of s.cues || []) cue(c)
    scenery.direct(state, s)
    if (s.cues || s.speaker) focusCast(s)
    if (s.type === 'place') {
      state.place = s.text
      continue
    }
    if (
      s.text ||
      s.video ||
      motionWait(state, s) ||
      (s.wait >= 750 && changed && state.bg !== 'bg_black.jpg' && !Object.keys(state.cast).length)
    ) {
      if (state.lobby && s.type === 'caption') state.lobby.caption++
      history.push(structuredClone(state))
      if (!quiet) render(true)
      state.place = ''
      return
    }
  }
  if (!quiet) finish()
}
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
    done: done || !!read(current.id, null)?.done,
    answers: history.filter((x) => x.answer).map((x) => x.answer),
    origin: storyOrigin,
  })
  save('last', current.id)
}
function storySteps(groups, battle) {
  const sequence = []
  battleAt = -1
  for (let i = 0; i <= groups.length; i++) {
    if (battle && i === (battle.boundary ?? 0)) {
      battleAt = sequence.length
      const message = battle.opponent
        ? 'Your students fought ' + battle.opponent + '.'
        : 'Your students engaged the enemy.'
      sequence.push(
        { battle: true, text: message, sound: battle.sound, wait: 2700 },
        { battle: true, result: true, text: battle.defeat ? 'Defeat' : 'Victory', wait: 3800 },
      )
    }
    if (i < groups.length) sequence.push({ reset: true }, ...groups[i])
  }
  return sequence
}

async function openStory(ep, resume = false) {
  scenery.clear()
  castView.clear()
  castView.preload()
  lobby.close()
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
  steps = storySteps(parts, ep.battle)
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
  if (saved && saved.battleAt !== battleAt) {
    if (saved.battleAt >= 0 && saved.at >= saved.battleAt)
      saved.at = Math.max(saved.battleAt, saved.at - 2)
    if (battleAt >= 0 && saved.at >= battleAt) saved.at += 2
  }
  advance(undefined, true)
  let choice = 0
  while (saved && state.at < saved.at && state.at < steps.length) {
    const answer = options(steps[state.at].text).length ? saved.answers[choice++] : undefined
    advance(answer, true)
  }
  if (state.at >= steps.length) finish()
  else await render()
}
function presentationReady() {
  presenting = false
  $('stage').setAttribute('aria-busy', 'false')
}
function stopTimer() {
  clearTimeout(timer)
  voice.onended = voice.onerror = null
}
function stopMedia(forward = false) {
  lobby.pause()
  stopTimer()
  clearInterval(typing)
  typing = null
  clearTimeout(locationTimer)
  if (!forward || steps[state.at]?.battle || steps[state.at]?.video || history.at(-2)?.bg !== state.bg)
    storySounds.stop()
  if (!forward || !speech.continues(steps[state.at])) speech.stop()
  fx.pause()
  if (!forward || !$('film').hidden) storyVideo.stop()
}
function play(audio, path) {
  audio.src = '/' + path
  audio.play().catch(() => {})
}
function music(path, preserveTime = false) {
  if (bgm.dataset.track === path) return
  bgm.dataset.track = path
  const offset = preserveTime ? bgm.currentTime : 0
  bgm.pause()
  if (path && path !== 'mute.ogg') {
    play(bgm, 'music/' + path)
    if (offset) bgm.currentTime = offset
  }
}
function schedule() {
  stopTimer()
  if (!current || presenting || $('modal').open || typing || !$('choices').hidden || !$('film').hidden)
    return
  const s = steps[state.at]
  if (!s) return
  if (s.battle) {
    timer = setTimeout(() => {
      // Keep playing with hidden controls, then restore the dialogue UI.
      if (s.result) $('stage').classList.remove('clean')
      advance()
    }, s.wait)
  } else if (!s.text || auto) {
    const captionDelay = speech.delay(s)
    // Voice and animation clocks start before typing. Even if their cue
    // has passed, give the reader the full Auto interval for the finished line.
    const mediaDelay = lobby.delay ?? captionDelay
    const delay = s.text
      ? Math.max(1450, display(s.text).length * 27, mediaDelay ?? 0)
      : mediaDelay ?? ((state.illustration && lobby.active) || state.pan || s.sound || s.emoteSound ? s.wait : Math.min(s.wait, 2000))
    function ready() {
      if (speech.pending) timer = setTimeout(ready, 100)
      else if (voice.paused || voice.ended || lobby.continues || captionDelay != null) next()
      else voice.onended = voice.onerror = next
    }
    timer = setTimeout(ready, delay)
  }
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
  resetActions(preview)
  const assets = new Set()
  let count = 0,
    changed = false
  const height = $('stage').clientHeight * 1.15556
  for (let i = state.at + 1; i < steps.length && count < 3; i++) {
    const step = steps[i]
    if (!step.reset && step.branch && step.branch !== preview.branch) continue
    directIllustration(preview, step, i)
    if (step.reset) {
      Object.assign(preview, scenery.initial())
      preview.cast = {}
      preview.leaving = {}
      preview.branch = 0
      continue
    }
    if (step.video) {
      storyVideo.preload(videos[step.video])
      break
    }
    if (step.battle) {
      if (current.battle.badge) assets.add('/images/' + current.battle.badge)
      count++
      continue
    }
    if (step.bg) {
      changed = preview.bg !== step.bg
      if (changed) preview.leaving = {}
      preview.bg = step.bg
      if ((step.illustration || (step.lobbyAnimation && isRelationship(current))) &&
          !state.lobby && !state.illustration && !prefs.reduce) {
        lobby.prepare(step.bg.slice(0, -5))
        break
      }
    }
    if (step.popup) preview.popup = step.popup
    for (const command of step.cues || []) cue(command, preview)
    scenery.direct(preview, step)
    if (step.type === 'place') continue
    const motion = motionWait(preview, step)
    if (
      !step.text &&
      !motion &&
      !(
        step.wait >= 750 &&
        changed &&
        preview.bg !== 'bg_black.jpg' &&
        !Object.keys(preview.cast).length
      )
    )
      continue
    assets.add('/images/' + preview.bg)
    if (preview.popup) assets.add('/images/' + preview.popup)
    for (const actor of [...Object.values(preview.cast), ...Object.values(preview.leaving)]) {
      const face = /^[a-zA-Z0-9_-]+$/.test(actor.face) ? actor.face : '01'
      assets.add(portraitSource(actor.model, face, height * (actor.close ? 1.13 : 1)))
    }
    resetActions(preview)
    if (!motion) count++
    preview.popup = ''
    changed = false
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
async function render(forward = false) {
  stopMedia(forward)
  const stamp = ++frameId
  const s = steps[state.at],
    view = history.at(-1)
  if (!s) return
  presenting = true
  $('stage').setAttribute('aria-busy', 'true')
  const actors = []
  const visible = prefs.reduce ? state.cast : { ...state.leaving, ...state.cast }
  for (const [slot, a] of Object.entries(visible)) {
    const face = /^[a-zA-Z0-9_-]+$/.test(a.face) ? a.face : '01'
    const img = element('img', '', a.action)
    img.alt = ''
    img.dataset.slot = slot
    portrait(img, a.model, face, $('stage').clientHeight * 1.15556 * (a.close ? 1.13 : 1))
    img.style.left = 50 + ((a.position ?? Number(slot)) - 3) * 14.2 + '%'
    img.style.zIndex = String(slot == s.speaker ? 2 : 1)
    img.classList.toggle('dim', !!a.dim)
    img.classList.toggle('black', !!a.black)
    img.classList.toggle('white', !!a.white)
    img.classList.toggle('radio', !!a.radio)
    img.classList.toggle('closeup', !!a.close)
    actors.push({ img, actor: a })
  }
  const background = image('images/' + state.bg)
  const popup = state.popup ? image('images/' + state.popup) : null
  const badge = s.result && current.battle.badge ? image('images/' + current.battle.badge) : null
  const scene = state.illustration || state.lobby
  const animation = scene && !prefs.reduce ? lobby.prepare(scene.model) : null
  const [effects] = await Promise.allSettled([
    scenery.prepare(state, s, visible),
    storyFonts,
    animation,
    badge?.decode(),
    (actors.some(({ actor }) => actor.emote) || state.effects.some((cue) => cue.emoteSound)) && castView.preload(),
    ...[...actors.map(({ img }) => img), background, ...(popup ? [popup] : [])].map((img) => img.decode()),
  ])
  if (stamp !== frameId || !current || state.at !== view.at) return
  // Commit the prepared visuals, motion, audio and text in one browser frame.
  // Image rendering or LAN transfer latency can delay the beat, never its
  // character update relative to dialogue that has already started.
  castView.commit(actors)
  if (!s.battle) scenery.camera(state, background)
  effects.value?.()
  presentationReady()
  snapshot()
  $('back').disabled = history.length < 2
  $('progress').value = (state.at + 1) / steps.length
  $('battle').hidden = !s.battle
  if (s.video) {
    lobby.close()
    music('')
    $('dialogue').hidden = $('choices').hidden = $('popup').hidden = $('location').hidden = true
    stopPreloading()
    storySounds.start(state.effects, actors)
    storyVideo.start(videos[s.video])
    return
  }
  if (s.battle) {
    lobby.close()
    $('dialogue').hidden = $('choices').hidden = $('popup').hidden = $('location').hidden = true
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
  if (animation && state.illustration) lobby.showIllustration(state.illustration, forward, state.camera, s)
  else if (animation) lobby.show(state.lobby, s)
  else if (lobby.active || prefs.reduce) lobby.close()
  $('popup').hidden = !state.popup
  if (state.popup) $('popup').src = '/images/' + state.popup
  $('location').hidden = !view.place
  $('location').textContent = display(view.place)
  locationTimer = setTimeout(() => ($('location').hidden = true), 2600)
  music(storyMusic())
  storySounds.start(state.effects, actors)
  speech.start(s)
  const text = display(s.text)
  const choices = options(text)
  $('choices').hidden = !choices.length
  $('choices').replaceChildren(...choices.map((c) => button(c.text, () => advance(c))))
  if (text.includes('[as1]')) $('choices').prepend(element('strong', text.split('[as1]')[0]))
  $('dialogue').hidden = !!choices.length || !text
  const centered =
    ['title', 'next'].includes(s.type) || (s.type === 'caption' && !state.bg.endsWith('.webp'))
  $('dialogue').classList.toggle('center', centered)
  $('dialogue').dataset.type = s.type || ''
  const parts = centered && s.type !== 'caption' ? text.split(';') : [text]
  $('speaker').textContent = parts.length > 1 ? parts.shift() : display(s.name)
  $('club').textContent = display(s.club)
  const line = $('line'),
    full = parts.join(';')
  line.style.fontSize = ''
  line.textContent = full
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
  if (!centered && !choices.length && text && Number(prefs.speed) > 0 && !prefs.reduce) {
    // Busy WebGL frames can delay a timer tick. Keep the text reveal on
    // the same real-time clock as the voice and the scene animation.
    const started = performance.now()
    const speed = Number(prefs.speed)
    line.textContent = ''
    typing = setInterval(() => {
      const n = Math.round((performance.now() - started) / speed)
      line.textContent = full.slice(0, n)
      if (n >= full.length) {
        clearInterval(typing)
        typing = null
        schedule()
      }
    }, speed)
  }
  schedule()
  preloadNext(stamp)
}
function next() {
  if (!current || presenting || $('modal').open) return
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
  if ($('choices').hidden) advance()
}
function seek(index) {
  while (index > 0 && motionWait(history[index], steps[history[index].at])) index--
  if (index < 0) return
  scenery.clear()
  castView.clear()
  history.length = index + 1
  delete history.at(-1).answer
  state = structuredClone(history.at(-1))
  $('modal').close()
  render()
  state.place = ''
}
async function exit() {
  scenery.clear()
  castView.clear()
  lobby.close()
  const origin = storyOrigin
  const completed = current && read(current.id, null)?.done
  stopMedia()
  stopPreloading()
  music('')
  current = null
  storyOrigin = null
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
  scenery.clear()
  castView.clear()
  lobby.close()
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
$('stage').onclick = (e) => {
  if (!e.target.closest('button')) next()
}
$('exit').onclick = exit
$('back').onclick = () => seek(history.length - 2)
$('hide').onclick = () => $('stage').classList.toggle('clean')
$('auto').onclick = () => {
  auto = !auto
  $('auto').classList.toggle('on', auto)
  schedule()
}
$('log').onclick = () => {
  const area = modal('Story log')
  history.forEach((v, i) => {
    const s = steps[v.at]
    if (!s.text) return
    const item = button(display(v.answer?.text || s.text), () => seek(i), 'history')
    if (s.name) item.prepend(element('b', s.name + '  '))
    area.append(item)
  })
  area.scrollTop = area.scrollHeight
}
document.addEventListener('keydown', (e) => {
  if (!current || $('modal').open) return
  if (['Enter', ' '].includes(e.key) && e.target.closest('#filmStatus button')) return
  if (!$('choices').hidden) {
    if (['1', '2', '3', '4'].includes(e.key))
      $('choices').querySelectorAll('button')[Number(e.key) - 1]?.click()
    if (['Enter', ' '].includes(e.key) && e.target.closest('#choices')) return
  }
  if ([' ', 'ArrowRight', 'Enter'].includes(e.key)) {
    e.preventDefault()
    next()
  }
  if (e.key === 'ArrowLeft') seek(history.length - 2)
  if (e.key === 'Escape') exit()
  if (e.key.toLowerCase() === 'h') $('hide').click()
})
$('modal').oncancel = (e) => {
  if (current && state.at >= steps.length) {
    e.preventDefault()
    exit()
  }
}
settings()
Promise.all([load('library'), load('video/index')]).then(([data, films]) => {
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

'use strict'

let memoIndex, memoButton, memoTouch

async function renderMemos(query, ticket) {
  const grid = $('memoGrid')
  if (!memoIndex) {
    $('memoCount').textContent = 'MemoLobbies'
    grid.replaceChildren(element('p', 'Loading Memorial Lobbies…'))
    memoIndex = load('lobbies/index').catch(() => [])
  }
  const all = await memoIndex
  if (ticket !== request) return
  const results = all.filter((m) => (m.name + ' ' + m.title).toLowerCase().includes(query))
  $('memoCount').textContent = results.length + (results.length === 1 ? ' lobby' : ' lobbies')
  grid.replaceChildren()
  grid.scrollTop = 0
  if (!all.length) {
    grid.append(element('p', 'Run the installer with your game folder to import Memorial Lobbies.'))
  } else if (!results.length) {
    grid.append(element('p', 'No matching Memorial Lobbies.'))
  }
  for (const info of results) {
    const card = button('', () => openMemo(info, card), 'memo-card')
    const preview = element('img')
    preview.loading = 'lazy'
    preview.alt = ''
    preview.src = '/lobbies/' + info.model + '_preview.webp'
    card.dataset.model = info.model
    card.title = info.title
    card.append(preview, element('strong', info.name))
    const special = info.zones.find((z) => /^(Pinch|Touch|HandFollow)/.test(z.kind))
    if (special) {
      const hint = special.kind.startsWith('Pinch') ? 'Pull cheek'
        : special.kind.startsWith('Hand') ? 'Hold hand' : 'Extra touch'
      card.append(element('small', hint))
    }
    grid.append(card)
  }
}

// The subtitles of her opening (Idle_01) and her talks, from the relationship story that this lobby belongs to. Where the story lets the reader
// choose, follow the first answer.
async function memoLines({ model, name, title }) {
  const lines = {}
  const episode = episodes.find((e) => isRelationship(e) && e.book === name && e.title === title)
  for (const group of episode?.groups ?? []) {
    let talk = null, branch = 0
    for (const step of await load('scenes/' + group)) {
      if (step.branch && step.branch !== branch) continue
      // A story can come back to a talk that it has already shown.
      if (step.bg)
        talk = step.bg === model + '.webp' && /^(Idle_01$|Talk_)/.test(step.anim) && !lines[step.anim]
          ? (lines[step.anim] = []) : null
      const [answer] = step.timed ? [] : options(step.text)
      if (answer) {
        branch = answer.id
        talk = null
      }
      const sound = talk === lines.Idle_01 && step.sound
      talk?.push({ clear: step.clear, sound, subtitle: step.timed, wait: step.wait })
    }
  }
  return lines
}

function clearMemoText() {
  ++frameId // Ends the subtitles that are being written.
  fx.pause()
  $('captions').replaceChildren()
}

async function showMemoText(lines, talk) {
  clearMemoText()
  const ticket = frameId, area = $('captions')
  late = 0
  const actions = (await lines)[talk] ?? []
  for (const { clear, sound, subtitle, wait } of actions) {
    if (ticket !== frameId) return
    if (clear) area.replaceChildren()
    if (sound && prefs.effects > 0) play(fx, 'effects/' + sound)
    if (subtitle && !(await write(subtitle, ticket))) return
    if (wait && !(await sleep(wait, ticket))) return
  }
  while (window.live?.remaining() > 50) if (!(await sleep(50, ticket))) return
  if (ticket === frameId) area.replaceChildren()
}

// The buttons of an open lobby. In each one they start hidden, with subtitles on.
function memoButtons(signal) {
  const stage = $('stage'), bar = $('memoBar')
  const showText = (on) => {
    stage.classList.toggle('textless', !on)
    $('memoText').setAttribute('aria-pressed', on)
  }
  showText(true)
  bar.classList.add('away')
  $('memoExit').onclick = leaveMemo
  $('memoText').onclick = () => showText(stage.classList.contains('textless'))
  $('memoHide').onclick = () => bar.classList.add('away')
  // Otherwise the gestures would take the click.
  bar.addEventListener('pointerdown', (event) => event.stopPropagation(), { signal })

  // Hidden buttons come back with a click close to where they were. Strokes and holds that begin there still reach
  // the student, but such a click does not make her talk.
  let press = null
  const near = ({ clientX, clientY }) => {
    const margin = Math.max(20, stage.clientWidth * 0.025)
    return [...bar.children].some((part) => {
      const { left, right, top, bottom } = part.getBoundingClientRect()
      return clientX > left - margin && clientX < right + margin && clientY > top - margin && clientY < bottom + margin
    })
  }
  stage.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary) return
    const hidden = bar.classList.contains('away')
    press = hidden && event.button === 0 && near(event)
      ? { x: event.clientX, y: event.clientY, time: performance.now(), click: false } : null
  }, { signal, capture: true })
  stage.addEventListener('pointermove', (event) => {
    if (press && event.isPrimary && Math.hypot(event.clientX - press.x, event.clientY - press.y) >= 6) press = null
  }, { signal, capture: true })
  stage.addEventListener('pointerup', (event) => {
    if (!press || !event.isPrimary) return
    press.click = performance.now() - press.time < 500
    if (press.click) event.stopImmediatePropagation()
  }, { signal, capture: true })
  // Not before the click itself, which could land on the button that has just come back.
  stage.addEventListener('click', () => {
    if (press?.click) bar.classList.remove('away')
    press = null
  }, { signal, capture: true })
}

async function openMemo(info, card) {
  memoButton = card
  window.history.pushState({ memo: info.model }, '')
  $('stage').classList.add('memo')
  $('stage').setAttribute('aria-busy', 'true')
  $('background').style.backgroundImage = 'url("/images/' + info.model + '.webp")'
  $('library').hidden = true
  $('reader').hidden = false
  music(info.music)
  const scene = info.model + '.webp',
    controller = (memoTouch = new AbortController())
  memoButtons(controller.signal)
  clearMemoText()
  const lines = memoLines(info).catch((error) => {
    console.warn('No subtitles for this Memorial Lobby', error)
    return {}
  })
  let figure
  const touch = (found) => {
    figure = {
      ...found,
      say(name) {
        found.say(name)
        showMemoText(lines, name)
      },
      quiet() {
        found.quiet()
        clearMemoText()
      },
      skip() {
        found.skip()
        clearMemoText()
      },
    }
    if (found.starting) showMemoText(lines, 'Idle_01')
    return memoControls(info, figure, controller.signal)
  }
  try {
    if (!prefs.reduce) await window.live?.show(scene, 'Idle_01', liveOptions, touch)
    if (!figure && !controller.signal.aborted) {
      const found = await window.live?.still(scene, liveOptions)
      if (found && !controller.signal.aborted) touch(found)
    }
  } catch (error) {
    console.warn('Using the Memorial Lobby still', error)
  }
  if (memoTouch === controller) $('stage').setAttribute('aria-busy', 'false')
}

function closeMemo() {
  if (!memoButton) return
  memoTouch.abort()
  memoTouch = null
  window.live?.hide()
  clearMemoText()
  music('')
  $('reader').hidden = true
  $('stage').classList.remove('memo')
  $('stage').setAttribute('aria-busy', 'false')
  $('library').hidden = false
  memoButton.focus({ preventScroll: true })
  memoButton = null
}

// Close it and drop its history entry.
function leaveMemo() {
  closeMemo()
  if (window.history.state?.memo) window.history.back()
}

window.addEventListener('popstate', closeMemo)
document.addEventListener('keydown', (event) => {
  if (memoButton && event.key === 'Escape' && !event.repeat) {
    event.preventDefault()
    leaveMemo()
  }
})

// `figure` comes from live.js: the student on screen, what she can say, and where things are.
function memoControls(info, figure, signal) {
  const stage = $('stage')
  const { skeleton, talks } = figure
  const eye = info.zones.find((z) => z.kind === 'EyeIK')
  const hair = info.zones.filter((z) => z.kind.startsWith('HairPat'))
  const special = info.zones.filter((z) => /^(Touch|Pinch|HandFollow)/.test(z.kind))
  const body = info.zones.find((z) => z.kind === 'BodyTouch')
  const following = new Map()
  let pointer, hold, action, talkIndex = 0

  function point(event) {
    const rect = stage.getBoundingClientRect()
    return figure.spot((event.clientX - rect.left) / rect.width - 0.5, 0.5 - (event.clientY - rect.top) / rect.height)
  }

  function inside(p, box) {
    if (!box) return false
    const dx = p.x - box.x, dy = p.y - box.y
    const c = Math.cos(box.angle), s = Math.sin(box.angle)
    return Math.abs(dx * c + dy * s) <= box.w / 2 && Math.abs(dy * c - dx * s) <= box.h / 2
  }

  // The body collider stops at the neck in many lobbies. Include the
  // animated face between that collider and the hair.
  function onFace(p) {
    const center = eye?.bone && skeleton?.findBone(eye.bone)
    const region = hair[0]
    if (!region) return false
    const { x, y } = center ? figure.on(center) : { x: region.x, y: region.y - region.h / 2 }
    return Math.hypot(p.x - x, p.y - y) < Math.min(420, Math.max(175, region.w * 0.47))
  }

  function tracks(prefix) {
    if (!skeleton) return []
    const find = (name) => skeleton.data.findAnimation(name)
    return [find(prefix + '_M') || find(prefix), find(prefix + '_A')].filter(Boolean)
  }

  function start(name, zone, gestureStart) {
    const first = tracks(name)
    const loop = zone ? tracks(name.replace(/_01$/, '_02')) : []
    const now = performance.now()
    action = {
      start: now, first, loop, zone, gestureStart: zone ? now : gestureStart,
      duration: Math.max(0, ...first.map((track) => track.duration)),
    }
  }

  function talk() {
    if (!talks.length) return
    action = null
    figure.say(talks[talkIndex++ % talks.length])
  }

  function drag() {
    const zone = pointer.zone
    if (!zone || !skeleton || pointer.dragging) return
    pointer.dragging = true
    const bone = zone.bone && skeleton.findBone(zone.bone)
    if (bone?.parent) following.set(bone, { zone, x: bone.x, y: bone.y })
    figure.quiet()
    const kind = zone.kind
    const prefix = kind.startsWith('HairPat') ? (kind.endsWith('2') ? 'Pat2' : 'Pat')
      : kind.startsWith('Pinch') ? 'Pinch'
      : kind.startsWith('Hand') ? 'HandFollow'
      : kind.startsWith('Touch') ? 'Touch' : 'Look'
    pointer.prefix = prefix
    start(prefix + '_01', zone)
  }

  function release(event) {
    if (!pointer || (event.pointerId != null && event.pointerId !== pointer.id)) return
    clearTimeout(hold)
    if (pointer.dragging) {
      const prefix = pointer.prefix
      const endings = [prefix + 'End', prefix + '_End']
      if (prefix === 'Pat2') endings.push('PatEnd2')
      const end = endings.find((p) => tracks(p + '_01').length)
      if (end) start(end + '_01', null, action.gestureStart)
      else action = null
    } else if (event.type === 'pointerup' && !pointer.moved) {
      if (pointer.skips) figure.skip()
      else if (pointer.student) talk()
    }
    pointer = null
  }

  stage.addEventListener('pointerdown', (event) => {
    if (pointer || event.button !== 0 || !event.isPrimary) return
    // Until her opening is over, all that a click does is skip it.
    if (figure.starting?.()) {
      pointer = { id: event.pointerId, at: [event.clientX, event.clientY], skips: true }
      stage.setPointerCapture(event.pointerId)
      return
    }
    const p = point(event)
    const zone = [...special, ...hair].find((z) => inside(p, z))
    const student = !!zone || inside(p, body) || onFace(p)
    pointer = { id: event.pointerId, at: [event.clientX, event.clientY], origin: p, pos: p, zone: zone || eye, student }
    stage.setPointerCapture(event.pointerId)
    hold = setTimeout(drag, 260)
  }, { signal })
  stage.addEventListener('pointermove', (event) => {
    if (event.pointerId !== pointer?.id) return
    pointer.pos = point(event)
    if (Math.hypot(event.clientX - pointer.at[0], event.clientY - pointer.at[1]) >= 6) {
      pointer.moved = true
      drag()
    }
  }, { signal })
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
    stage.addEventListener(type, release, { signal })
  window.addEventListener('blur', release, { signal })
  signal.addEventListener('abort', () => {
    clearTimeout(hold)
    figure.quiet()
  }, { once: true })

  // Some controls have only a few pixels of travel. Spread that range over
  // at least half the touch region so a small stroke doesn't hit both stops.
  function target(base, delta, min, max, width) {
    const gain = Math.min(1, (max - min) / (width * 0.5))
    return Math.min(max, Math.max(min, base + delta * gain))
  }

  function follow(bone, motion, dt) {
    const { zone } = motion
    const held = action?.zone === zone
    // Spine resets the skeleton each frame. On release, follow the current
    // end animation back to idle, even if another gesture has already begun.
    let x = bone.x, y = bone.y
    if (held) {
      const origin = zone === eye ? zone : pointer.origin
      const dx = pointer.pos.x - origin.x, dy = pointer.pos.y - origin.y
      const { a, b, c, d } = bone.parent
      const det = a * d - b * c
      if (Math.abs(det) > 0.00001) {
        const [left, bottom, right, top] = zone.limits
        x = target(x, (dx * d - dy * b) / det, left, right, zone.w)
        y = target(y, (dy * a - dx * c) / det, bottom, top, zone.w)
      }
    }
    // Treat prefab speeds as fractions per 60 Hz frame. Older imports use
    // the most common speeds for eyes and touch controls.
    const speed = held ? zone.dragSpeed ?? (zone === eye ? 0.16 : 0.21)
                       : zone.releaseSpeed ?? (zone === eye ? 0.07 : 0.15)
    const weight = 1 - (1 - speed) ** (dt * 60)
    motion.x += (x - motion.x) * weight
    motion.y += (y - motion.y) * weight
    if (!held && Math.hypot(x - motion.x, y - motion.y) < 0.01) {
      following.delete(bone)
      return
    }
    bone.x = motion.x
    bone.y = motion.y
  }

  return (sk, apply, dt) => {
    if (action) {
      const now = performance.now()
      const elapsed = (now - action.start) / 1000
      const { first, duration, loop, zone, gestureStart } = action
      if (!zone && elapsed > duration) action = null
      else {
        // Ease into single-pose clips, including when a quick stroke
        // switches to the end clip before the first 100 ms have passed.
        const weight = gestureStart == null ? 1 : Math.min(1, (now - gestureStart) / 100)
        for (const track of first) apply(track, sk, Math.min(elapsed, track.duration), false, weight)
        if (elapsed > duration) {
          for (const track of loop) apply(track, sk, elapsed - duration, true, weight)
        }
      }
    }
    for (const [bone, motion] of following) follow(bone, motion, dt)
  }
}

'use strict'

let memoIndex, memoButton, memoHover, memoRequest = 0

async function renderMemos(query, ticket) {
  const grid = $('memoGrid')
  clearTimeout(memoHover)
  lobby.warm()?.catch((error) => console.warn('MemoLobby renderer unavailable', error))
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
    // Keep at most one candidate ready. Ignore cards crossed while scrolling.
    const warm = () => {
      if (!prefs.reduce && !memoButton && card.isConnected && !$('memo').hidden && !$('library').hidden)
        lobby.preload(info.model)
    }
    card.onpointerenter = (event) => {
      if (event.pointerType === 'mouse') memoHover = setTimeout(warm, 75)
    }
    card.onpointerleave = () => clearTimeout(memoHover)
    card.onpointerdown = () => { if (!prefs.reduce) lobby.prepare(info.model, true) }
    card.onfocus = () => { if (card.matches(':focus-visible')) warm() }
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

async function openMemo(info, card) {
  if (memoButton) return
  clearTimeout(memoHover)
  const ticket = ++memoRequest
  memoButton = card
  window.history.pushState({ memo: info.model }, '')
  $('library').inert = true
  card.setAttribute('aria-busy', 'true')
  $('stage').setAttribute('aria-busy', 'true')
  music(info.music)
  await lobby.prepare(info.model, true)
  if (ticket !== memoRequest) return
  // Commit the reader and its first animated frame together. The still is
  // only needed with reduced motion or when WebGL is unavailable.
  $('stage').classList.add('memo')
  $('background').style.backgroundImage = 'none'
  $('library').hidden = true
  $('reader').hidden = false
  lobby.replay(info)
  if (!lobby.active) $('background').style.backgroundImage = 'url("/images/' + info.model + '.webp")'
  $('stage').setAttribute('aria-busy', 'false')
}

function closeMemo() {
  if (!memoButton) return
  memoRequest++
  lobby.close()
  voice.pause()
  music('')
  $('reader').hidden = true
  $('stage').classList.remove('memo')
  $('stage').setAttribute('aria-busy', 'false')
  $('library').hidden = false
  $('library').inert = false
  memoButton.removeAttribute('aria-busy')
  memoButton.focus({ preventScroll: true })
  memoButton = null
}

window.addEventListener('popstate', closeMemo)
document.addEventListener('keydown', (event) => {
  if (memoButton && event.key === 'Escape' && !event.repeat) {
    event.preventDefault()
    closeMemo()
    if (window.history.state?.memo) window.history.back()
  }
})

function memoControls(info, item, skeleton) {
  const stage = $('stage')
  const { signal } = item.controller
  const talks = Object.keys(item.speech).filter((name) => /^Talk_\d+_M$/.test(name)).sort()
  const eye = info.zones.find((z) => z.kind === 'EyeIK')
  const hair = info.zones.filter((z) => z.kind.startsWith('HairPat'))
  const special = info.zones.filter((z) => /^(Touch|Pinch|HandFollow)/.test(z.kind))
  const body = info.zones.find((z) => z.kind === 'BodyTouch')
  const timers = []
  const following = new Map()
  let pointer, hold, action, talkIndex = 0

  function point(event) {
    const rect = stage.getBoundingClientRect()
    const [width, height] = item.fx?.view ?? [3072, 1728]
    return {
      x: ((event.clientX - rect.left) / rect.width - 0.5) * width,
      y: (0.5 - (event.clientY - rect.top) / rect.height) * height,
    }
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
    const x = center?.worldX ?? region.x
    const y = center ? center.worldY - 960 : region.y - region.h / 2
    return Math.hypot(p.x - x, p.y - y) < Math.min(420, Math.max(175, region.w * 0.47))
  }

  function stopSpeech() {
    for (const timer of timers) clearTimeout(timer)
    timers.length = 0
    voice.pause()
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
    stopSpeech()
    const name = talks[talkIndex++ % talks.length]
    start(name.slice(0, -2))
    for (const event of item.speech[name]) {
      const clip = item.voices[event.key]
      const path = prefs.language === 'both' ? clip.jp || clip.kr : clip[prefs.language]
      if (path) timers.push(setTimeout(() => play(voice, path), event.time * 1000))
    }
  }

  function drag() {
    const zone = pointer.zone
    if (!zone || !skeleton || pointer.dragging) return
    pointer.dragging = true
    const bone = zone.bone && skeleton.findBone(zone.bone)
    if (bone?.parent) following.set(bone, { zone, x: bone.x, y: bone.y })
    item.moving = true
    stopSpeech()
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
    } else if (event.type === 'pointerup' && pointer.student && !pointer.moved) talk()
    pointer = null
  }

  stage.addEventListener('pointerdown', (event) => {
    if (pointer || event.button !== 0 || !event.isPrimary) return
    const p = point(event)
    const zone = [...special, ...hair].find((z) => inside(p, z))
    const student = !!zone || inside(p, body) || onFace(p)
    pointer = { id: event.pointerId, origin: p, pos: p, zone: zone || eye, student }
    stage.setPointerCapture(event.pointerId)
    hold = setTimeout(drag, 260)
  }, { signal })
  stage.addEventListener('pointermove', (event) => {
    if (event.pointerId !== pointer?.id) return
    const p = point(event)
    pointer.pos = p
    const distance = Math.hypot(p.x - pointer.origin.x, p.y - pointer.origin.y)
    if (distance * stage.clientWidth / (item.fx?.view[0] ?? 3072) >= 6) {
      pointer.moved = true
      drag()
    }
  }, { signal })
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
    stage.addEventListener(type, release, { signal })
  window.addEventListener('blur', release, { signal })
  signal.addEventListener('abort', () => {
    clearTimeout(hold)
    stopSpeech()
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
    return following.size > 0
  }
}

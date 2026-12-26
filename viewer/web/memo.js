'use strict'

let memoIndex, memoButton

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

async function openMemo(info, card) {
  memoButton = card
  window.history.pushState({ memo: info.model }, '')
  $('stage').classList.add('memo')
  $('stage').setAttribute('aria-busy', 'true')
  $('background').style.backgroundImage = 'url("/images/' + info.model + '.webp")'
  $('library').hidden = true
  $('reader').hidden = false
  music(info.music)
  await lobby.replay(info)
  if (memoButton === card) $('stage').setAttribute('aria-busy', 'false')
}

function closeMemo() {
  if (!memoButton) return
  lobby.close()
  voice.pause()
  music('')
  $('reader').hidden = true
  $('stage').classList.remove('memo')
  $('stage').setAttribute('aria-busy', 'false')
  $('library').hidden = false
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
  let pointer, hold, action, talkIndex = 0

  function point(event) {
    const rect = stage.getBoundingClientRect()
    return {
      x: ((event.clientX - rect.left) / rect.width - 0.5) * 3072,
      y: (0.5 - (event.clientY - rect.top) / rect.height) * 1728,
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

  function start(name, zone) {
    const first = tracks(name)
    const loop = zone ? tracks(name.replace(/_01$/, '_02')) : []
    action = {
      start: performance.now(), first, loop, zone,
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
      if (end) start(end + '_01')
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
    if (distance * stage.clientWidth / 3072 >= 6) {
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

  // Drive the authored control bone in its parent's local axes, keeping
  // each displacement within the limits of this student's Unity prefab.
  function moveBone(zone) {
    const bone = skeleton.findBone(zone.bone)
    if (!bone?.parent) return
    const origin = zone === eye ? zone : pointer.origin
    const dx = pointer.pos.x - origin.x, dy = pointer.pos.y - origin.y
    const { a, b, c, d } = bone.parent
    const det = a * d - b * c
    if (Math.abs(det) < 0.00001) return
    const [left, bottom, right, top] = zone.limits
    bone.x = Math.min(right, Math.max(left, bone.x + (dx * d - dy * b) / det))
    bone.y = Math.min(top, Math.max(bottom, bone.y + (dy * a - dx * c) / det))
  }

  return (sk, apply) => {
    if (!action) return
    const elapsed = (performance.now() - action.start) / 1000
    const { first, duration, loop, zone } = action
    if (!zone && elapsed > duration) {
      action = null
      return
    }
    for (const track of first) apply(track, sk, Math.min(elapsed, track.duration), false)
    if (elapsed > duration) {
      for (const track of loop) apply(track, sk, elapsed - duration, true)
    }
    if (zone?.bone) moveBone(zone)
  }
}

'use strict'

// Story illustrations and MemoLobbies share one WebGL canvas and renderer.
const lobby = (() => {
  const canvas = document.getElementById('lobby')
  let renderer, entry, frame, deadline, continues, effectsIndex, engine
  const speechTimers = []

  function cancelSpeech() {
    for (const timer of speechTimers) clearTimeout(timer)
    speechTimers.length = 0
  }

  function pause() {
    cancelAnimationFrame(frame)
    cancelSpeech()
    deadline = undefined
    continues = false
  }

  function close() {
    pause()
    canvas.hidden = true
    entry?.fx?.dispose()
    entry?.controller.abort()
    entry = null
  }

  async function loadRig(name, info, signal, folder) {
    const path = folder + name
    const [atlasFile, binary, images] = await Promise.all([
      fetch(path + '.atlas', { signal }).then((r) => r.text()),
      fetch(path + '.skel', { signal }).then((r) => r.arrayBuffer()),
      Promise.all(info.pages.map(async (page) => {
        const img = new Image()
        img.src = folder + page + '.webp'
        await img.decode()
        return img
      })),
    ])
    signal.throwIfAborted()
    const atlas = new spine.TextureAtlas(atlasFile)
    signal.addEventListener('abort', () => atlas.dispose(), { once: true })
    for (const [i, page] of atlas.pages.entries()) {
      const gl = renderer.context.gl
      if (images[i].width > gl.getParameter(gl.MAX_TEXTURE_SIZE) ||
          images[i].height > gl.getParameter(gl.MAX_TEXTURE_SIZE)) throw Error('Texture too large')
      page.setTexture(new engine.LobbyTexture(renderer.context, images[i]))
    }
    const reader = new spine.SkeletonBinary(new spine.AtlasAttachmentLoader(atlas))
    const data = reader.readSkeletonData(new Uint8Array(binary))
    return {
      name,
      pages: atlas.pages,
      pma: atlas.pages[0]?.pma ?? false,
      loops: data.animations.filter((track) => /^BG_Loop_/i.test(track.name)),
      scene: /_(?:scene|\d+)$/.test(name),
      skeleton: new spine.Skeleton(data),
      idle: data.findAnimation('Idle_01') || data.findAnimation('Idle') || data.findAnimation('Idle_BG01'),
      intro: data.findAnimation('Start_Idle_01') ||
        data.animations.find((a) => /^start_idle_0?1$/i.test(a.name)) ||
        data.findAnimation('Start_Idle_00'),
    }
  }

  function warm() {
    if (!window.spine || prefs.reduce) return
    effectsIndex ??= load('memo-fx/index').catch(() => ({}))
    return import('./fx.js').then((module) => {
      engine = module
      if (!renderer) {
        const gl = canvas.getContext('webgl2')
        if (gl) renderer = engine.createRenderer(canvas, gl)
      }
    })
  }

  async function sceneData(item, effects) {
    const { signal } = item.controller
    const file = item.illustration ? effects : (await effectsIndex)[item.model]
    signal.throwIfAborted()
    if (!file) return
    try {
      const response = await fetch(item.fxFolder + file, { signal })
      if (!response.ok) throw Error('Missing MemoLobby effects')
      return await response.json()
    } catch (error) {
      signal.throwIfAborted()
      console.warn('MemoLobby effects unavailable', item.model, error)
    }
  }

  async function loadEffects(item, data) {
    const { signal } = item.controller
    let fx
    try {
      fx = await engine.loadEffects(renderer, item.model, data, signal, item.gallery, item.fxFolder)
    } catch (error) {
      if (signal.aborted || !data) throw error
      console.warn('MemoLobby effects unavailable', item.model, error)
      fx = await engine.loadEffects(renderer, item.model, null, signal, item.gallery)
    }
    if (signal.aborted) {
      fx.dispose()
      signal.throwIfAborted()
    }
    item.fx = fx
  }

  async function loadModel(item) {
    const { signal } = item.controller
    const ready = warm()
    const folder = item.illustration ? '/illustrations/' : '/lobbies/'
    const metadata = fetch(folder + item.model + '.json', { signal }).then(response => {
      if (!response.ok) throw Error('Missing animation ' + item.model)
      return response.json()
    })
    const [{ rigs, voices }, data] = await Promise.all([
      metadata,
      ready && (item.illustration ? metadata.then(info => sceneData(item, info.effects)) : sceneData(item)),
      ready,
    ])
    item.speech = rigs[item.model].speech
    item.voices = voices
    signal.throwIfAborted()
    if (!ready || !renderer) return
    const [backgrounds, layers] = await Promise.all([
      Promise.all(Object.entries(data?.backgrounds ?? {})
        .map(([name, layer]) => loadRig(name, layer, signal, item.fxFolder))),
      Promise.all(Object.entries(rigs)
        .filter(([name]) => !item.gallery || !/_(?:scene|\d+)$/.test(name))
        .map(([name, info]) => loadRig(name, info, signal, folder))),
      loadEffects(item, data),
    ])
    signal.throwIfAborted()
    item.rigs = [...backgrounds, ...layers]
    item.named = Object.fromEntries(item.rigs.map((rig) => [rig.name, rig]))
    for (const rig of item.rigs) {
      rig.start = item.fx.start(rig.name)
      const timeline = data?.rigs[rig.name]
      if (item.illustration && timeline?.idle) {
        rig.idle = rig.skeleton.data.findAnimation(timeline.idle) || rig.idle
        rig.idleStart = timeline.idleStart
      }
      if (item.fx.switches.has(rig.name)) {
        rig.toggles = new Map()
        rig.previous = new Map()
      }
    }
  }

  function prepare(model, gallery = false) {
    if (entry?.model === model && entry.gallery === gallery && entry.reduce === prefs.reduce) return entry.ready
    close()
    const illustration = /^sc[0-9_]+$/.test(model)
    const item = { model, gallery, illustration, reduce: prefs.reduce, controller: new AbortController(), idleTime: 0,
      fxFolder: illustration ? '/illustrations/' : '/memo-fx/' }
    entry = item
    item.ready = loadModel(item).catch((error) => {
      if (!item.controller.signal.aborted) {
        item.fx?.dispose()
        item.fx = null
        item.controller.abort()
        console.warn('Using the still for ' + model, error)
      }
    })
    return item.ready
  }

  // Prime the particle simulation and render targets while a gallery card is
  // still focused. Do not start playback, voice timers or gesture listeners.
  function preload(model) {
    const ready = prepare(model, true)
    const item = entry
    ready.then(() => {
      if (item !== entry || !item.rigs || item.primed || item.interact || $('library').inert || !canvas.hidden) return
      item.primed = true
      try {
        draw(item, 0, 0)
      } catch (error) {
        console.warn('MemoLobby preload failed', error)
        close()
      }
    })
  }

  function apply(track, skeleton, time, loop, weight = 1, last = -1, events = null) {
    track?.apply(skeleton, last, time, loop, events, weight, spine.MixBlend.replace, spine.MixDirection.mixIn)
  }

  // Keep the normal pose/gesture clock. Only forward new object-switch events
  // to the particle systems. Voice cues are still handled by memoControls.
  function poseMemo(item, rig, dt, clock, time) {
    const { skeleton, toggles, previous } = rig
    const current = previous && new Map()
    function pose(track, sk, time, loop, weight) {
      if (!track) return
      const last = previous.get(track)
      const events = []
      apply(track, sk, time, loop, weight, last <= time ? last : -1, events)
      current.set(track, time)
      for (const event of events) {
        const key = event.data.name.toLowerCase()
        if (key === 'enableobject') toggles.set(event.intValue, { at: clock, track })
        if (key === 'disableobject') toggles.delete(event.intValue)
      }
    }
    skeleton.setToSetupPose()
    skeleton.update(dt)
    const animateTrack = previous ? pose : apply
    const idleTime = item.illustration && item.intro ? Math.max(0, time - (rig.idleStart || 0)) : item.idleTime
    animateTrack(rig.idle, skeleton, idleTime, true)
    for (const track of rig.loops) animateTrack(track, skeleton, item.idleTime, true)
    const local = time - (item.intro ? rig.start : 0)
    for (const track of rig.tracks ?? []) {
      // Short scenario tracks pan the camera or change an expression. Hold
      // their final pose while the underlying idle animation keeps looping.
      if (local >= 0 && (local <= track.duration || (item.illustration && !item.intro)))
        animateTrack(track, skeleton, Math.min(local, track.duration), false)
    }
    if (rig.name === item.model && item.interact) item.moving = item.interact(skeleton, animateTrack, dt)
    if (current) {
      for (const effect of toggles.values()) {
        if (!current.has(effect.track)) effect.orphan = true
      }
      rig.previous = current
    }
    skeleton.updateWorldTransform(spine.Physics.update)
  }

  function draw(item, time, dt) {
    const gl = renderer.context.gl
    const clientWidth = canvas.clientWidth || Math.min(innerWidth, innerHeight * 16 / 9)
    const width = Math.max(1, Math.min(1920, Math.round(clientWidth * devicePixelRatio)))
    if (canvas.width !== width) {
      canvas.width = width
      canvas.height = Math.round(width * 9 / 16)
      gl.viewport(0, 0, width, canvas.height)
    }
    item.idleTime += dt
    // During an opening, seek the effects with the caption and offset each
    // animation by its timeline start. Gallery and talk tracks use ambient light.
    if (item.illustration) item.trackTime = time
    const clock = item.intro ? time : 30 + item.idleTime
    item.fx.place(item.named, clock)
    // An older import may lack a numbered opening layer. Show its close-up
    // instead of leaving the camera looking at an empty scene.
    if (!item.rigs.some((rig) => rig.visible)) item.fx.place(item.named, 30)
    for (const rig of item.rigs) {
      if (rig.visible) poseMemo(item, rig, dt, clock, time)
    }
    item.fx.draw(item.named, clock, item.camera)
  }

  function cue(steps, at, branch) {
    const first = steps[at]
    let count = 0, introWait = false
    const breaks = []
    for (let i = at; i < steps.length; ++i) {
      const step = steps[i]
      if (step.branch && step.branch !== branch) continue
      if (step.reset || (i !== at && step.bg) || (step.text && step.type !== 'caption')) break
      if (step.type === 'caption' && step.text) count++
      if (!count && step.wait >= 750) introWait = true
      if (step.wait && count && breaks.at(-1) !== count) breaks.push(count)
    }
    if (count && breaks.at(-1) !== count) breaks.push(count)
    return {
      model: first.bg.slice(0, -5), animation: first.lobbyAnimation,
      caption: -1, count, breaks, introWait,
    }
  }

  // English captions and speech events aren't always one-to-one. Prefer
  // the script's waits as boundaries when they match the recordings.
  function segment(cue, clips, duration, intro) {
    const { caption, count, breaks } = cue
    if (!count) return { start: 0, end: duration }
    if (caption < 0) return { start: 0, end: clips[0]?.time || duration }
    function boundary(i) {
      if (i === count) return duration
      if (!clips.length) return duration * i / count
      if (i === 0) return intro && cue.introWait ? clips[0].time : 0
      if (clips.length >= count) return clips[Math.floor(i * clips.length / count)].time
      const groups = breaks.length === clips.length
        ? breaks
        : clips.map((_, n) => Math.round((n + 1) * count / clips.length))
      const group = groups.findIndex((end) => end > i)
      const from = groups[group - 1] || 0
      const start = clips[group].time
      const end = clips[group + 1]?.time ?? duration
      return start + (end - start) * (i - from) / (groups[group] - from)
    }
    return { start: boundary(caption), end: boundary(caption + 1) }
  }

  function show(cue, step) {
    const item = entry
    if (!item?.rigs || item.model !== cue.model || renderer.context.gl.isContextLost()) return
    const intro = cue.animation === 'Idle_01'
    const idleOnly = step.text && step.type !== 'caption'
    item.intro = intro && !idleOnly
    const name = idleOnly ? '' : intro ? 'Start_Idle_01' : cue.animation
    for (const rig of item.rigs) {
      const data = rig.skeleton.data
      rig.tracks = name ? [intro ? rig.intro : data.findAnimation(name)] : []
      if (name.endsWith('_M')) rig.tracks.push(data.findAnimation(name.slice(0, -1) + 'A'))
      rig.tracks = rig.tracks.filter(Boolean)
    }

    // A single talk track often spans two or three reader advances. Seek to
    // the matching speech event on back/resume, and hold before the next one.
    const offset = item.intro ? item.named[item.model].start : 0
    const clips = (item.speech[name] || []).map((clip) => ({ ...clip, time: clip.time + offset }))
    const duration = Math.max(
      (step.wait || 0) / 1000,
      ...item.rigs.flatMap((rig) => rig.tracks.map((track) => track.duration + (item.intro ? rig.start : 0))),
    )
    const { start, end } = segment(cue, clips, duration, intro)
    const limit = cue.caption + 1 < cue.count ? end : Infinity
    const started = performance.now()
    if (end > start) deadline = started + (end - start) * 1000
    continues = cue.caption + 1 < cue.count && !clips.some((clip) => clip.time === end)
    const events = clips.filter((clip) => clip.time >= start && clip.time < end)
    const previousClip = clips.findLast((clip) => clip.time < start)
    if (previousClip && !events.length && cue.caption > 0) events.push(previousClip)
    for (const event of events) {
      const clip = item.voices[event.key]
      if (!clip || voicePath(step)) continue
      speechTimers.push(setTimeout(() => {
        const path = prefs.language === 'both' ? clip.jp || clip.kr : clip[prefs.language]
        if (!path) return
        const offset = Math.max(0, start - event.time)
        if (offset && voice.getAttribute('src') === '/' + path && item.caption === cue.caption - 1) {
          if (!voice.ended) voice.play().catch(() => {})
        } else {
          play(voice, path)
          if (offset) voice.currentTime = offset
        }
        item.caption = cue.caption
      }, (event.time - start) * 1000))
    }
    animate(item, started, start, limit)
  }

  function showIllustration(cue, forward, camera, step) {
    const item = entry
    if (!item?.rigs || item.model !== cue.model || renderer.context.gl.isContextLost()) return
    const sameTrack = forward && item.illustrationAt === cue.at
    let start = Math.max(cue.offset / 1000, sameTrack ? item.trackTime : 0)
    let limit = Infinity
    item.illustrationAt = cue.at
    item.camera = camera
    item.intro = cue.animation === 'Idle_01'
    for (const rig of item.rigs) {
      const data = rig.skeleton.data
      const tracks = [item.intro ? rig.intro : data.findAnimation(cue.animation)]
      if (cue.animation.endsWith('_M')) tracks.push(data.findAnimation(cue.animation.slice(0, -1) + 'A'))
      rig.tracks = tracks.filter(Boolean)
      // Some scripts present the name and club on their own steps. Keep
      // the speaking pose in sync with the first spoken caption, even if
      // the reader spent a long time on the preceding label.
      if (rig.name === item.model && !item.intro && tracks[0]) {
        const marker = tracks[0].timelines.flatMap(t => t.events || []).find(e => e.data.name === 'Talk')
        if (marker && step.speech) {
          const offset = marker.time + (step.speechOffset || 0) / 1000
          start = sameTrack ? Math.max(item.trackTime, offset) : offset
        } else if (marker && !cue.spoken) limit = marker.time
      }
    }
    animate(item, performance.now(), start, limit)
  }

  function animate(item, started, start, limit) {
    canvas.hidden = false
    let previous = started
    function tick(now) {
      const dt = (now - previous) / 1000
      // Draw more often during gestures, keeping idle and story playback inexpensive.
      const interval = item.moving ? 1 / 60 : 1 / 30
      if (now === started || dt >= interval - 0.001) {
        previous = now
        // Avoid simulating an entire suspended tab's worth of particle steps.
        try {
          draw(item, Math.min(limit, start + (now - started) / 1000), dt > 1 ? 1 / 30 : dt)
        } catch (error) {
          console.warn('MemoLobby drawing failed', error)
          item.fx.dispose()
          item.fx = item.rigs = null
          canvas.hidden = true
          if (item.gallery) $('background').style.backgroundImage = 'url("/images/' + item.model + '.webp")'
          return
        }
      }
      frame = requestAnimationFrame(tick)
    }
    tick(started)
  }

  function replay(info) {
    const item = entry
    const home = item?.named?.[info.model]
    if (!item || item.controller.signal.aborted) return
    item.interact = memoControls(info, item, home?.skeleton)
    if (home) animate(item, performance.now(), 0, Infinity)
  }

  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault()
    close()
    renderer = null
  })
  return {
    cue, prepare, show, showIllustration, replay, warm, preload, pause, close, cancelSpeech,
    get continues() { return continues },
    get active() { return !canvas.hidden },
    get delay() { return deadline === undefined ? null : Math.max(0, deadline - performance.now()) },
  }
})()

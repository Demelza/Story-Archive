'use strict'

// Keep one lobby resident, including while advancing between its captions.
const lobby = (() => {
  const canvas = document.getElementById('lobby')
  let renderer, entry, frame, deadline, continues, effectsIndex
  const speechTimers = []

  function pause() {
    cancelAnimationFrame(frame)
    for (const timer of speechTimers) clearTimeout(timer)
    speechTimers.length = 0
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

  async function loadRig(name, info, signal, folder = '/lobbies/') {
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
      page.setTexture(new spine.GLTexture(renderer.context, images[i]))
    }
    const reader = new spine.SkeletonBinary(new spine.AtlasAttachmentLoader(atlas))
    const data = reader.readSkeletonData(new Uint8Array(binary))
    return {
      name,
      pages: atlas.pages,
      pma: atlas.pages[0]?.pma ?? false,
      loops: data.animations.filter((track) => /^BG_Loop_/i.test(track.name)),
      scene: name.endsWith('_scene'),
      skeleton: new spine.Skeleton(data),
      idle: data.findAnimation('Idle_01') || data.findAnimation('Idle'),
      intro: data.findAnimation('Start_Idle_01') ||
        data.animations.find((a) => /^start_idle_0?1$/i.test(a.name)),
    }
  }

  async function loadModel(item) {
    const signal = item.controller.signal
    const response = await fetch('/lobbies/' + item.model + '.json', { signal })
    if (!response.ok) throw Error('Missing lobby ' + item.model)
    const { rigs, voices } = await response.json()
    item.speech = rigs[item.model].speech
    item.voices = voices
    if (prefs.reduce) return
    if (!window.spine) return
    if (!renderer) {
      const gl = canvas.getContext('webgl2') || canvas.getContext('webgl')
      if (!gl) return
      renderer = new spine.SceneRenderer(canvas, gl)
      renderer.camera.setViewport(3072, 1728)
      renderer.camera.position.set(0, 960, 0)
    }
    item.rigs = await Promise.all(
      Object.entries(rigs).map(([name, info]) => loadRig(name, info, signal)),
    )
  }

  function prepare(model) {
    if (entry?.model === model) return entry.ready
    close()
    const item = { model, controller: new AbortController(), idleTime: 0 }
    entry = item
    item.ready = loadModel(item).catch((error) => {
      if (!item.controller.signal.aborted) {
        item.controller.abort()
        console.warn('Using the Memorial Lobby still', error)
      }
    })
    return item.ready
  }

  function apply(track, skeleton, time, loop, weight = 1, last = -1, events = null) {
    track?.apply(skeleton, last, time, loop, events, weight, spine.MixBlend.replace, spine.MixDirection.mixIn)
  }

  // Keep the normal pose/gesture clock. Only forward new object-switch events
  // to the particle systems. Voice cues are still handled by memoControls.
  function poseMemo(item, rig, dt, clock) {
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
    animateTrack(rig.idle, skeleton, item.idleTime, true)
    for (const track of rig.loops) animateTrack(track, skeleton, item.idleTime, true)
    if (rig.name === item.model) item.moving = item.interact(skeleton, animateTrack, dt)
    if (current) {
      for (const effect of toggles.values()) {
        if (!current.has(effect.track)) effect.orphan = true
      }
      rig.previous = current
    }
    skeleton.updateWorldTransform(spine.Physics.update)
  }

  function disableEffects(item, error) {
    console.warn('MemoLobby effects unavailable', item.model, error)
    item.fx?.dispose()
    item.fx = null
    for (const rig of item.rigs) {
      rig.skeleton.scaleX = rig.skeleton.scaleY = 1
      rig.skeleton.x = rig.skeleton.y = 0
      if (rig.linear) {
        for (const { texture } of rig.pages) texture.update(texture.useMipMaps)
      }
    }
  }

  function draw(item, time, dt) {
    const gl = renderer.context.gl
    const width = Math.max(1, Math.min(1920, Math.round(canvas.clientWidth * devicePixelRatio)))
    if (canvas.width !== width) {
      canvas.width = width
      canvas.height = Math.round(width * 9 / 16)
      gl.viewport(0, 0, width, canvas.height)
    }
    item.idleTime += dt
    if (item.fx) {
      // Enter after the story opening. Ambient particles and lighting keep
      // running while a talk or gesture plays on top of the idle animation.
      const clock = 30 + item.idleTime
      try {
        item.fx.place(item.named, clock)
        for (const rig of item.rigs) {
          if (rig.visible) poseMemo(item, rig, dt, clock)
        }
        item.fx.draw(item.named, clock)
        return
      } catch (error) {
        disableEffects(item, error)
        dt = 0
      }
    }
    gl.clear(gl.COLOR_BUFFER_BIT)
    renderer.begin()
    for (const { skeleton, idle, tracks = [], scene, name } of item.rigs) {
      if (scene && !tracks.some((track) => time <= track.duration)) continue
      skeleton.setToSetupPose()
      skeleton.update(dt)
      apply(idle, skeleton, item.idleTime, true)
      for (const track of tracks) {
        if (time <= track.duration) apply(track, skeleton, time, false)
      }
      if (name === item.model && item.interact) item.moving = item.interact(skeleton, apply, dt)
      skeleton.updateWorldTransform(spine.Physics.update)
      renderer.drawSkeleton(skeleton)
    }
    renderer.end()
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
    const name = idleOnly ? '' : intro ? 'Start_Idle_01' : cue.animation
    for (const rig of item.rigs) {
      const data = rig.skeleton.data
      rig.tracks = name ? [intro ? rig.intro : data.findAnimation(name)] : []
      if (name.endsWith('_M')) rig.tracks.push(data.findAnimation(name.slice(0, -1) + 'A'))
      rig.tracks = rig.tracks.filter(Boolean)
    }

    // A single talk track often spans two or three reader advances. Seek to
    // the matching speech event on back/resume, and hold before the next one.
    const clips = item.speech[name] || []
    const duration = Math.max(
      (step.wait || 0) / 1000,
      ...item.rigs.flatMap((rig) => rig.tracks.map((track) => track.duration)),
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
      if (!clip || step.japanese || step.korean) continue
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
        draw(item, Math.min(limit, start + (now - started) / 1000), item.fx && dt > 1 ? 1 / 30 : dt)
      }
      frame = requestAnimationFrame(tick)
    }
    tick(started)
  }

  async function attachEffects(item) {
    if (!window.WebGL2RenderingContext || !(renderer.context.gl instanceof WebGL2RenderingContext)) return
    effectsIndex ??= load('memo-fx/index')
    const file = (await effectsIndex)[item.model]
    if (!file || item !== entry) return
    const { loadEffects } = await import('./fx.js')
    const signal = item.controller.signal
    const fx = await loadEffects(renderer, item.model, '/memo-fx/' + file, signal)
    if (item !== entry) return fx.dispose()
    item.fx = fx
    const backgrounds = await Promise.all(Object.entries(fx.backgrounds)
      .map(([name, layer]) => loadRig(name, layer, signal, '/memo-fx/')))
    if (item !== entry) return
    item.rigs.unshift(...backgrounds)
    item.named = Object.fromEntries(item.rigs.map((rig) => [rig.name, rig]))
    for (const name of fx.switches) {
      const rig = item.named[name]
      if (rig) {
        rig.toggles = new Map()
        rig.previous = new Map()
      }
    }
  }

  async function replay(info) {
    const ready = prepare(info.model)
    const item = entry
    await ready
    if (item !== entry || item.controller.signal.aborted) return
    const home = item.rigs?.find((rig) => rig.name === info.model)
    if (home) {
      try {
        await attachEffects(item)
      } catch (error) {
        if (item !== entry) return
        effectsIndex = null
        disableEffects(item, error)
      }
      if (item !== entry) return
    }
    item.interact = memoControls(info, item, home?.skeleton)
    if (home) animate(item, performance.now(), 0, Infinity)
  }

  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault()
    close()
    renderer = null
  })
  return {
    cue, prepare, show, replay, pause, close,
    get continues() { return continues },
    get active() { return !canvas.hidden },
    get delay() { return deadline === undefined ? null : Math.max(0, deadline - performance.now()) },
  }
})()

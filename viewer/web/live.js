// Animate the Spine scene that sits behind a story still.
;(() => {
  const canvas = document.getElementById('live')
  const flash = document.getElementById('flash')
  let index = {},
    current = '',
    ticket = 0,
    frame = 0,
    context,
    renderer,
    assets,
    loading,
    held = false,
    rigs = [],
    intro = [], // Opening rigs, played one after another before the closeup.
    opening = -1, // Which of them is on screen, or -1.
    due = false,
    wanted = '',
    playing = null,
    fx = null, // Timeline effects, when the scene has them.
    hands = null, // In the MemoLobbies tab: what the reader's touch does to the closeup.
    clock = 0 // Seconds along that timeline.
  const AMBIENT = 30 // A time past the opening, with only the ambient effects left.
  // Some rigs paint their light lines in pure green, for which the game puts in a colour brighter than white. The
  // closer to green, the more of it: u_key holds how near counts and how soft the edge is.
  const KEYED = `if (u_glow.a > 0.5) {
    vec4 own = texture2D(u_texture, v_texCoords);
    vec3 solid = own.rgb * own.a;
    float near = smoothstep(0.0, 1.0, (u_key.x + u_key.y - distance(solid, vec3(0.0, 1.0, 0.0))) / (2.0 * u_key.y));
    gl_FragColor.rgb = mix(solid, u_glow.rgb, near) / max(own.a, 1e-3) * v_light.rgb;
  }
  `
  // Spine's "screen" and "multiply" blending ignore how see-through the art is, so a faint light sheet covers
  // the scene at full strength. Such layers get their opacity multiplied in first, as in the game's own art.
  function fading(renderer) {
    const { batcher, batcherShader } = renderer
    const source = batcherShader.getFragmentSource().replace('void main () {', 'uniform float u_fade;\nuniform vec4 u_glow;\nuniform vec2 u_key;\nvoid main () {')
    const end = source.lastIndexOf('}')
    renderer.batcherShader = new spine.Shader(
      batcherShader.context,
      batcherShader.getVertexShaderSource(),
      source.slice(0, end) + KEYED + 'if (u_fade > 0.5) gl_FragColor.rgb *= gl_FragColor.a;\n}',
    )
    batcherShader.dispose()
    const begin = batcher.begin.bind(batcher),
      setBlendMode = batcher.setBlendMode.bind(batcher)
    const drawBatch = batcher.draw.bind(batcher)
    let fades = false,
      key = null
    const green = () => {
      const [[r, g, b] = [0, 0, 0], from = 0, soft = 1] = key || []
      renderer.batcherShader.setUniform4f('u_glow', r, g, b, key ? 1 : 0)
      renderer.batcherShader.setUniform2f('u_key', from, soft)
    }
    batcher.draw = (texture, ...rest) => {
      if ((texture.green || null) !== key) {
        batcher.flush()
        key = texture.green || null
        green()
      }
      drawBatch(texture, ...rest)
    }
    batcher.begin = (shader) => {
      fades = false
      renderer.batcherShader.setUniformf('u_fade', 0)
      key = null
      green()
      begin(shader)
    }
    batcher.setBlendMode = (mode, pma) => {
      const next = (mode === spine.BlendMode.Screen || mode === spine.BlendMode.Multiply) && !pma
      if (next !== fades) {
        batcher.flush()
        fades = next
        renderer.batcherShader.setUniformf('u_fade', next ? 1 : 0)
      }
      setBlendMode(mode, pma)
    }
    return renderer
  }
  const audio = new Audio()
  const ready = fetch('/live/index.json')
    .then((r) => (r.ok ? r.json() : {}))
    .then((data) => (index = data))
    .catch(() => {})
  const key = (value) =>
    value
      .split('/')
      .pop()
      .toLowerCase()
      .replace(/\.(ogg|wav|mp3)$/, '')

  const hush = () => audio.pause()
  // Let the next show() replay the animation it already has.
  const restart = () => {
    playing = null
    due = true
  }

  function hide() {
    ticket++
    current = ''
    cancelAnimationFrame(frame)
    audio.pause()
    assets?.dispose()
    assets = null
    rigs = []
    playing = null
    held = false
    intro = []
    opening = -1
    fx?.dispose()
    fx = null
    hands = null
    flash.style.opacity = 0
    canvas.style.background = ''
    canvas.hidden = true
  }

  // Black in place of the still image, until the scene can be drawn.
  function cover() {
    if (context && !context.gl) return
    canvas.style.background = 'black'
    if (context) {
      // Otherwise the canvas would still hold the last scene's picture.
      const { gl } = context
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.clearColor(0, 0, 0, 1)
      gl.clear(gl.COLOR_BUFFER_BIT)
    }
    canvas.hidden = false
  }

  function speak(scene, event, options) {
    const names = [event.stringValue, event.data.stringValue, event.data.audioPath, event.data.name]
    const clips = names.filter(Boolean).map((n) => scene.voices[key(n)])
    const clip = clips.find(Boolean)
    const { language, volume, muted } = options()
    if (!clip || muted || language === 'off') return
    const file = language === 'both' ? clip.jp || clip.kr : clip[language]
    if (!file) return
    audio.src = '/live/' + file
    audio.volume = volume
    audio.play().catch(() => {})
  }

  // EnableObject and DisableObject events switch a scene's extra effects by number.
  function toggle(toggles, entry, event) {
    const match = /^(enable|disable)object$/i.exec(event.data.name)
    if (!match) return
    if (match[1].toLowerCase() === 'disable') toggles.delete(event.intValue)
    else toggles.set(event.intValue, { at: clock, track: entry.trackIndex })
  }

  // Start a rig's resting animations. A background loop (BG_Loop_*) runs beside
  // them from the first frame, through the opening animation too.
  function rest({ state, data, toggles, opening }, opens = true) {
    toggles.clear()
    const has = (animation) => !!data.findAnimation(animation)
    const idle = has('Idle_01') ? 'Idle_01' : data.animations[0]?.name
    if (opens && opening) {
      state.setAnimation(0, opening, false)
      if (idle) state.addAnimation(0, idle, true, 0)
    } else if (idle) state.setAnimation(0, idle, true)
    data.animations
      .filter((a) => /^BG_Loop_/i.test(a.name))
      .forEach((a, i) => state.setAnimation(4 + i, a.name, true))
  }

  // Some scenes use talks without a voice or a body part for a new pose. Those stay until the next one: they
  // repeat if they end the way they began, and otherwise hold their last moment.
  function poses({ data, silent }, name) {
    if (silent.has(name)) return silent.get(name)
    const animation = data.findAnimation(name)
    let answer = null
    if (!data.findAnimation(name.replace(/_M$/, '_A')) && !animation.timelines.some((line) => line.events)) {
      const at = (time) => {
        const skeleton = new spine.Skeleton(data)
        skeleton.setToSetupPose()
        animation.apply(skeleton, 0, time, false, [], 1, spine.MixBlend.setup, spine.MixDirection.mixIn)
        skeleton.updateWorldTransform(spine.Physics.pose)
        return skeleton
      }
      const first = at(0),
        last = at(animation.duration)
      answer = {
        loop:
          first.bones.every((b, i) => Math.hypot(b.worldX - last.bones[i].worldX, b.worldY - last.bones[i].worldY) < 1) &&
          first.slots.every((s, i) => s.getAttachment() === last.slots[i].getAttachment()),
      }
    }
    silent.set(name, answer)
    return answer
  }

  // Switch to the animation the script asks for. A talk runs once over the idle
  // loop: _M moves the mouth and carries the voice events, _A moves the body.
  function play() {
    if (!rigs.length || playing === wanted) return
    if (due && intro.length && !/^Talk_/.test(wanted)) {
      opening = 0
      clock = 0
      for (const rig of [...intro, ...rigs]) rig.begin()
    }
    due = false
    playing = wanted
    audio.pause()
    for (const rig of rigs) {
      const { skeleton, state, toggles } = rig
      for (const on of toggles.values()) if (on.track === 1 || on.track === 2) on.orphan = true
      const has = (animation) => !!skeleton.data.findAnimation(animation)
      const talk = /^Talk_.*_M$/.test(wanted)
      const pose = talk && has(wanted) ? poses(rig, wanted) : null
      if (pose) {
        state.setAnimation(1, wanted, pose.loop).mixDuration = 0
        if (state.getCurrent(2)) state.setEmptyAnimation(2, 0.2)
        rig.posing = true
        continue
      }
      const mix = rig.posing ? 0 : 0.2
      rig.posing = false
      for (const [track, name] of [
        [1, talk ? wanted : ''],
        [2, talk ? wanted.replace(/_M$/, '_A') : ''],
      ]) {
        if (name && has(name)) {
          state.setAnimation(track, name, false).mixDuration = mix
          state.addEmptyAnimation(track, 0.2, 0)
        } else if (state.getCurrent(track)) state.setEmptyAnimation(track, mix)
      }
      // Scenes without talk tracks name a looping animation of their own.
      if (!talk && wanted && has(wanted) && state.getCurrent(0)?.animation.name !== wanted) {
        const intro = !!rig.opening && state.getCurrent(0)?.animation.name === rig.opening
        if (!(intro && wanted === 'Idle_01')) state.setAnimation(0, wanted, true)
      }
    }
  }

  // Milliseconds left in the talk that is playing. A pose is never waited for.
  function remaining() {
    if (opening >= 0 && fx) return Math.max(0, fx.opening - clock) * 1000
    if (opening >= 0) return intro.slice(opening).reduce((sum, rig) => sum + rig.left(), 0) * 1000
    const left = rigs.map(({ state, posing }) => {
      const entry = state.getCurrent(1)
      return entry && !posing ? (entry.animationEnd - entry.trackTime) * 1000 : 0
    })
    return Math.max(0, ...left)
  }

  // Touch areas are measured from the middle of the game's lobby, where every student stands 962 units lower.
  const FLOOR = 962
  const talksOf = (data) => data.animations.map((a) => a.name).filter((n) => /^Talk_\d+_M$/.test(n)).sort()
  // Where on the lobby a point of the stage is, both counted from the middle: x and y from -0.5 to 0.5.
  const spot = (x, y, width, height, middle) => ({ x: x * width, y: y * height + middle - FLOOR })

  // Two students spell the name of their opening in another way (Start_Idle_1, Start_idle_01).
  const openingOf = (data, touch) =>
    data.animations.find(({ name }) => (touch ? /^Start_Idle_0?1$/i.test(name) : name === 'Start_Idle_01'))?.name

  // Whether the closeup has yet to come to rest.
  function starting() {
    const { state, opening: name } = rigs.at(-1)
    return opening >= 0 || (!!name && state.getCurrent(0)?.animation.name === name)
  }

  // Leave the opening for the closeup at rest.
  function skip() {
    if (!starting()) return
    opening = -1
    clock = Math.max(clock, AMBIENT)
    audio.pause()
    flash.style.opacity = 0
    canvas.style.background = ''
    for (const rig of rigs) {
      rig.state.clearTracks()
      rig.skeleton.setToSetupPose()
      rest(rig, false)
    }
  }

  // What memo.js needs to play with a scene on screen.
  const figure = ({ skeleton, data }) => ({
    skeleton,
    talks: talksOf(data),
    starting,
    skip,
    say(name) {
      wanted = name
      playing = null
      play()
    },
    quiet() {
      audio.pause()
      if (/^Talk_/.test(wanted)) this.say('Idle_01')
    },
    spot(x, y) {
      const { position, viewportWidth, viewportHeight } = renderer.camera
      return spot(x, y, viewportWidth, viewportHeight, position.y)
    },
    on: (bone) => ({ x: bone.worldX, y: bone.worldY - FLOOR }),
  })

  // The same for the still image: without motion or WebGL, a click still plays the voices.
  async function still(name, options) {
    await ready
    const scene = index[name],
      stamp = ticket
    if (!scene || !window.spine) return null
    const path = '/live/' + scene.layers.at(-1)
    const [atlas, skeleton] = await Promise.all([
      fetch(path + '.atlas').then((r) => r.text()),
      fetch(path + '.skel').then((r) => r.arrayBuffer()),
    ])
    const loader = new spine.AtlasAttachmentLoader(new spine.TextureAtlas(atlas))
    const data = new spine.SkeletonBinary(loader).readSkeletonData(new Uint8Array(skeleton))
    const timers = []
    const quiet = () => {
      timers.splice(0).forEach(clearTimeout)
      audio.pause()
    }
    return {
      talks: talksOf(data),
      say(talk) {
        quiet()
        for (const { events = [] } of data.findAnimation(talk).timelines)
          for (const event of events)
            timers.push(setTimeout(() => stamp === ticket && speak(scene, event, options), event.time * 1000))
      },
      quiet,
      spot: (x, y) => spot(x, y, 3072 / 0.94, 1728 / 0.94, 960),
    }
  }

  // options() is read at each event so settings and recorded lines take effect at once.
  // touch(figure) makes the scene react to the reader: the function that it returns moves the closeup on every frame.
  async function show(name, animation, options, touch) {
    wanted = animation
    await ready
    if (name === current) {
      await loading
      return play()
    }
    hide()
    const scene = index[name]
    if (!scene || !window.spine) return
    context ||= new spine.ManagedWebGLRenderingContext(canvas, { alpha: true })
    if (!context.gl) return // No WebGL here: the still image stays, and the story goes on over it.
    current = name
    cover()
    const stamp = ticket
    renderer ||= fading(new spine.SceneRenderer(canvas, context))
    const manager = (assets = new spine.AssetManager(context))
    // Full paths, not a path prefix: the runtime's dispose() applies a prefix twice.
    const paths = scene.layers.map((layer) => '/live/' + layer)
    const openings = (scene.intro || []).map((layer) => '/live/' + layer)
    for (const layer of [...paths, ...openings]) {
      manager.loadBinary(layer + '.skel')
      manager.loadTextureAtlas(layer + '.atlas')
    }
    try {
      loading = manager.loadAll().catch(() => {})
      await manager.loadAll()
    } catch (error) {
      console.warn('Animated scene unavailable', name, error)
      canvas.hidden = true
      canvas.style.background = ''
      return // The still image underneath stays visible.
    }
    if (stamp !== ticket) return
    if (scene.effects && window.liveFx) {
      try {
        const loaded = await liveFx.load(context.gl, '/live/' + scene.effects)
        if (stamp !== ticket) return loaded.dispose()
        fx = loaded
        // Without an opening rig the closeup's own first animation is the opening.
        // Joining at a spoken line skips the opening's flashes.
        const starts = !openings.length && !/^Talk_/.test(wanted)
        clock = starts ? 0 : AMBIENT
      } catch (error) {
        console.warn('Scene effects unavailable', name, error)
      }
    }
    const load = (layer) => {
      const atlas = manager.require(layer + '.atlas')
      const reader = new spine.SkeletonBinary(new spine.AtlasAttachmentLoader(atlas))
      const data = reader.readSkeletonData(manager.require(layer + '.skel'))
      const skeleton = new spine.Skeleton(data)
      const state = new spine.AnimationState(new spine.AnimationStateData(data))
      const toggles = new Map() // Effects the animation has switched on.
      state.addListener({
        event: (entry, event) => {
          if (stamp !== ticket) return
          toggle(toggles, entry, event)
          speak(scene, event, options)
        },
      })
      const rig = { skeleton, state, data, toggles, opening: openingOf(data, touch), silent: new Map(), posing: false, pages: atlas.pages, pma: atlas.pages[0]?.pma ?? false }
      rest(rig)
      return rig
    }
    rigs = paths.map((layer) => {
      const rig = load(layer)
      rig.begin = () => {
        rig.posing = false
        rig.state.clearTracks()
        rig.skeleton.setToSetupPose()
        rest(rig)
      }
      return rig
    })
    intro = openings.map((layer) => {
      const rig = load(layer)
      const animations = rig.data.animations.filter((a) => a.name !== 'Dummy')
      const length = Math.max(0, ...animations.map((a) => a.duration))
      let elapsed = 0
      rig.begin = () => {
        elapsed = 0
        rig.state.clearTracks()
        rig.skeleton.setToSetupPose()
        animations.forEach((a, track) => rig.state.setAnimation(track, a.name, false))
      }
      rig.tick = (delta) => (elapsed += delta)
      rig.left = () => Math.max(0, length - elapsed)
      return rig
    })
    if (touch) {
      due = true // Its opening plays each time a lobby is opened.
      hands = touch(figure(rigs.at(-1)))
    }
    play()
    let last = performance.now()
    const draw = (now) => {
      if (stamp !== ticket) return
      // An open dialog freezes the scene and its voice, like the subtitle clock.
      const frozen = document.getElementById('modal').open
      if (frozen && !audio.paused) {
        held = true
        audio.pause()
      } else if (!frozen && held) {
        held = false
        audio.play().catch(() => {})
      }
      const delta = frozen ? 0 : Math.min(Math.max(now - last, 0) / 1000, 0.1)
      last = now
      const width = Math.round(canvas.clientWidth * devicePixelRatio)
      const height = Math.round(canvas.clientHeight * devicePixelRatio)
      if (width && (canvas.width !== width || canvas.height !== height)) {
        canvas.width = width
        canvas.height = height
      }
      context.gl.viewport(0, 0, canvas.width, canvas.height)
      // Same framing as the baked still: poses.mjs scales by 0.94 around y = 960.
      renderer.camera.position.set(0, 960, 0)
      renderer.camera.setViewport(3072 / 0.94, 1728 / 0.94)
      renderer.camera.update()
      if (fx) {
        timeline(delta)
        if (opening < 0) canvas.style.background = ''
        frame = requestAnimationFrame(draw)
        return
      }
      // The opening is opaque so the closeup still cannot show through it.
      context.gl.clearColor(0, 0, 0, opening >= 0 ? 1 : 0)
      context.gl.clear(context.gl.COLOR_BUFFER_BIT)
      renderer.begin()
      const visible = opening >= 0 ? [intro[opening]] : rigs
      for (const { skeleton, state, pma } of visible) {
        state.update(delta)
        pose(skeleton, state, delta)
        skeleton.update(delta)
        skeleton.updateWorldTransform(spine.Physics.update)
        renderer.drawSkeleton(skeleton, pma)
      }
      renderer.end()
      if (opening < 0) canvas.style.background = ''
      if (opening >= 0) {
        const rig = intro[opening]
        rig.tick(delta)
        // Fade to white over the last moments, then reveal the closeup.
        if (opening === intro.length - 1) flash.style.opacity = Math.max(0, 1 - rig.left() / 0.5)
        if (!rig.left() && ++opening === intro.length) {
          opening = -1
          canvas.style.background = ''
        }
      } else if (flash.style.opacity > 0) {
        flash.style.opacity = Math.max(0, flash.style.opacity - delta / 0.6)
      }
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)

    // The touch goes on top of the scene's own animation. What it moved must fall back once it lets go.
    function pose(skeleton, state, delta) {
      const touched = hands && skeleton === rigs.at(-1).skeleton
      if (touched) skeleton.setToSetupPose()
      state.apply(skeleton)
      if (touched) hands(skeleton, lay, delta)
    }
    function lay(animation, skeleton, time, loop, weight = 1) {
      animation.apply(skeleton, -1, time, loop, null, weight, spine.MixBlend.replace, spine.MixDirection.mixIn)
    }

    // One clock drives both rigs, the particles, the flash and the filters.
    function timeline(delta) {
      clock += delta
      const named = {}
      paths.forEach((path, i) => (named[scene.layers[i]] = rigs[i]))
      openings.forEach((path, i) => (named[scene.intro[i]] = intro[i]))
      const starting = opening >= 0
      fx.place(named, clock)
      for (const [layer, rig] of Object.entries(named)) {
        // The closeup's animation begins when the timeline reaches it.
        const step = starting && layer === fx.name ? Math.min(delta, Math.max(0, clock - fx.closeup)) : delta
        rig.state.update(step)
        pose(rig.skeleton, rig.state, step)
        rig.skeleton.update(step)
        rig.skeleton.updateWorldTransform(spine.Physics.update)
      }
      fx.draw(named, clock, renderer, options().zoom)
      if (starting && clock >= fx.opening) {
        opening = -1
        canvas.style.background = ''
      }
    }
  }
  // A scene that cannot be shown leaves the still image, not the black cover.
  const attempt = (name, ...rest) =>
    show(name, ...rest).catch((error) => {
      if (current === name) hide()
      throw error
    })
  window.live = { show: attempt, still, hide, cover, hush, remaining, restart }
})()

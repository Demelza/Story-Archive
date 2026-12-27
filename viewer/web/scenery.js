'use strict'

// Story camera and effect placement adapted from Moffein's Story-Archive PR #2.
const scenery = (() => {
  const picture = document.getElementById('background')
  const whole = { x: 0, y: 0, width: 3160 }
  let pending, weather, pan, shake, lastTarget, overscan = 1

  function initial() {
    return { camera: whole, weather: [], bursts: [], shake: false, pan: null, weatherChanged: false }
  }

  function apply(scene, step) {
    // Every script row repeats the target, including while a pan is in progress.
    // Missing commands restore the normal view and end environmental effects.
    const { x = 0, y = 0, width, time = 0 } = step.camera || whole
    const old = scene.camera
    if (x !== old.x || y !== old.y || width !== old.width) {
      scene.pan = time > 10 ? { from: old, time } : null
      scene.camera = { x, y, width }
    }
    const names = step.weather || []
    if (scene.weather.join() !== names.join()) {
      scene.weatherChanged = true
      scene.weather = names
    }
    if (step.shake) scene.shake = true
    for (const mark of step.bursts || []) {
      const actor = scene.cast[mark.slot]
      const place = ((actor?.position ?? mark.slot ?? 3) - 3) * 0.142 * 2960
      const next = { ...mark, place, key: scene.at + '/' + scene.bursts.length + '/' + (mark.slot || 0) }
      if (actor && mark.effect === 'p_glitch') actor.glitch = next
      else scene.bursts.push(next)
    }
  }

  function direct(scene, step) {
    for (const row of step.before || [])
      if (!row.branch || row.branch === scene.branch) apply(scene, row)
    apply(scene, step)
  }

  function camera(scene, image) {
    const changed = image.src !== picture.picture?.src
    picture.picture = image
    picture.style.backgroundImage = 'url("' + image.src + '")'
    // The game leaves a small margin around ordinary backdrops for the shake.
    // Animated scenes and their stills already fill the viewport.
    overscan = image.naturalWidth / image.naturalHeight < 16 / 9 && !scene.bg.endsWith('.webp') ? 1 / 0.93613 : 1
    const place = ({ x, y, width }) => {
      const scale = overscan * whole.width / width
      return 'scale(' + scale + ') translate(' + (-x / 31.6) + 'cqw,' + (y / 31.6) + 'cqw)'
    }
    const target = place(scene.camera)
    // CSS serialisation rounds the scale, so compare the original targets.
    if (changed || prefs.reduce || scene.pan || lastTarget !== target) {
      pan?.cancel()
      lastTarget = target
      picture.style.transform = target
      if (scene.pan && !prefs.reduce)
        pan = picture.animate({ transform: [place(scene.pan.from), target] }, { id: 'pan', duration: scene.pan.time })
    }
    if (changed || prefs.reduce || scene.shake) shake?.cancel()
    if (!scene.shake || prefs.reduce) return
    // The horizontal recoil decays over 36 frames at 60 Hz.
    const swings = [
      0, 18.4, 58.2, 95, 104.3, 78.6, 35, -7.6, -30.3, -18.6, 15.2, 49, 61.8, 56.1, 41.7, 23.1, 4.8, -8.8, -13.4, -10.4,
      -3.7, 4.7, 13, 19.4, 21.9, 20.4, 16.4, 11, 5.5, 1.1, -1.3, -3, -4.2, -4.7, -4.3, -2.9, 0,
    ]
    shake = picture.animate({ translate: swings.map((x) => x / 31.6 + 'cqw 0') }, { id: 'shake', duration: 600 })
  }

  function settings() {
    const transform = getComputedStyle(picture).transform
    const scale = transform === 'none' ? 1 : new DOMMatrixReadOnly(transform).a
    return { volume: Number(prefs.effects), zoom: scale / overscan, still: prefs.reduce }
  }

  async function prepare(scene, step, cast) {
    pending?.abort()
    pending = new AbortController()
    const { signal } = pending
    if (step.battle || step.video || scene.lobby) return () => weather?.clear()
    const actors = Object.values(cast)
    const radio = actors.some((actor) => actor.radio)
    const names = prefs.reduce ? [] : scene.weather
    const marks = prefs.reduce ? [] : [...scene.bursts, ...actors.map((a) => a.glitch).filter(Boolean)]
    if (!weather && !radio && !names.length && !marks.length) return
    try {
      weather ??= await import('./weather.js')
      signal.throwIfAborted()
      return await weather.plan(names, marks, radio, settings, signal)
    } catch (error) {
      if (!signal.aborted) console.warn('Story effects unavailable', error)
      return () => weather?.clear()
    }
  }

  function clear() {
    pending?.abort()
    weather?.clear()
    pan?.cancel()
    shake?.cancel()
    picture.style.transform = ''
    lastTarget = null
    picture.picture = null
  }

  return { initial, direct, camera, prepare, clear }
})()

'use strict'

// Keep the portrait, its motion and the emote in a single moving layer.
// Coordinates and entrance/exit paths follow Moffein's Story-Archive PR #2.
const castView = (() => {
  const cast = document.getElementById('cast')
  const unit = 100 / 2960 // Game coordinates to hundredths of the stage width.
  const sides = {
    al: [3500, 3200, 2331, 3000, 3000],
    ar: [-2500, -2333, -3000, -3000, -3000],
    dl: [-3000, -3000, -3000, -3000, -3000],
    dr: [3500, 3200, 3000, 3200, 3200],
  }
  let loading, emotes = {}
  const pictures = []

  function preload() {
    return loading ??= load('emotes/index').then(async (data) => {
      const files = new Set(Object.values(data).flatMap((e) => e.parts.map((p) => p.image)))
      for (const file of files) {
        const image = new Image()
        image.src = '/emotes/' + file
        pictures.push(image)
      }
      await Promise.allSettled(pictures.map((image) => image.decode()))
      emotes = data
    }).catch((error) => console.warn('Emotes unavailable', error))
  }

  function clearMark(layer) {
    layer.sound?.pause()
    layer.sound = null
    layer.querySelector('.emote')?.remove()
  }

  function remove(layer) {
    clearMark(layer)
    layer.remove()
  }

  function clear() {
    for (const layer of [...cast.children]) remove(layer)
  }

  function mark(layer, name) {
    clearMark(layer)
    const data = emotes[name]
    if (!data?.parts?.length) return
    const box = document.createElement('div')
    box.className = 'emote'
    box.dataset.emote = name
    box.setAttribute('aria-hidden', 'true')
    layer.append(box)
    for (const { image, size, pivot, frames } of data.parts) {
      const part = document.createElement('span')
      Object.assign(part.style, {
        backgroundImage: 'url("/emotes/' + image + '")',
        width: size[0] * unit + 'cqw',
        height: size[1] * unit + 'cqw',
        left: -size[0] * pivot[0] * unit + 'cqw',
        top: -size[1] * pivot[1] * unit + 'cqw',
        transformOrigin: pivot[0] * 100 + '% ' + pivot[1] * 100 + '%',
      })
      box.append(part)
      const pose = ([a, b, c, d, x, y, opacity]) => ({
        transform: 'translate(' + x * unit + 'cqw,' + y * unit + 'cqw) matrix(' + [a, b, c, d, 0, 0] + ')',
        opacity,
      })
      if (prefs.reduce) Object.assign(part.style, pose(frames[Math.floor(frames.length * 0.6)]))
      else part.animate(frames.map(pose), { duration: data.length * 1000, fill: 'both' })
    }
    if (data.sound && prefs.effects > 0) {
      const sound = layer.sound = new Audio('/emotes/' + data.sound.file)
      sound.volume = Math.min(1, prefs.effects * data.sound.volume * 0.52)
      sound.play().catch(() => {})
    }
    // A replacement may arrive before this timer fires. Remove only this mark.
    setTimeout(() => box.remove(), data.length * 1000)
  }

  function slide(layer, start, end, leaving) {
    return layer.animate({ left: [start + '%', end + '%'] }, {
      id: 'slide', duration: 600, easing: 'cubic-bezier(.3333,.6667,.6667,1)',
      fill: leaving ? 'forwards' : 'none',
    })
  }

  function fade(layer, leaving) {
    // The story screen fades through black. Convert linear light to sRGB.
    const frames = Array.from({ length: 21 }, (_, i) => {
      const light = (1 - Math.cos(Math.PI * i / 20)) / 2
      const shade = light <= 0.0031308 ? light * 12.92 : 1.055 * light ** (1 / 2.4) - 0.055
      return { filter: 'brightness(' + shade + ')', opacity: Math.min(1, i / 3) }
    })
    return layer.animate(leaving ? frames.reverse() : frames, {
      id: 'fade', duration: 700, fill: leaving ? 'forwards' : 'none',
    })
  }

  function commit(actors) {
    const keep = new Set()
    for (const { img, actor } of actors) {
      const { slot, model } = img.dataset
      let layer = [...cast.children].find((item) => {
        const old = item.firstElementChild.dataset
        return old.slot === slot && old.model === model && !item.dataset.leaving
      })
      const previous = layer?.firstElementChild
      const place = parseFloat(img.style.left)
      let delta = 0
      if (!layer) {
        layer = document.createElement('div')
        layer.className = 'actor'
        layer.append(img)
        cast.append(layer)
      } else {
        const old = parseFloat(previous.style.left)
        if (old !== place || actor.exit) {
          // A second move can interrupt the first one between two slots.
          delta = old - place + parseFloat(getComputedStyle(layer).left) * 100 / (cast.clientWidth || 1)
        }
        if (previous.src !== img.src) previous.replaceWith(img)
        else {
          previous.className = img.className
          previous.style.cssText = img.style.cssText
        }
      }
      keep.add(layer)
      layer.style.setProperty('--place', img.style.left)
      layer.style.zIndex = img.style.zIndex
      if (actor.emote) mark(layer, actor.emote)
      if (prefs.reduce) {
        layer.className = 'actor'
        for (const animation of layer.getAnimations()) animation.cancel()
        continue
      }

      const transition = actor.exit || actor.enter
      if (transition || delta) {
        for (const animation of layer.getAnimations()) {
          if (animation.id === 'slide' || (transition && animation.id === 'fade')) animation.cancel()
        }
      }
      const fall = actor.exit?.startsWith('falldown')
      const action = fall ? actor.exit : actor.action
      if (action) {
        // Preserve a running clip across expression swaps, but restart explicit repeats.
        if (layer.classList.contains(action)) {
          layer.className = 'actor'
          layer.getBoundingClientRect()
        }
        layer.className = 'actor ' + action
      }
      let animation
      if (fall) {
        animation = layer.getAnimations().find((a) => a.animationName === 'sc-' + action)
      } else if (sides[transition]) {
        const edge = 50 + (sides[transition][slot - 1] ?? 0) * unit - place
        animation = actor.exit ? slide(layer, delta, edge, true) : slide(layer, edge, 0, false)
      } else {
        if (delta) slide(layer, delta, 0, false)
        if (transition) animation = fade(layer, !!actor.exit)
      }
      if (actor.exit) {
        layer.dataset.leaving = actor.exit
        if (animation) animation.onfinish = () => remove(layer)
        else remove(layer)
      }
    }
    for (const layer of [...cast.children]) if (!keep.has(layer)) remove(layer)
  }

  return { preload, commit, clear, sound: (name) => emotes[name]?.sound }
})()

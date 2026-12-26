// Emotes that pop up beside a character's head: "!", "...", a drop of sweat. import/emotes.py reads their pictures,
// movements and sounds from the game.
;(() => {
  const layer = document.getElementById('emotes'),
    UNIT = 100 / 2960, // One unit of the game's screen, in hundredths of the stage's width.
    HEAD = [-257, 388], // Where they sit, seen from the character's place. y points up.
    LOWER = 195, // How far down a close-up brings all of it.
    LEVEL = 0.52 // Their sounds against those the scripts play, measured from a recording.
  let ready, // The game's emotes by name, once loaded.
    playing = [] // { key, slot, box, audio }

  const load = () =>
    (ready ??= fetch('/live/emotes.json')
      .then((r) => (r.ok ? r.json() : {}))
      .then(async (emotes) => {
        const files = new Set(Object.values(emotes).flatMap(({ parts }) => parts.map(({ image }) => image)))
        const pictures = [...files].map((file) => Object.assign(new Image(), { src: '/live/' + file }))
        await Promise.allSettled(pictures.map((picture) => picture.decode()))
        load.kept = pictures // So that they stay decoded.
        return emotes
      })
      .catch(() => ({})))

  const beside = (place, scale) => `calc(50% + ${(place + HEAD[0] * scale) * UNIT}cqw)`
  // `from` and `to` are given when the character slides in or out on this beat, `motion` when it moves on the spot.
  function settle(box, { place, scale, from, to, motion }, still) {
    box.style.left = beside(place, scale)
    if (!still && (from ?? to) !== undefined)
      box.animate(
        { left: [beside(from ?? place, scale), beside(to ?? place, scale)] },
        { duration: 600, easing: 'cubic-bezier(0.3333, 0.6667, 0.6667, 1)', fill: to === undefined ? 'none' : 'forwards' },
      )
    if (!still && motion) window.motions.play(box, motion, { pivot: [-HEAD[0], HEAD[1]], keep: motion.startsWith('fall') })
    box.style.top = `calc(50% - ${(HEAD[1] * scale - (scale > 1 ? LOWER : 0)) * UNIT}cqw)`
    box.style.scale = scale
  }

  function drop(item, silent) {
    if (silent) item.audio?.pause()
    item.box.remove()
    playing = playing.filter((other) => other !== item)
  }

  function start(mark, emote, spot, { volume, still }) {
    const box = document.createElement('div')
    settle(box, spot, still)
    for (const { image, size, pivot, frames } of emote.parts) {
      const part = document.createElement('img')
      part.src = '/live/' + image
      part.alt = ''
      Object.assign(part.style, {
        width: size[0] * UNIT + 'cqw',
        height: size[1] * UNIT + 'cqw',
        left: -size[0] * pivot[0] * UNIT + 'cqw',
        top: -size[1] * pivot[1] * UNIT + 'cqw',
        transformOrigin: `${pivot[0] * 100}% ${pivot[1] * 100}%`,
      })
      // Without motion it is simply there for a while, as it looks once it has settled.
      const shown = still ? [frames[Math.floor(frames.length * 0.6)]] : frames
      part.animate(
        [...shown, ...(still ? shown : [])].map(([a, b, c, d, x, y, opacity]) => ({
          transform: `translate(${x * UNIT}cqw, ${y * UNIT}cqw) matrix(${a}, ${b}, ${c}, ${d}, 0, 0)`,
          opacity,
        })),
        { duration: emote.length * 1000, fill: 'both' },
      )
      box.append(part)
    }
    const item = { key: mark.key, slot: mark.slot, box }
    if (emote.sound && volume > 0) {
      item.audio = new Audio('/live/' + emote.sound.file)
      item.audio.volume = Math.min(1, volume * LEVEL * emote.sound.volume)
      item.audio.play().catch(() => {})
    }
    playing.push(item)
    layer.append(box)
    // The first part's animation outlives nothing: all take as long as the emote.
    box.firstElementChild.getAnimations()[0].finished.then(
      () => drop(item),
      () => {},
    )
  }

  // `marks` are the emotes of this beat, each { key, slot, emote }, `spots` says where the characters are now:
  // { slot: { place, scale } }. Emotes still showing go on beside their character, and go when it does.
  async function show(marks, spots, options) {
    const emotes = marks.length ? await load() : null
    for (const item of [...playing])
      if (spots[item.slot]) settle(item.box, spots[item.slot], options?.still)
      else drop(item, true)
    for (const mark of marks) {
      const emote = emotes[mark.emote],
        spot = spots[mark.slot]
      if (!emote || !spot || playing.some(({ key }) => key === mark.key)) continue
      playing.filter(({ slot }) => slot === mark.slot).forEach((item) => drop(item, true))
      start(mark, emote, spot, options)
    }
  }

  function clear() {
    for (const item of [...playing]) drop(item, true)
  }

  window.emotes = { load, show, clear }
})()

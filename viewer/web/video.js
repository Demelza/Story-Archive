'use strict'

// The game supplies a silent VP9 movie and a separate Vorbis track. Use the
// picture as the clock, including when a soundtrack ends before the credits.
const storyVideo = (() => {
  const film = document.getElementById('film')
  const status = document.getElementById('filmStatus')
  const sound = new Audio()
  let files, tracks = [], attempt = 0, blocked = false, loading

  function preload(pair) {
    if (!pair || files === pair) return
    files = pair
    tracks = pair[1] ? [film, sound] : [film]
    tracks.forEach((track, i) => {
      track.preload = 'metadata'
      track.src = '/video/' + pair[i]
    })
  }

  function pause() {
    ++attempt
    clearTimeout(loading)
    for (const track of tracks) track.pause()
  }

  function stop() {
    pause()
    film.hidden = status.hidden = true
    status.replaceChildren()
    for (const track of tracks) {
      track.removeAttribute('src')
      track.load()
    }
    tracks = []
    files = null
    blocked = false
  }

  function failed(error) {
    if (film.hidden || blocked) return
    pause()
    blocked = true
    const denied = error?.name === 'NotAllowedError'
    status.replaceChildren(denied ? 'Playback paused' : 'Unable to play this video')
    if (files) status.append(button(denied ? 'Play video' : 'Retry', () => {
      blocked = false
      if (!denied) for (const track of tracks) track.load()
      resume()
    }, 'gold'))
    status.append(button('Skip', complete))
    status.hidden = false
  }

  function complete() {
    if (film.hidden || $('modal').open) return
    // Natural completion must advance even when the reader hid the UI.
    $('stage').classList.remove('clean')
    advance()
  }

  function sync() {
    if (film.hidden || tracks.length < 2 || !sound.readyState) return
    if (film.currentTime < sound.duration && Math.abs(sound.currentTime - film.currentTime) > 0.18)
      sound.currentTime = film.currentTime
  }

  function resume() {
    if (film.hidden || blocked || $('modal').open) return
    if (film.ended) return complete()
    if (tracks.some((track) => track.error)) return failed()
    if (tracks.some((track) => !track.ended && track.readyState < HTMLMediaElement.HAVE_FUTURE_DATA)) {
      pause()
      loading = setTimeout(() => {
        status.textContent = 'Loading video…'
        status.hidden = false
      }, 600)
      return
    }
    clearTimeout(loading)
    status.hidden = true
    sync()
    const ticket = attempt
    for (const track of tracks) {
      if (!track.paused || track.ended) continue
      track.play().catch((error) => {
        if (ticket === attempt) failed(error)
      })
    }
  }

  for (const track of [film, sound]) {
    track.oncanplay = track.onwaiting = resume
    track.onerror = () => { if (track.error) failed(track.error) }
  }
  film.ontimeupdate = sync
  film.onended = () => { if (film.ended) complete() }

  function start(pair) {
    if (!pair) stop()
    preload(pair)
    film.hidden = false
    if (!files) return failed()
    for (const track of tracks) track.preload = 'auto'
    resume()
  }

  function volume(level) {
    film.volume = sound.volume = Number(level)
  }
  return { preload, start, pause, resume, stop, volume }
})()

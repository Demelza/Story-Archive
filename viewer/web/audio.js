'use strict'

function voicePath(clip) {
  if (prefs.language === 'both') return clip.japanese || clip.korean
  if (prefs.language === 'jp') return clip.japanese
  if (prefs.language === 'kr') return clip.korean
}

function storyMusic() {
  return prefs.language === 'kr' && state.musicKorean ? state.musicKorean : state.music
}

// Scene voices are timed relative to the first spoken caption. A normal
// advance within that track keeps the audio clock running. Seeking, resuming
// or changing scenes starts a new clock at the authored caption offset.
const speech = (() => {
  let track, started
  const timers = new Set()

  function stop() {
    for (const id of timers) clearTimeout(id)
    timers.clear()
    track = null
    voice.pause()
  }

  function start(step) {
    const direct = voicePath(step)
    if (direct) return play(voice, direct)
    if (track || !step.speech) return
    const events = step.speech.filter(voicePath)
    if (!events.length) return
    track = step.speech[0]
    const offset = step.speechOffset || 0
    started = performance.now() - offset
    const active = events.findLast((event) => (event.time || 0) <= offset)
    for (const event of events) {
      const delay = (event.time || 0) - offset
      const path = voicePath(event)
      if (delay > 0) {
        const id = setTimeout(() => {
          timers.delete(id)
          play(voice, path)
        }, delay)
        timers.add(id)
      } else if (active === event) {
        play(voice, path)
        if (delay < 0) voice.currentTime = -delay / 1000
      }
    }
  }

  function continues(step) {
    return track && step?.speech && !voicePath(step) && voicePath(track) === voicePath(step.speech[0])
  }

  function delay(step) {
    if (track && step.speechDelay != null)
      return Math.max(0, started + (step.speechOffset || 0) + step.speechDelay - performance.now())
  }

  return { start, stop, continues, delay, get pending() { return timers.size > 0 } }
})()

// Keep short sounds independent so a second cue doesn't cut off the first.
const storySounds = (() => {
  const channels = []
  function volume() {
    for (const channel of channels)
      channel.volume = Math.min(1, prefs.effects * channel.gain)
  }
  function stop() {
    for (const channel of channels) channel.pause()
  }
  function start(cues, actors) {
    if (!(prefs.effects > 0)) return
    const played = new Set()
    for (const cue of cues) {
      const mark = cue.emoteSound
      if (mark && actors.some(({ actor }) => actor.emote === mark)) continue
      const data = mark && castView.sound(mark)
      if (mark && !data) continue
      const path = data ? 'emotes/' + data.file : 'effects/' + cue.sound
      if (played.has(path)) continue
      played.add(path)
      const free = channels.findIndex((channel) => channel.paused || channel.ended)
      const channel = free >= 0 ? channels.splice(free, 1)[0] : channels.length < 12 ? new Audio() : channels.shift()
      channels.push(channel)
      channel.gain = data ? data.volume * 0.52 : 1
      channel.volume = Math.min(1, prefs.effects * channel.gain)
      play(channel, path)
    }
  }
  return { start, stop, volume }
})()

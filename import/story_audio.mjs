// Scene backgrounds have their own voice markers, independent of ScenarioScript.
import fs from 'node:fs'
import { AtlasAttachmentLoader, SkeletonBinary, TextureAtlas } from '@esotericsoftware/spine-core'

const dir = '.import/memories/'
const tracks = {}
for (const file of fs.readdirSync(dir).filter(name => /^sc[\d_]+\.skel$/.test(name))) {
  const name = file.slice(0, -5)
  const atlas = new TextureAtlas(fs.readFileSync(dir + name + '.atlas', 'utf8'))
  const reader = new SkeletonBinary(new AtlasAttachmentLoader(atlas))
  const data = reader.readSkeletonData(new Uint8Array(fs.readFileSync(dir + file)))
  if (process.argv.includes('--illustrations')) {
    const pages = atlas.pages.map(p => p.name.replace(/\.png$/i, '').toLowerCase())
    const animations = data.animations.map(a => a.name)
    fs.writeFileSync(dir + name + '.rig', JSON.stringify({ pages, animations }))
  }
  for (const animation of data.animations) {
    // The sound event and Talk marker often name the same clip. Some tracks
    // also repeat the marker at the loop boundary. Keep the first occurrence.
    const cues = new Map()
    for (const timeline of animation.timelines) {
      for (const event of timeline.events || []) {
        for (const value of [event.stringValue, event.data.stringValue, event.data.audioPath, event.data.name]) {
          const key = value?.split(/[\\/]/).pop().toLowerCase().replace(/\.(ogg|wav|mp3)$/, '')
          if (key && /^[a-z0-9_-]+$/.test(key))
            cues.set(key, Math.min(cues.get(key) ?? Infinity, Math.round(event.time * 1000)))
        }
      }
    }
    if (cues.size) tracks[name + '/' + animation.name] = Object.fromEntries(cues)
  }
}
fs.writeFileSync('.import/scene-speech.json', JSON.stringify(tracks))

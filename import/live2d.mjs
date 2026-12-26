// List the animations and audio events of each exported rig.
import fs from 'node:fs'
import * as S from '@esotericsoftware/spine-core'
const dir = 'Assets/live/'
const rigs = {}
for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.skel'))) {
  const name = file.slice(0, -5)
  try {
    const atlas = new S.TextureAtlas(fs.readFileSync(dir + name + '.atlas', 'utf8'))
    const reader = new S.SkeletonBinary(new S.AtlasAttachmentLoader(atlas))
    const data = reader.readSkeletonData(new Uint8Array(fs.readFileSync(dir + file)))
    const events = new Set()
    for (const animation of data.animations)
      for (const timeline of animation.timelines)
        for (const e of timeline.events || [])
          for (const value of [e.stringValue, e.data.stringValue, e.data.audioPath, e.data.name])
            if (value) events.add(value)
    rigs[name] = { animations: data.animations.map((a) => a.name), events: [...events] }
  } catch (e) {
    console.warn('Cannot read', name, e.message)
  }
}
fs.mkdirSync('.import', { recursive: true })
fs.writeFileSync('.import/live2d.json', JSON.stringify(rigs))
console.log('Readable rigs:', Object.keys(rigs).length)

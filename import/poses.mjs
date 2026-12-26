// Bake Spine attachments once. The reader only needs a static mesh for each expression.
import fs from 'node:fs'
import * as S from '@esotericsoftware/spine-core'
const memory = process.argv.includes('--memories')
const dir = memory ? '.import/memories/' : 'Assets/cast/'
const round = (a) => Array.from(a, (x) => Math.round(x * 100) / 100)
function convert(name) {
  const atlas = new S.TextureAtlas(fs.readFileSync(dir + name + '.atlas', 'utf8'))
  const loader = new S.SkeletonBinary(new S.AtlasAttachmentLoader(atlas))
  const data = loader.readSkeletonData(new Uint8Array(fs.readFileSync(dir + name + '.skel')))
  if (memory && /_(home|scene|bg)$/.test(name)) {
    // Include textures used only during the intro or a spoken line.
    const pages = atlas.pages.map((p) => p.name.replace(/\.png$/i, '').toLowerCase())
    const animations = data.animations.map((a) => a.name)
    const speech = {}
    for (const animation of data.animations) {
      const clips = new Map()
      for (const timeline of animation.timelines) {
        for (const event of timeline.events ?? []) {
          const key = (event.stringValue || event.data.name).replace(/^sound\//i, '').toLowerCase()
          if (key.includes('memoriallobby')) clips.set(key, event.time)
        }
      }
      if (clips.size) speech[animation.name] = [...clips].map(([key, time]) => ({ key, time }))
    }
    fs.writeFileSync(dir + name + '.rig', JSON.stringify({ pages, animations, speech }))
    if (name.endsWith('_scene')) return
  }
  const layers = [],
    poses = {},
    seen = new Map()
  const sk = new S.Skeleton(data)
  const faces = memory ? [] : data.animations.filter((a) => /^(S\d+_)?\d+/i.test(a.name))
  for (const face of [null, ...faces]) {
    sk.setToSetupPose()
    for (const a of [data.findAnimation('Idle_01'), face]) {
      a?.apply(
        sk,
        -1,
        memory ? 0.25 : a.duration * 0.5,
        false,
        [],
        1,
        S.MixBlend.replace,
        S.MixDirection.mixIn,
      )
    }
    sk.updateWorldTransform(S.Physics.update)
    const indices = []
    for (const s of sk.drawOrder) {
      const a = s.getAttachment()
      if (!a?.region || !s.bone.active || s.color.a < 0.01) continue
      const mesh = a instanceof S.MeshAttachment
      const xy = new Float32Array(mesh ? a.worldVerticesLength : 8)
      if (mesh) a.computeWorldVertices(s, 0, xy.length, xy, 0, 2)
      else a.computeWorldVertices(s, xy, 0, 2)
      const page = a.region.page
      if (memory)
        for (let i = 0; i < xy.length; i += 2) {
          xy[i] *= 0.94
          xy[i + 1] = (xy[i + 1] - 960) * 0.94 + 864
        }
      const layer = {
        page: page.name.replace(/\.png$/i, '').toLowerCase(),
        xy: round(xy),
        uv: round(Array.from(a.uvs, (v, i) => v * (i % 2 ? page.height : page.width))),
        triangles: mesh ? Array.from(a.triangles) : [0, 1, 2, 2, 3, 0],
        opacity: s.color.a * a.color.a,
        add: s.data.blendMode === 1,
      }
      const key = JSON.stringify(layer)
      if (!seen.has(key)) {
        seen.set(key, layers.length)
        layers.push(layer)
      }
      indices.push(seen.get(key))
    }
    poses[face?.name ?? 'default'] = indices
  }
  for (const layer of layers)
    if (!fs.existsSync(dir + layer.page + (memory ? '.rgba' : '.webp')))
      throw Error('Missing ' + layer.page)
  fs.writeFileSync(dir + name + '.json', JSON.stringify({ poses, layers }))
}
let ok = 0
for (const f of fs.readdirSync(dir).filter((p) => p.endsWith('.skel'))) {
  if (memory && !/^(?:sc[0-9_]+|.*_(home|bg|scene))\.skel$/.test(f)) continue
  if (!memory && f.endsWith('_home.skel')) continue
  try {
    convert(f.slice(0, -5))
    ok++
  } catch (e) {
    console.warn(f, e.message)
  }
}
console.log('Character poses:', ok)

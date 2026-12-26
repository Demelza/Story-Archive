// Exercise the gesture controller with a controlled clock, independent of GPU speed.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')

function stroke(fps, speeds = {}) {
  let now = 0
  const stage = new EventTarget()
  stage.clientWidth = 1536
  stage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1536, height: 864 })
  stage.setPointerCapture = () => {}
  const context = {
    window: new EventTarget(), document: new EventTarget(), $: () => stage,
    performance: { now: () => now }, voice: { pause() {} }, setTimeout, clearTimeout,
  }
  vm.runInNewContext(fs.readFileSync('viewer/web/memo.js', 'utf8'), context)
  // A rotated hair control with 60 units of travel across a 500-unit region.
  const zone = {
    kind: 'HairPatIK', x: 0, y: 0, angle: 0, w: 500, h: 250,
    bone: 'hair', limits: [0, -30, 0, 30], ...speeds,
  }
  const bone = { x: 0, y: 0, parent: { a: 0, b: -1, c: 1, d: 0 } }
  const skeleton = { findBone: () => bone, data: { findAnimation: () => null } }
  const controller = new AbortController()
  const spot = (x, y) => ({ x: x * 3072, y: y * 1728 })
  const figure = { skeleton, talks: [], spot, quiet() {} }
  const update = context.memoControls({ zones: [zone] }, figure, controller.signal)
  const fire = (type, dx) => stage.dispatchEvent(Object.assign(new Event(type), {
    pointerId: 1, isPrimary: true, button: 0, clientX: 768 + dx, clientY: 432,
  }))
  const sample = (frames) => {
    for (let i = 0; i < frames; ++i) {
      now += 1000 / fps
      bone.y = 0 // The renderer reapplies the base pose every frame.
      update(skeleton, () => {}, 1 / fps)
    }
    return bone.y
  }
  fire('pointerdown', 0)
  fire('pointermove', -24)
  const early = sample(fps / 10)
  const held = sample(fps)
  assert.ok(0 < early && early < held && held < 30)
  fire('pointermove', 200)
  assert.ok(sample(1) > -30)
  const reversed = sample(fps)
  assert.ok(reversed >= -30 && reversed < -29)
  fire('pointerup', 200)
  const released = sample(fps / 10)
  assert.ok(reversed < released && released < 0)
  assert.equal(sample(fps * 3), 0)
  controller.abort()
  return { early, released }
}

const normal = stroke(60)
const slower = stroke(60, { dragSpeed: 0.1, releaseSpeed: 0.07 })
assert.ok(slower.early < normal.early && slower.released < normal.released)
assert.ok(Math.abs(stroke(30).early - normal.early) < 1e-6)
console.log('MemoLobby drag range, response, reversal, release and frame-rate consistency passed')

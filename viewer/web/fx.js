// MemoLobby renderer adapted from Moffein's fx.js and live.js in Story-Archive PR #2.
// Mix the interactive Spine pose, particles and lights in linear colour, then
// apply the scene's colour grade and bloom before converting to display RGB.
const STEP = 1 / 60
export const GLOW = { strength: 1.7, limit: 1, spread: 7 } // UIRenderBloomSettings, from the game's own settings.
const VIEW = [2782, 1565, 0, 960] // The game's own frame, measured from recordings of four stories.
const UNIT = 100 // Pixels per world unit for systems that ignore transform scale.
const RISE = 1 / 3 // Share of Unity's gravity that matches how fast CH0217's bubbles rise in the game.
const CANVAS = [2973, (2973 * 9) / 16] // Coordinate system for story effects.

const vertex = `#version 300 es
layout(location=0) in vec2 position;
layout(location=1) in vec2 texcoord;
layout(location=2) in vec4 custom1;
layout(location=3) in vec4 custom2;
layout(location=4) in vec4 colour;
uniform vec4 view;
out vec2 uv; out vec4 c1; out vec4 c2; out vec4 tint;
void main() {
  uv = texcoord; c1 = custom1; c2 = custom2; tint = colour;
  gl_Position = vec4((position - view.zw) / view.xy * 2.0, 0.0, 1.0);
}`
const add = `#version 300 es
precision highp float;
in vec2 uv; in vec4 c1; in vec4 tint; out vec4 result;
uniform sampler2D art; uniform vec4 artST, baseColour;
uniform float multiply, rgba, offsetUse, white;
void main() {
  vec2 at = uv * artST.xy + artST.zw + (offsetUse != 0.0 ? c1.xy : vec2(0.0));
  vec4 t = texture(art, at);
  float a = rgba != 0.0 ? t.a : t.r;
  float alpha = clamp(a * tint.a * baseColour.a * multiply, 0.0, 1.0);
  vec3 base = white != 0.0 ? vec3(1.0) : t.rgb;
  result = vec4(base * tint.rgb * a * baseColour.rgb * multiply, alpha);
}`
// An alpha of zero leaves the picture underneath as it is and only adds light.
const plain = `#version 300 es
precision highp float;
in vec2 uv; in vec4 c1; in vec4 tint; out vec4 result;
uniform sampler2D art; uniform vec4 artST, baseColour;
uniform float multiply, offsetUse, additive;
void main() {
  vec4 t = texture(art, uv * artST.xy + artST.zw + (offsetUse != 0.0 ? c1.xy : vec2(0.0)));
  float alpha = clamp((additive > 1.5 ? 1.0 : t.a) * tint.a * (additive != 0.0 ? 1.0 : baseColour.a), 0.0, 1.0);
  result = vec4(t.rgb * tint.rgb * baseColour.rgb * multiply * alpha, additive != 0.0 ? 0.0 : alpha);
}`
// FX_SHADER_AlphaBlend_0: covers what is behind it.
const cover = `#version 300 es
precision highp float;
in vec2 uv; in vec4 c1; in vec4 tint; out vec4 result;
uniform sampler2D art; uniform vec4 artST, baseColour;
uniform float multiply, rgba, offsetUse, white;
void main() {
  vec4 t = texture(art, uv * artST.xy + artST.zw + (offsetUse != 0.0 ? c1.xy : vec2(0.0)));
  float alpha = clamp((rgba != 0.0 ? t.a : t.r) * tint.a * multiply, 0.0, 1.0);
  vec3 base = white != 0.0 ? vec3(1.0) : t.rgb;
  result = vec4(base * tint.rgb * baseColour.rgb * multiply * alpha, alpha);
}`
// FX_SHADER_AlphaBlend_Add_Mask_0 and _Mask_Channel_0: a picture and a mask that can scroll separately. The
// second reads the mask at one spot for each dot of its mesh, so that every dot twinkles by itself.
const masked = `#version 300 es
precision highp float;
in vec2 uv; in vec4 c1; in vec4 tint; out vec4 result;
uniform sampler2D art, mask;
uniform vec4 artST, maskST, baseColour;
uniform vec2 mainSpeed, maskSpeed;
uniform float time, multiply, rgba, customOffset, dotted;
void main() {
  vec4 offset = customOffset != 0.0 ? c1 : vec4(0.0);
  vec4 t = texture(art, uv * artST.xy + artST.zw + offset.xy + time * mainSpeed);
  float m = texture(mask, (dotted != 0.0 ? c1.xy : uv) * maskST.xy + maskST.zw + offset.zw + time * maskSpeed).r * multiply;
  float alpha = (rgba != 0.0 ? t.a : t.r) * tint.a * tint.a * baseColour.a * m;
  result = vec4(t.rgb * (rgba != 0.0 ? t.aaa : t.rgb) * tint.rgb * baseColour.rgb * m, clamp(alpha, 0.0, 1.0));
}`
const distort = `#version 300 es
precision highp float;
in vec2 uv; in vec4 c1; in vec4 c2; in vec4 tint; out vec4 result;
uniform sampler2D art, mask, noise;
uniform vec4 artST, maskST, noiseST, baseColour;
uniform vec2 mainSpeed, maskSpeed, noiseSpeed, power;
uniform float time, multiply, rgba, mainDistort, maskDistort, customPower, customOffset, fades;
void main() {
  vec2 wobble = texture(noise, uv * noiseST.xy + noiseST.zw + time * noiseSpeed).xy;
  wobble *= power + (customPower != 0.0 ? c2.xy : vec2(0.0));
  vec4 offset = customOffset != 0.0 ? c1 : vec4(0.0);
  vec4 t = texture(art, uv * artST.xy + artST.zw + offset.xy + time * mainSpeed
                         + (mainDistort != 0.0 ? wobble : vec2(0.0)));
  float m = texture(mask, uv * maskST.xy + maskST.zw + offset.zw + time * maskSpeed
                          + (maskDistort != 0.0 ? wobble : vec2(0.0))).r;
  float alpha = (rgba != 0.0 ? t.a : t.r) * tint.a * tint.a * baseColour.a * m * multiply;
  float strength = fades != 0.0 ? clamp(tint.a, 0.0, 1.0) : 1.0;
  result = vec4(t.rgb * tint.rgb * baseColour.rgb * m * multiply * t.a * strength, clamp(alpha, 0.0, 1.0));
}`
// FX_SHADER_Step_0, _Step_Distort_0 and _Step_0_MXChar: a hard-edged shape, cut from a mask where it
// is brighter than a limit that the particle can move over its life.
const step = `#version 300 es
precision highp float;
in vec2 uv; in vec4 c1; in vec4 c2; in vec4 tint; out vec4 result;
uniform sampler2D art, mask, noise;
uniform vec4 artST, maskST, noiseST, baseColour, ramp;
uniform vec2 mainSpeed, maskSpeed, noiseSpeed, power;
uniform float time, multiply, rgba, wobbles, customPower, mainOffset, maskOffset, ramps;
uniform float moving, byAlpha, limit, opaque, straight;
void main() {
  vec2 bend = vec2(0.0);
  if (wobbles != 0.0) {
    bend = texture(noise, uv * noiseST.xy + noiseST.zw + time * noiseSpeed).xy;
    bend *= power + (customPower != 0.0 ? c2.xy : vec2(0.0));
    vec2 along = uv * ramp.xy + ramp.zw;
    if (ramps != 0.0) bend *= along.x + along.y;
  }
  vec2 shift = maskOffset != 0.0 ? (wobbles != 0.0 ? c2.zw : c2.xy) : vec2(0.0);
  float m = texture(mask, uv * maskST.xy + maskST.zw + time * maskSpeed + shift + bend).r;
  float edge = moving == 0.0 ? limit : byAlpha != 0.0 ? 1.0 - tint.a : c1.x;
  if (m < edge) discard;
  vec4 t = texture(art, uv * artST.xy + artST.zw + time * mainSpeed + (mainOffset != 0.0 ? c1.zw : vec2(0.0)) + bend);
  float strength = (rgba != 0.0 ? t.a : t.r) * multiply;
  float alpha = clamp(strength * baseColour.a * (opaque != 0.0 ? 1.0 : tint.a), 0.0, 1.0);
  result = vec4(t.rgb * tint.rgb * baseColour.rgb * strength * (straight != 0.0 ? alpha : 1.0), alpha);
}`
// FX_SHADER_AlphaBlend_Add_Double_Distort_1a: running water. The red and green of one noise picture are two
// separate ripples, and either or both can bend the picture and its mask.
const WATER = ['MainTiling', 'MainOffset', 'MaskTiling', 'MaskOffset', 'DistortTilingR', 'DistortOffsetR',
  'DistortTilingG', 'DistortOffsetG', 'DistortPowerR', 'DistortPowerG']
const water = `#version 300 es
precision highp float;
in vec2 uv; in vec4 c1; in vec4 c2; in vec4 tint; out vec4 result;
uniform sampler2D art, mask, noise;
uniform vec4 artST, maskST, noiseST, noiseR, noiseG, baseColour, speedR, speedG;
uniform vec4 custom[${WATER.length * 2}]; // For each name above: what the first and second set of numbers add.
uniform vec2 mainSpeed, maskSpeed;
uniform float time, multiply, rgba, mainDistort, maskDistort, limit;
vec2 own(int i) {
  vec4 a = c1 * custom[i * 2], b = c2 * custom[i * 2 + 1];
  return a.xy + a.zw + b.xy + b.zw;
}
vec2 ripple(int bits, vec2 r, vec2 g) { return ((bits & 1) != 0 ? r : vec2(0.0)) + ((bits & 2) != 0 ? g : vec2(0.0)); }
void main() {
  vec2 base = uv * noiseST.xy + noiseST.zw;
  vec2 r = uv * noiseR.xy + noiseR.zw + fract(time * speedR.xy) + base * own(4) + own(5);
  vec2 g = uv * noiseG.xy + noiseG.zw + fract(time * speedG.xy) + base * own(6) + own(7);
  r = texture(noise, r).r * (speedR.zw + own(8));
  g = texture(noise, g).g * (speedG.zw + own(9));
  vec2 at = uv * artST.xy + artST.zw, over = uv * maskST.xy + maskST.zw;
  vec4 t = texture(art, at + at * own(0) + own(1) + time * mainSpeed + ripple(int(mainDistort), r, g));
  float m = texture(mask, over + over * own(2) + own(3) + time * maskSpeed + ripple(int(maskDistort), r, g)).r;
  float alpha = clamp((rgba != 0.0 ? t.a : t.r) * tint.a * tint.a * baseColour.a * multiply * m, 0.0, 1.0);
  if (alpha < limit) discard;
  result = vec4(t.rgb * tint.rgb * baseColour.rgb * multiply * t.a * m, alpha);
}`
// FX_SHADER_AlphaBlend_Add_Double_Distort_0: two ripples again, but here the green one also bends the red one.
const swirl = `#version 300 es
precision highp float;
in vec2 uv; in vec4 c1; in vec4 c2; in vec4 tint; out vec4 result;
uniform sampler2D art, mask, noise;
uniform vec4 artST, maskST, noiseR, noiseG, baseColour, speedR, speedG;
uniform vec2 mainSpeed, maskSpeed;
uniform float time, multiply, rgba, offsetUse, mainDistort, maskR, maskG, ownR, ownG, inverted;
void main() {
  float g = texture(noise, uv * noiseG.xy + noiseG.zw + time * speedG.xy).g;
  vec2 second = (inverted != 0.0 ? 1.0 - g : g) * ((ownG != 0.0 ? c2.zw : vec2(0.0)) + speedG.zw);
  float r = texture(noise, uv * noiseR.xy + noiseR.zw + time * speedR.xy + second).r;
  vec2 first = r * ((ownR != 0.0 ? c2.xy : vec2(0.0)) + speedR.zw);
  vec4 own = offsetUse != 0.0 ? c1 : vec4(0.0);
  vec4 t = texture(art, uv * artST.xy + artST.zw + time * mainSpeed + own.xy + (mainDistort != 0.0 ? first : vec2(0.0)));
  float m = texture(mask, uv * maskST.xy + maskST.zw + time * maskSpeed + own.zw
    + (maskR != 0.0 ? first : vec2(0.0)) + (maskG != 0.0 ? second : vec2(0.0))).r;
  float alpha = clamp((rgba != 0.0 ? t.a : t.r) * tint.a * tint.a * baseColour.a * multiply * m, 0.0, 1.0);
  result = vec4(t.rgb * tint.rgb * baseColour.rgb * multiply * t.a * m, alpha);
}`
// FX_SHADER_Multiplicative_0: darkens or colours what is behind it.
const multiply = `#version 300 es
precision highp float;
in vec2 uv; in vec4 c1; in vec4 tint; out vec4 result;
uniform sampler2D art; uniform vec4 artST, baseColour;
uniform float multiply, rgba, offsetUse, white;
void main() {
  vec4 t = texture(art, uv * artST.xy + artST.zw + (offsetUse != 0.0 ? c1.xy : vec2(0.0)));
  vec3 base = white != 0.0 ? vec3(1.0) : t.rgb;
  result = vec4(mix(vec3(1.0), base * tint.rgb * baseColour.rgb * multiply, (rgba != 0.0 ? t.a : t.r) * tint.a), 1.0);
}`
// FX_SHADER_Explosion_Smoke_Blur_1a: like smoke below, with soft edges, used for splashing water.
const splash = `#version 300 es
precision highp float;
in vec2 uv; in vec4 c1; in vec4 c2; in vec4 tint; out vec4 result;
uniform sampler2D art; uniform vec4 artST, baseColour, hot, offsetFrom, stepFrom;
uniform vec2 mainSpeed, edges, shadowAt, hotAt;
uniform float time, multiply, edgeSharp, hotSharp, shadowSharp, shadowPower, hotPower, shadowColour, limit;
void main() {
  vec2 at = uv * artST.xy + artST.zw + time * mainSpeed + c1.xy * offsetFrom.xy + c1.zw * offsetFrom.zw;
  vec4 t = texture(art, at), own = c1 * stepFrom;
  vec2 edge = own.xy + own.zw + edges; // Where the lit parts and the whole shape end.
  float alpha = clamp((t.b - edge.y) * edgeSharp, 0.0, 1.0) * t.a * baseColour.a * multiply * tint.a;
  if (clamp(alpha, 0.0, 1.0) < limit) discard;
  float shade = clamp((edge.y - texture(art, at + shadowAt).b - shadowPower) * shadowSharp, 0.0, 1.0);
  float lit = clamp((t.g - edge.x) * hotSharp, 0.0, 1.0)
    + clamp((edge.y - texture(art, at + hotAt).b - hotPower) * hotSharp, 0.0, 1.0);
  vec3 body = mix(t.r, shadowColour, shade) * tint.rgb;
  result = vec4(mix(body, hot.rgb, min(lit, 1.0)) * multiply * baseColour.rgb * alpha, clamp(alpha, 0.0, 1.0));
}`
// FX_SHADER_Explosion_Smoke_Blur_0: red is shading, green glows, blue is the shape. Its opacity may exceed 1, which
// the game does not cut off: what lies behind is then taken away more than once, so that it comes out inverted.
const blocks = `#version 300 es
precision highp float;
in vec2 uv; in vec4 c1; in vec4 c2; in vec4 tint; out vec4 result;
uniform sampler2D art; uniform vec4 artST, baseColour, hot;
uniform vec2 mainSpeed;
uniform float time, multiply, offsetUse, ownHot, ownGlow, ownEdge, byAlpha, opaque;
uniform float hotSharp, glowFrom, edgeSharp, edgeFrom, shadow, shadowSharp, shadowColour;
void main() {
  vec4 t = texture(art, uv * artST.xy + artST.zw + time * mainSpeed + (offsetUse != 0.0 ? c1.xy : vec2(0.0)));
  float edge = ownEdge != 0.0 ? c1.w : byAlpha != 0.0 ? 1.0 - tint.a : edgeFrom;
  float alpha = clamp((t.b - edge) * edgeSharp, 0.0, 1.0) * t.a * baseColour.a * multiply * (opaque != 0.0 ? 1.0 : tint.a);
  float shade = clamp((edge - t.b - shadow) * shadowSharp, 0.0, 1.0);
  float glow = clamp((t.g - (ownGlow != 0.0 ? c1.z : glowFrom)) * hotSharp, 0.0, 1.0);
  vec3 body = mix(t.r, shadowColour, shade) * tint.rgb * baseColour.rgb;
  result = vec4(mix(body, ownHot != 0.0 ? c2.rgb : hot.rgb, glow) * multiply * alpha, alpha);
}`
// FX_SHADER_Water_Distortion_0 and _Blur_0: a wave in two colours. Its picture holds light, foam and height.
const wave = `#version 300 es
precision highp float;
in vec2 uv; in vec4 c1; in vec4 c2; in vec4 tint; out vec4 result;
uniform sampler2D art, mask, noise; uniform vec4 artST, maskST, noiseST, baseColour, hot, ramp;
uniform vec2 mainSpeed, maskSpeed, noiseSpeed, power;
uniform float time, multiply, soft, customPower, offsetUse, ramps, ownFoam, ownEdge, ownShadow;
uniform float foamFrom, edgeFrom, shadow, foamSharp, edgeSharp, shadowSharp, limit;
void main() {
  vec2 bend = texture(noise, uv * noiseST.xy + noiseST.zw + time * noiseSpeed).xy;
  bend *= (customPower != 0.0 ? c2.zw : vec2(0.0)) + power;
  vec2 along = uv * ramp.xy + ramp.zw;
  if (ramps != 0.0) bend *= along.x + along.y;
  vec2 at = (uv * artST.xy + artST.zw) * vec2(c1.w, 1.0) + (offsetUse != 0.0 ? c2.xy : time * mainSpeed) + bend;
  vec4 t = texture(art, at);
  float foam = ownFoam != 0.0 ? c1.x : foamFrom, edge = ownEdge != 0.0 ? c1.y : edgeFrom;
  float dark = (ownShadow != 0.0 ? c1.z : shadow) + t.b;
  float shape = soft != 0.0 ? clamp((t.b - edge) * edgeSharp, 0.0, 1.0) : edge >= t.b ? 0.0 : 1.0;
  float alpha = clamp(t.a * shape * multiply * tint.a * baseColour.a, 0.0, 1.0);
  if (alpha < limit) discard;
  float white = clamp(t.g + texture(mask, uv * maskST.xy + maskST.zw + time * maskSpeed + bend).g, 0.0, 1.0);
  float second = clamp((white - foam) * foamSharp, 0.0, 1.0)
    + (soft != 0.0 ? clamp((edge - dark) * shadowSharp, 0.0, 1.0) : dark >= edge ? 0.0 : 1.0);
  result = vec4(mix(t.r * tint.rgb * baseColour.rgb, hot.rgb, min(second, 1.0)) * multiply * alpha, alpha);
}`
// FX_SHADER_Explosion_Smoke_0: red is the shape's shading, green where it glows, blue how it breaks up.
const smoke = `#version 300 es
precision highp float;
in vec2 uv; in vec4 c1; in vec4 c2; in vec4 tint; out vec4 result;
uniform sampler2D art; uniform vec4 artST, baseColour, hot;
uniform vec2 mainSpeed;
uniform float time, multiply, offsetUse, ownHot, ownGlow, ownEdge, glowFrom, sharp, edgeFrom, shadow, shadowColour;
void main() {
  vec4 t = texture(art, uv * artST.xy + artST.zw + (offsetUse != 0.0 ? c1.xy : time * mainSpeed));
  float edge = ownEdge != 0.0 ? c1.w : edgeFrom;
  float alpha = clamp((edge >= t.b ? 0.0 : t.a) * tint.a * baseColour.a * multiply, 0.0, 1.0);
  vec3 body = (t.b + shadow >= edge ? t.r : shadowColour) * tint.rgb * baseColour.rgb;
  float glow = clamp((t.g - (ownGlow != 0.0 ? c1.z : glowFrom)) * sharp, 0.0, 1.0);
  result = vec4(mix(body, ownHot != 0.0 ? c2.rgb : hot.rgb, glow) * multiply * alpha, alpha);
}`

const screenVertex = `#version 300 es
out vec2 uv;
void main() {
  uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
}`
// Still in linear light: depth of field as a small blur, exposure, grading and flash.
const screen = `#version 300 es
precision highp float;
in vec2 uv; out vec4 result;
uniform sampler2D image; uniform vec3 gain; uniform vec2 blur; uniform vec4 flash; uniform mat3 grade;
void main() {
  vec3 c = texture(image, uv).rgb;
  if (blur.x > 0.0) {
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.785398;
      c += texture(image, uv + vec2(cos(a), sin(a)) * blur).rgb;
    }
    c /= 9.0;
  }
  c = pow(max(c * gain * grade[2] + grade[0], 0.0), grade[1]); // Lift, gamma and gain.
  result = vec4(mix(c, flash.rgb, flash.a), 1.0); // The flash lies on top of the finished picture.
}`
// The game's own glow (Hidden/MXFinalBloom): whatever is brighter than white spreads its light. The picture is
// halved again and again, then added back up from the smallest.
const box = `#version 300 es
precision highp float;
in vec2 uv; out vec4 result;
uniform sampler2D image, below; uniform vec2 reach; uniform float limit, adds;
void main() {
  vec4 d = reach.xyxy * vec4(-1.0, -1.0, 1.0, 1.0);
  vec3 c = (texture(image, uv + d.xy).rgb + texture(image, uv + d.zy).rgb
          + texture(image, uv + d.xw).rgb + texture(image, uv + d.zw).rgb) * 0.25;
  if (limit > 0.0) {
    c = min(c, vec3(65472.0));
    float peak = max(c.r, max(c.g, c.b));
    c *= max(peak - limit, 0.0) / max(peak, 1e-4);
  }
  if (adds > 0.0) c += texture(below, uv).rgb;
  result = vec4(c, 1.0);
}`
// Keeps a rig's own lights from rising above white, unless what lay under them already did.
const cap = `#version 300 es
precision highp float;
in vec2 uv; out vec4 result;
uniform sampler2D before;
void main() {
  result = vec4(max(texture(before, uv).rgb, vec3(1.0)), 1.0);
}`
// Only here does the picture turn into screen colours.
const finish = `#version 300 es
precision highp float;
in vec2 uv; out vec4 result;
uniform sampler2D image, glow; uniform vec2 reach; uniform float strength;
void main() {
  vec3 c = texture(image, uv).rgb;
  if (strength > 0.0) {
    vec4 d = reach.xyxy * vec4(-1.0, -1.0, 1.0, 1.0);
    c += (texture(glow, uv + d.xy).rgb + texture(glow, uv + d.zy).rgb
        + texture(glow, uv + d.xw).rgb + texture(glow, uv + d.zw).rgb) * 0.25 * strength;
  }
  c = clamp(c, 0.0, 1.0);
  // The exact sRGB curve. A plain power of 2.2 is close, but leaves dark areas too light.
  result = vec4(mix(12.92 * c, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)), 1.0);
}`

// Unity animation segment: [time, a, b, c, value].
function track(keys, t) {
  let key = keys[0]
  for (const k of keys) {
    if (k[0] > t) break
    key = k
  }
  const d = Math.max(0, t - key[0])
  return ((key[1] * d + key[2]) * d + key[3]) * d + key[4]
}
// Particle curve keys: [time, value, inSlope, outSlope].
function hermite(keys, t) {
  if (t <= keys[0][0]) return keys[0][1]
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1],
      b = keys[i]
    if (t > b[0]) continue
    const d = b[0] - a[0] || 1e-6,
      s = (t - a[0]) / d,
      s2 = s * s,
      s3 = s2 * s
    return (
      (2 * s3 - 3 * s2 + 1) * a[1] +
      (s3 - 2 * s2 + s) * d * a[3] +
      (-2 * s3 + 3 * s2) * b[1] +
      (s3 - s2) * d * b[2]
    )
  }
  return keys[keys.length - 1][1]
}
const mix = (a, b, k) => a + (b - a) * k
// Screen colour to linear light, by the exact sRGB curve.
const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
function value(curve, t, random) {
  if (typeof curve === 'number') return curve
  if (curve.r) return mix(curve.r[0], curve.r[1], random)
  return curve.K ? mix(hermite(curve.k, t), hermite(curve.K, t), random) : hermite(curve.k, t)
}
function stops(list, t, i) {
  if (t <= list[0][0]) return list[0][i]
  for (let n = 1; n < list.length; n++) {
    const a = list[n - 1],
      b = list[n]
    if (t <= b[0]) return mix(a[i], b[i], (t - a[0]) / (b[0] - a[0] || 1e-6))
  }
  return list[list.length - 1][i]
}
// The highest it gets.
const most = (curve) => (typeof curve === 'number' ? curve : Math.max(...(curve?.r ?? [...(curve?.k ?? []), ...(curve?.K ?? [])].map((key) => key[1])), 0))
function colour(source, t, random) {
  if (!source) return [1, 1, 1, 1]
  if (source.v) return source.v
  if (source.r) return source.r[0].map((v, i) => mix(v, source.r[1][i], random))
  if (source.any) t = random
  const at = (g) => [stops(g.c, t, 1), stops(g.c, t, 2), stops(g.c, t, 3), stops(g.a, t, 1)]
  return source.h ? at(source.h).map((v, i) => mix(v, at(source.g)[i], random)) : at(source.g)
}
// Small seeded generator so a replay looks the same.
function generator(seed) {
  let s = seed >>> 0 || 1
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
function rotate([x, y, z], [rx, ry, rz]) {
  const r = Math.PI / 180
  let c = Math.cos(rz * r),
    s = Math.sin(rz * r)
  ;[x, y] = [c * x - s * y, s * x + c * y]
  ;((c = Math.cos(rx * r)), (s = Math.sin(rx * r)))
  ;[y, z] = [c * y - s * z, s * y + c * z]
  ;((c = Math.cos(ry * r)), (s = Math.sin(ry * r)))
  ;[x, z] = [c * x + s * z, -s * x + c * z]
  return [x, y, z]
}

// A direction squashed the way its emitter is, one part of the way to another, and one picked at random.
function flatten(direction, scale) {
  const squashed = direction.map((v, i) => v * scale[i]),
    length = Math.hypot(...squashed)
  return length > 1e-9 ? squashed.map((v) => v / length) : direction
}
const towards = (from, to, share) => flatten(from.map((v, i) => mix(v, to[i], share)), [1, 1, 1])
function anywhere(random) {
  const z = random() * 2 - 1,
    turn = random() * 2 * Math.PI,
    wide = Math.sqrt(1 - z * z)
  return [Math.cos(turn) * wide, Math.sin(turn) * wide, z]
}

// How wide, tall or deep a mesh is.
function extent(mesh, axis) {
  mesh.extent ??= [0, 1, 2].map((i) => {
    const values = mesh.points.map((point) => point[i])
    return values.reduce((a, b) => Math.max(a, b)) - values.reduce((a, b) => Math.min(a, b))
  })
  return mesh.extent[axis]
}

// How often a burst goes off per cycle of its system. Zero means again and again until the cycle ends.
const repeated = (repeats, interval, time, length) =>
  repeats || Math.max(1, Math.ceil((length - time) / Math.max(interval, 0.01) - 1e-6))

class System {
  constructor(spec) {
    this.spec = spec
    this.reset()
  }
  reset() {
    this.random = generator(this.spec.seed ?? Math.random() * 2 ** 32)
    this.particles = []
    this.clock = 0
    this.owed = 0
    this.previous = -1e-6
    this.warmed = false
    this.births = [] // Particles whose own effects may still have to be set off.
  }
  // Advance to `time` seconds after activation.
  seek(time) {
    if (time < this.clock - STEP) this.reset()
    const s = this.spec
    if (!this.warmed) {
      this.warmed = true
      const warm = (s.prewarm || this.started) && s.loop
      // One whole cycle in the system's own time, however slowly or quickly it plays.
      const pace = s.speed || 1
      if (warm)
        for (let i = 0; i < s.length / STEP; i++) this.step(STEP / pace, i * STEP, (i * STEP - s.length) / pace)
      this.offset = warm ? s.length : -value(s.delay, 0, 0.5)
      this.previous = this.offset > 0 ? this.offset - STEP : -1e-6
    }
    // A long jump (the opening was skipped) only needs the last few seconds, unless particles last forever.
    if (time - this.clock > 8 && !s.ring) this.clock = time - 8
    while (this.clock + STEP <= time + 1e-9) {
      this.step(STEP, this.clock * s.speed + this.offset)
      this.clock += STEP
    }
  }
  step(dt, now, clock = this.clock) {
    const s = this.spec
    this.stamp = clock
    this.phase = (((now / s.length) % 1) + 1) % 1 // How far through its cycle the system is.
    dt *= s.speed
    for (const p of this.particles) this.move(p, dt)
    if (s.ring) {
      // These last until newer ones push them out, repeating the given part of their life.
      const [from, to] = s.ring
      for (const p of this.particles)
        if (p.age >= to * p.life) p.age = from * p.life + ((p.age - from * p.life) % ((to - from) * p.life || Infinity))
      for (const p of this.particles) p.age = Math.min(p.age, to * p.life)
    } else this.particles = this.particles.filter((p) => p.age < p.life)
    if (s.from) return this.hatch(clock + dt / s.speed)
    if (now < 0) return
    const end = now + dt,
      live = s.loop || now < s.length
    if (live) {
      this.owed += value(s.rate, (now % s.length) / s.length, 0.5) * dt
      if (s.along && this.travelled) this.owed += s.along * (this.travelled(clock + dt / s.speed) - this.travelled(clock))
      for (; this.owed >= 1; this.owed--) this.spawn()
    }
    const first = Math.floor(now / s.length),
      last = Math.floor(end / s.length)
    for (let cycle = first; cycle <= last; cycle++) {
      if (cycle > 0 && !s.loop) break
      for (const [time, count, repeats, interval] of s.bursts)
        for (let n = 0, times = repeated(repeats, interval, time, s.length); n < times; n++) {
          const at = cycle * s.length + time + n * interval
          if (at > this.previous && at <= now + 1e-6)
            if (s.shape?.spread) {
              const total = Math.round(value(count, 0, this.random()))
              // On a full circle the last place would be the first again.
              const gaps = s.shape.type === 12 || s.shape.arc < 360 ? Math.max(1, total - 1) : total
              // A single particle has nothing to be spread from, so on a line it lands anywhere.
              for (let i = 0; i < total; i++) this.spawn(total === 1 && s.shape.type === 12 ? undefined : i / gaps)
            } else for (let i = 0; i < value(count, 0, this.random()); i++) this.spawn()
        }
    }
    this.previous = now + 1e-6
  }
  // Born from the particles of other systems: each sets off this system's bursts as it ages.
  hatch(clock) {
    const s = this.spec
    for (const link of s.from)
      for (const birth of link.source.births) {
        const p = birth.particle,
          last = birth.done.get(this) ?? -1e-6,
          age = Math.min((clock - birth.at) * link.source.spec.speed, p.life)
        if (age <= last) continue
        birth.done.set(this, age)
        const due = s.bursts.flatMap(([time, count, repeats, interval]) =>
          Array.from({ length: repeated(repeats, interval, time, s.length) }, (_, n) => [time + n * interval, count]),
        )
        for (const [time, count] of due)
          if (time > last && time <= age && this.random() <= link.chance)
            for (let i = 0; i < value(count, 0, this.random()); i++) this.spawn(undefined, link, p)
        const owed = value(s.rate, 0, 0.5) * (age - Math.max(0, last)) + (birth.owed.get(this) ?? 0)
        for (let i = 1; i <= owed; i++) this.spawn(undefined, link, p)
        birth.owed.set(this, owed % 1)
      }
  }
  // `along` places the particle on the arc, from 0 to 1; without it the place is random.
  spawn(along, link, parent) {
    const s = this.spec
    if (this.particles.length >= s.max) {
      if (!s.ring) return
      this.particles.shift()
    }
    const random = Array.from({ length: s.swing || s.radial || s.lift?.r ? 23 : s.tilt || s.tumble ? 19 : s.force ? 15 : 12 }, this.random)
    let position = [0, 0, 0],
      direction = [0, 0, 1]
    const shape = s.shape
    if (shape) {
      if (shape.sweep) along = (((this.stamp * s.speed + this.offset) / s.length) * shape.sweep) % 1
      const inner = 1 - shape.thickness // Where the filled part begins, from 0 at the middle to 1 at the rim.
      if (shape.type === 10) {
        const angle = ((along ?? this.random()) * shape.arc * Math.PI) / 180,
          radius = shape.radius * (1 - this.random() * shape.thickness)
        direction = [Math.cos(angle), Math.sin(angle), 0]
        position = [direction[0] * radius, direction[1] * radius, 0]
      } else if (shape.type === 4 || shape.type === 8) {
        // A cone: the further out a particle starts, the more it leans outwards. Type 8 also fills its length.
        const turn = ((along ?? this.random()) * (shape.arc ?? 360) * Math.PI) / 180,
          out = Math.sqrt(mix(inner * inner, 1, this.random())),
          lean = (out * (shape.angle ?? 0) * Math.PI) / 180
        position = [Math.cos(turn) * out * shape.radius, Math.sin(turn) * out * shape.radius, 0]
        direction = [Math.cos(turn) * Math.sin(lean), Math.sin(turn) * Math.sin(lean), Math.cos(lean)]
        if (shape.type === 8) {
          const far = this.random() * shape.length
          position = position.map((v, i) => v + direction[i] * far)
        }
        direction = flatten(direction, shape.scale)
      } else if (shape.type === 0 || shape.type === 2) {
        // A ball or half a ball: outwards from its middle.
        direction = anywhere(this.random)
        if (shape.type === 2) direction[2] = Math.abs(direction[2])
        const out = Math.cbrt(mix(inner ** 3, 1, this.random())) * shape.radius
        position = direction.map((v) => v * out)
        direction = flatten(direction, shape.scale)
      } else if (shape.type === 12) {
        // A line: straight up from it, or forwards if it is squashed flat that way.
        position = [((along ?? this.random()) * 2 - 1) * shape.radius, 0, 0]
        direction = shape.scale[1] ? [0, 1, 0] : [0, 0, 1]
      } else {
        position = [this.random() - 0.5, this.random() - 0.5, this.random() - 0.5]
        if (shape.type === 18) position[2] = 0
        if (shape.type === 16) {
          // Only the edges of a box: two of the three sides are pushed out to a corner.
          const free = Math.floor(this.random() * 3)
          position = position.map((v, i) => (i === free ? v : v < 0 ? -0.5 : 0.5))
        }
      }
      if (shape.outward) direction = towards(direction, flatten(position, [1, 1, 1]), shape.outward)
      if (shape.stray) direction = towards(direction, anywhere(this.random), shape.stray)
      position = rotate(
        position.map((v, i) => v * shape.scale[i]),
        shape.rotation,
      ).map((v, i) => v + shape.position[i])
      if (shape.jitter) {
        const far = Math.cbrt(this.random()) * shape.jitter
        position = anywhere(this.random).map((v, i) => position[i] + v * far)
      }
      direction = rotate(direction, shape.rotation)
    }
    if (this.free) position = position.map((v, i) => v / this.free[i])
    const speed = value(s.velocity, 0, random[1])
    let x = value(s.size, 0, random[2]),
      y = s.sizeY == null ? x : value(s.sizeY, 0, s.apart ? this.random() : random[2]),
      z = s.sizeZ == null ? x : value(s.sizeZ, 0, random[2]),
      angle = value(s.rotation, 0, random[3])
    if (link) {
      const m = link.matrix,
        at = parent.position
      position = position.map((v, i) => v + m[i][0] * at[0] + m[i][1] * at[1] + m[i][2] * at[2] + m[i][3])
      if (link.turn) angle += parent.angle
      if (link.size) {
        const grow = link.source.spec.grow,
          a = Math.min(1, parent.age / parent.life),
          wide = grow ? value(grow[0], a, parent.random[9]) : 1,
          tall = grow && grow[1] != null ? value(grow[1], a, parent.random[9]) : wide
        x *= parent.size[0] * wide
        y *= parent.size[1] * tall
        z *= parent.size[2] * wide
      }
    }
    const born = link?.all ? parent.life - parent.age : 1 // Lives as long as its parent has left.
    const particle = {
      random,
      home: this.home,
      phase: link ? 0 : this.phase,
      age: 0,
      life: Math.max(0.01, value(s.life, 0, random[0]) * born),
      position,
      velocity: direction.map((v) => v * speed),
      size: [x, y, z],
      angle,
      tilt: s.tilt || s.tumble ? [0, 1].map((i) => (s.tilt ? value(s.tilt[i], 0, random[15 + i]) : 0)) : null,
    }
    if (s.trail) particle.trail = [{ at: [...position], age: 0 }]
    this.particles.push(particle)
    if (this.fertile) {
      this.births = this.births.filter((birth) => this.stamp - birth.at < 10)
      this.births.push({ particle, at: this.stamp, done: new Map(), owed: new Map() })
    }
  }
  move(p, dt) {
    const s = this.spec,
      r = p.random
    const before = s.hue || s.swell ? [...p.position] : null
    p.age += dt
    const a = Math.min(1, p.age / p.life)
    if (s.spin != null) p.angle += value(s.spin, a, r[4]) * dt
    if (s.tumble) for (let i = 0; i < 2; i++) p.tilt[i] += value(s.tumble[i], a, r[17 + i]) * dt
    const v = p.velocity
    if (s.force) {
      const push = s.force.xyz.map((c, i) => value(c, a, r[12 + i]))
      for (let i = 0; i < 3; i++)
        v[i] += (this.world ? this.world[i][0] * push[0] + this.world[i][1] * push[1] : push[i]) * dt
    }
    if (s.limit) {
      const speed = Math.hypot(...v),
        top = value(s.limit[0], a, r[5])
      if (speed > top) {
        const k = mix(speed, top, 1 - Math.pow(1 - s.limit[1], dt * 30)) / speed
        for (let i = 0; i < 3; i++) v[i] *= k
      }
    }
    let drift = [0, 0, 0],
      pace = 1
    if (s.drift) {
      drift = s.drift.map((c) => value(c, a, r[6]))
      pace = value(s.pace, a, r[7])
      const centre = s.centre?.map((c) => value(c, a, r[6])) ?? [0, 0, 0],
        q = p.position
      const spin = [s.swing ? value(s.swing[0], a, r[19]) : 0, s.swing ? value(s.swing[1], a, r[20]) : 0, value(s.orbit, a, r[8])]
      // Around x, y and z in turn. The direction of flight turns along with the place.
      spin.forEach((rate, axis) => {
        if (!rate) return
        const [i, j] = [(axis + 1) % 3, (axis + 2) % 3],
          c = Math.cos(rate * pace * dt),
          n = Math.sin(rate * pace * dt)
        const x = q[i] - centre[i],
          y = q[j] - centre[j]
        ;[q[i], q[j]] = [centre[i] + c * x - n * y, centre[j] + n * x + c * y]
        ;[v[i], v[j]] = [c * v[i] - n * v[j], n * v[i] + c * v[j]]
      })
      if (s.radial) {
        const away = q.map((v, i) => v - centre[i]),
          far = Math.hypot(...away)
        if (far > 1e-6) drift = drift.map((d, i) => d + (away[i] / far) * value(s.radial, a, r[21]))
      }
    }
    for (let i = 0; i < 3; i++) p.position[i] += (v[i] + drift[i]) * pace * dt
    const gone = (from) => Math.hypot(...p.position.map((v, i) => v - from[i]))
    if (before && dt > 0) p.speed = gone(before) / dt
    if (p.trail) {
      // The ribbon gets a new bend whenever the particle has come far enough, and loses its oldest ones.
      const lasts = value(s.trail.life, 0, r[7]) * p.life
      p.trail = p.trail.filter((bend) => p.age - bend.age <= lasts)
      if (!p.trail.length || gone(p.trail[p.trail.length - 1].at) >= s.trail.gap) p.trail.push({ at: [...p.position], age: p.age })
    }
  }
  // How fast a particle goes, as a share of the range its size or colour follows.
  quick(p, from, to) {
    return Math.min(1, Math.max(0, ((p.speed ?? Math.hypot(...p.velocity)) - from) / (to - from || 1e-6)))
  }
  // How wide and tall a particle is by now, before its system's own scale.
  girth(p, a) {
    const s = this.spec,
      r = p.random
    let grow = s.grow ? value(s.grow[0], a, r[9]) : 1,
      tall = s.grow && s.grow[1] != null ? value(s.grow[1], a, r[9]) : grow
    if (s.swell) {
      const k = this.quick(p, s.swell[2], s.swell[3]),
        more = value(s.swell[0], k, r[9])
      grow *= more
      tall *= s.swell[1] != null ? value(s.swell[1], k, r[9]) : more
    }
    return [p.size[0] * grow, p.size[1] * tall, p.size[2] * grow]
  }
  // A particle's colour, times any others, as the shader gets it.
  paint(p, a, ...others) {
    const s = this.spec,
      r = p.random
    const all = [colour(s.colour, p.phase, r[10]), colour(s.fade, a, r[10]), ...others]
    if (s.hue) all.push(colour(s.hue[0], this.quick(p, s.hue[1], s.hue[2]), r[10]))
    return this.shade(all)
  }
  shade(all) {
    return [0, 1, 2, 3].map((i) => {
      const v = all.reduce((product, one) => product * one[i], 1)
      return i < 3 && this.spec.convert !== false ? linear(v) : v
    })
  }
  // The ribbons behind the particles, as triangles in pixels.
  ribbons(out, place, size) {
    const trail = this.spec.trail
    for (const p of this.particles) {
      const a = Math.min(1, p.age / p.life),
        r = p.random
      const bends = [p.position, ...p.trail.map((bend) => bend.at).reverse()]
        .map((at) => place(at, p.home))
        .filter((at, i, all) => !i || Math.hypot(at[0] - all[i - 1][0], at[1] - all[i - 1][1]) > 1e-3)
      if (bends.length < 2) continue
      const far = [0]
      for (let i = 1; i < bends.length; i++)
        far.push(far[i - 1] + Math.hypot(bends[i][0] - bends[i - 1][0], bends[i][1] - bends[i - 1][1]))
      const measure = size([trail.sized ? this.girth(p, a)[0] : 1, 0, 0], true),
        broad = Math.abs(Array.isArray(measure) ? measure[0] : measure)
      const sides = bends.map((at, i) => {
        const from = bends[Math.max(0, i - 1)],
          to = bends[Math.min(bends.length - 1, i + 1)],
          dx = to[0] - from[0],
          dy = to[1] - from[1],
          length = Math.hypot(dx, dy) || 1
        const u = far[i] / far[far.length - 1],
          half = (broad * value(trail.width, u, r[9])) / 2
        const others = [colour(trail.fade, a, r[10]), colour(trail.along, u, r[10])]
        const tint = trail.tinted ? this.paint(p, a, ...others) : this.shade(others)
        return [1, -1].map((side) => [
          at[0] - (side * half * dy) / length,
          at[1] + (side * half * dx) / length,
          u,
          side > 0 ? 1 : 0,
          0, 0, 0, 0, 0, 0, 0, 0,
          ...tint,
        ])
      })
      for (let i = 1; i < sides.length; i++) {
        const [[a, b], [c, d]] = [sides[i - 1], sides[i]]
        for (const corner of [a, b, d, a, d, c]) out.push(...corner)
      }
    }
  }
  // Triangles in pixels. `place` maps a system-space point, `size` maps an offset.
  vertices(out, place, size) {
    const s = this.spec,
      // A mesh is moved by multiples of its own size.
      pivot = s.mode === 4 ? s.pivot.map((v, i) => v && v * extent(s.mesh, i)) : s.pivot
    for (const p of this.particles) {
      const a = Math.min(1, p.age / p.life),
        r = p.random
      const wide = this.girth(p, a),
        tint = this.paint(p, a)
      const custom = s.custom
        ? s.custom.flatMap((row) => row.map((c) => value(c, a, r[11])))
        : [0, 0, 0, 0, 0, 0, 0, 0]
      s.shades?.forEach((shade, i) => shade && custom.splice(i * 4, 4, ...colour(shade, a, r[11])))
      let column = 0,
        row = 0,
        tiles = [1, 1]
      if (s.sheet) {
        tiles = s.sheet.tiles
        const count = tiles[0] * tiles[1]
        const at = value(s.sheet.start, 0, r[8]) + value(s.sheet.frame, a, r[7]) * s.sheet.cycles
        const index = Math.floor((at % 1) * count + 1e-4) % count
        column = index % tiles[0]
        row = Math.floor(index / tiles[0])
      }
      const push = (point, u, v, ...spot) =>
        out.push(
          point[0],
          point[1],
          (u + column) / tiles[0],
          (v + tiles[1] - 1 - row) / tiles[1],
          ...spot,
          ...custom.slice(spot.length),
          ...tint,
        )
      const centre = place(p.position, p.home)
      const lift = s.lift ? value(s.lift, 0, r[20]) * (s.layer == null ? RISE * 864 : CANVAS[1] / 2) : 0
      if (lift) centre[1] += lift * p.age * p.age
      if (s.mode === 1) {
        // Stretched along the direction of travel.
        const from = place(p.position, p.home),
          head = place(
            p.position.map((v, i) => v + p.velocity[i] * 0.01),
            p.home,
          )
        let dx = head[0] - from[0],
          dy = head[1] - from[1]
        if (lift) dy += 2 * lift * p.age * 0.01
        const length = Math.hypot(dx, dy)
        ;[dx, dy] = length > 1e-6 ? [dx / length, dy / length] : [0, 1]
        const width = Math.abs(size([wide[0], 0, 0], true)) / 2
        const reach = Math.abs(size([wide[1], 0, 0], true)) * s.stretch[0] // The height becomes the length.
        const flipped = r[6] < (s.flip || 0)
        // How much of the length the pivot moves it by, fitted to a recording of the only effect that has one.
        const shift = (pivot?.[1] ?? 0) * reach * 0.6
        const corner = (u, v) =>
          push(
            [
              centre[0] - dx * (reach * (1 - u) + shift) - dy * width * (v * 2 - 1),
              centre[1] - dy * (reach * (1 - u) + shift) + dx * width * (v * 2 - 1),
            ],
            flipped ? 1 - u : u,
            flipped ? 1 - v : v,
          )
        for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]) corner(u, v)
        continue
      }
      const turn = s.mode === 4 ? p.angle : -p.angle,
        c = Math.cos(turn),
        n = Math.sin(turn)
      const lean = ((s.mode === 4 ? 1 : -1) * 180) / Math.PI // Turned about the other two axes as well, in degrees.
      const corner = (x, y, z, u, v, ...spot) => {
        x = x * wide[0] * (r[6] < (s.flips?.[0] || 0) ? -1 : 1)
        y = y * wide[1] * (r[6] < (s.flips?.[1] || 0) ? -1 : 1)
        z = z * wide[2]
        // Pictures and meshes turn about their pivot, which mirroring does not move. In the animated scenes the pivots are so
        // close to the middle that it cannot be seen, and those stay as they were checked.
        const turns = s.layer != null
        if (turns) [x, y, z] = [x, y, z].map((v, i) => v + pivot[i] * wide[i])
        let at = [c * x - n * y, n * x + c * y, z]
        if (p.tilt) at = rotate(at, [lean * p.tilt[0], lean * p.tilt[1], 0])
        if (!turns) at = at.map((v, i) => v + pivot[i] * wide[i])
        const offset = size(at)
        push([centre[0] + offset[0], centre[1] + offset[1]], u, v, ...spot)
      }
      if (s.mode === 4) for (const point of s.mesh.points) corner(...point)
      else
        for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]])
          corner(u - 0.5, v - 0.5, 0, u, v)
    }
  }
}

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

export function program(gl, vs, fs) {
  const result = gl.createProgram()
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vs],
    [gl.FRAGMENT_SHADER, fs],
  ]) {
    const shader = gl.createShader(type)
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const message = gl.getShaderInfoLog(shader)
      gl.deleteShader(shader)
      gl.deleteProgram(result)
      throw Error(message)
    }
    gl.attachShader(result, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(result)
  if (!gl.getProgramParameter(result, gl.LINK_STATUS)) {
    const message = gl.getProgramInfoLog(result)
    gl.deleteProgram(result)
    throw Error(message)
  }
  const uniforms = {}
  return { handle: result, at: (name) => (uniforms[name] ??= gl.getUniformLocation(result, name)) }
}

function upload(gl, image, clamp, clampY, srgb, blocky) {
  const texture = gl.createTexture()
  gl.activeTexture(gl.TEXTURE0)
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
  gl.texImage2D(gl.TEXTURE_2D, 0, srgb ? gl.SRGB8_ALPHA8 : gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
  const wrap = (stops) => (stops ? gl.CLAMP_TO_EDGE : gl.REPEAT)
  for (const [key, setting] of [
    [gl.TEXTURE_WRAP_S, wrap(clamp)],
    [gl.TEXTURE_WRAP_T, wrap(clampY)],
    [gl.TEXTURE_MIN_FILTER, blocky ? gl.NEAREST : gl.LINEAR],
    [gl.TEXTURE_MAG_FILTER, blocky ? gl.NEAREST : gl.LINEAR],
  ])
    gl.texParameteri(gl.TEXTURE_2D, key, setting)
  return texture
}

const shaders = { add, plain, cover, masked, distort, step, water, blocks, multiply, swirl, smoke, splash, wave }
const screenShaders = { screen, box, cap, finish }

// Spine supplies the atlas filters and wrapping. Upload each page directly in
// the colour space used by the effects, avoiding a second full-size upload.
export class LobbyTexture extends spine.GLTexture {
  update() {
    const { gl } = this.context
    this.texture ??= gl.createTexture()
    this.bind()
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, this.getImage())
  }
}

// Keep compiled programs on the canvas. Only scene-specific textures, buffers
// and particle state need to be recreated when switching students.
export function createRenderer(canvas, gl) {
  const renderer = fading(new spine.SceneRenderer(canvas, gl))
  renderer.camera.position.set(VIEW[2], VIEW[3], 0)
  renderer.camera.setViewport(VIEW[0], VIEW[1])
  renderer.programs = {}
  for (const [name, source] of Object.entries(screenShaders))
    renderer.programs[name] = program(gl, screenVertex, source)
  return renderer
}

// Decode everything before allocating GL resources. An exit, failed fetch or
// late decode must never upload a texture into the next lobby.
export async function loadEffects(renderer, model, data, signal, gallery, folder = '/memo-fx/') {
  // An older library can still draw the imported Spine layers through the same pipeline.
  data ??= { rigs: { [model]: { position: [0, 0], queues: {}, start: 0 } },
    systems: [], overlays: [], volumes: [] }
  const home = data.rigs[model]
  if (!home) throw Error('Mismatched MemoLobby effects')
  return prepareEffects(renderer, data, home, signal, gallery, false, folder)
}

// Story and lobby scenes share particle simulation and material programs.
// Each effect has its own projection so that concurrent loads cannot change the lobby camera.
export function weatherPrograms(gl) {
  return { box: program(gl, screenVertex, box) }
}

export async function loadWeather(gl, url, programs, signal) {
  const response = await fetch(url, { signal })
  if (!response.ok) throw Error('Could not load ' + url)
  return prepareEffects({ context: { gl }, programs }, await response.json(), { position: [0, 0] }, signal, false, true)
}

async function prepareEffects(renderer, data, home, signal, gallery, weather, folder) {
  const origin = home.position
  const SCREEN = weather ? CANVAS[1] / 2 : 864
  let view = VIEW
  const files = new Map(), needed = new Set()
  for (const system of data.systems) {
    // Keep indices intact for linked emitters, but skip opening-only downloads.
    if (gallery && system.windows?.every(([, end]) => end <= 30)) continue
    for (const material of [system.material, system.trail?.material]) {
      if (!material || material.shader === 'none') continue
      needed.add(material.additive || material.shader === 'blend' ? 'plain' : material.shader)
      for (const texture of Object.values(material.textures)) if (texture) files.set(texture.file, texture)
    }
  }
  const images = await Promise.all([...files].map(async ([file, settings]) => {
    if (!/^fxtex_[0-9a-f]{24}\.png$/.test(file)) throw Error('Invalid effects texture')
    const image = new Image()
    image.src = (weather ? '/weather/' : folder) + file
    await image.decode()
    return { image, file, ...settings }
  }))
  signal?.throwIfAborted()
  for (const spec of data.systems) spec.material.fades = spec.scaling === 1
  const systems = data.systems.map((spec) => new System(spec))
  for (const spec of data.systems)
    for (const link of spec.from ?? []) {
      link.source = systems[link.system]
      link.source.fertile = true
    }
  const { gl } = renderer.context
  const { programs } = renderer
  const textures = new Map()
  function release() {
    for (const texture of textures.values()) gl.deleteTexture(texture)
  }
  try {
    for (const name of needed) programs[name] ??= program(gl, vertex, shaders[name])
    for (const { image, file, clamp, clampY = clamp, srgb, blocky } of images)
      textures.set(file, upload(gl, image, clamp, clampY, srgb !== false, blocky))
    if (gl.getError() !== gl.NO_ERROR) throw Error('Could not upload effects')
  } catch (error) {
    release()
    throw error
  }
  const array = gl.createVertexArray(),
    empty = gl.createVertexArray(),
    buffer = gl.createBuffer()
  gl.bindVertexArray(array)
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  let offset = 0
  for (const [location, size] of [2, 2, 4, 4, 4].entries()) {
    gl.enableVertexAttribArray(location)
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, 64, offset)
    offset += size * 4
  }
  gl.bindVertexArray(null)
  // A float buffer keeps colours above white until the grading.
  const bright = !!gl.getExtension('EXT_color_buffer_float')
  let width = 0,
    height = 0
  const surface = () => ({ texture: gl.createTexture(), frame: gl.createFramebuffer(), width: 0, height: 0 })
  const picture = surface(),
    graded = surface(),
    downs = [], // Ever smaller copies of the light above white,
    ups = [] // and the same added back together.
  function shape(item, w, h) {
    const [inner, type] = bright ? [gl.RGBA16F, gl.HALF_FLOAT] : [gl.SRGB8_ALPHA8, gl.UNSIGNED_BYTE]
    Object.assign(item, { width: w, height: h })
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, item.texture)
    gl.texImage2D(gl.TEXTURE_2D, 0, inner, w, h, 0, gl.RGBA, type, null)
    for (const key of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, key, gl.LINEAR)
    for (const key of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, key, gl.CLAMP_TO_EDGE)
    gl.bindFramebuffer(gl.FRAMEBUFFER, item.frame)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, item.texture, 0)
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
      throw Error('MemoLobby framebuffer unavailable')
  }
  function resize() {
    shape(picture, width, height)
    shape(graded, width, height)
    if (!bright) return
    let w = Math.max(1, width >> 1),
      h = Math.max(1, height >> 1)
    const count = Math.max(1, Math.floor(Math.log2(Math.max(w, h)) + GLOW.spread - 10))
    for (const list of [downs, ups])
      for (const { texture, frame } of list.splice(0)) {
        gl.deleteTexture(texture)
        gl.deleteFramebuffer(frame)
      }
    for (let i = 0; i < count; i++) {
      shape((downs[i] = surface()), w, h)
      if (i < count - 1) shape((ups[i] = surface()), w, h)
      w = Math.max(1, w >> 1)
      h = Math.max(1, h >> 1)
    }
  }
  // Draw onto a surface, or the screen.
  function aim(item) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, item ? item.frame : null)
    gl.viewport(0, 0, item ? item.width : width, item ? item.height : height)
  }
  function look(shader, name, unit, item) {
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, item.texture)
    gl.uniform1i(shader.at(name), unit)
  }
  function glowing(scale, limit) {
    const shader = programs.box
    gl.useProgram(shader.handle)
    const pass = (to, from, reach, limit, below) => {
      look(shader, 'image', 0, from)
      look(shader, 'below', 1, below ?? from)
      aim(to)
      gl.uniform2f(shader.at('reach'), reach / from.width, reach / from.height)
      gl.uniform1f(shader.at('limit'), limit)
      gl.uniform1f(shader.at('adds'), below ? 1 : 0)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    downs.forEach((to, i) => pass(to, i ? downs[i - 1] : graded, 1, i ? 0 : limit))
    for (let i = ups.length - 1; i >= 0; i--) pass(ups[i], ups[i + 1] ?? downs[i + 1], scale, 0, downs[i])
  }

  function where(rig, t) {
    return rig.move ? rig.move.slice(0, 2).map((keys) => track(keys, t)) : rig.position
  }

  function drawSystem(system, items, rigs, t) {
    const spec = system.spec
    let age = t
    if (spec.windows) {
      const window = spec.windows.find(([a, b]) => t >= a && t < b)
      if (!window) return system.reset()
      age = t - window[0]
      // Effects present from the first frame are already burning, as in the game.
      system.started = window[0] === 0
    }
    if (spec.toggle) {
      // Switched by the animation's own events, which lobby.js records on the rig.
      const [owner, number] = spec.toggle
      const on = rigs[owner]?.toggles.get(number)
      // A looping effect must not outlive the line that was cut off before switching it off.
      if (!on || (on.orphan && spec.loop)) return system.reset()
      age = t - on.at
      system.started = false
    }
    let anchor // [a, b, c, d, x, y] taking the parent's units to pixels.
    if (spec.rig) {
      const rig = rigs[spec.rig]
      if (!rig?.visible) return system.reset()
      const bone = spec.bone && rig.skeleton.findBone(spec.bone)
      anchor = bone
        ? [bone.a * UNIT, bone.b * UNIT, bone.c * UNIT, bone.d * UNIT, bone.worldX, bone.worldY]
        : [UNIT, 0, 0, UNIT, rig.skeleton.x, rig.skeleton.y]
    } else anchor = [1, 0, 0, 1, -origin[0], -origin[1]]
    let m = spec.matrix,
      material = spec.material
    const [a, b, c, d, x, y] = anchor
    if (spec.shade) material = { ...material, colour: [...spec.shade.map((keys) => linear(track(keys, t))), 1] } // Coloured by the timeline.
    if (spec.sway) {
      // A plain mesh with an endless animation of its own, sampled evenly: 12 numbers of place, 3 of colour.
      // Some have an opening first, or play only once.
      const { first } = spec.sway,
        { length, frames, once } = first && age < first.length ? first : spec.sway,
        moment = frames === first?.frames ? age : first ? age - first.length : once ? age : t
      const at = (once ? Math.min(moment, length) : ((moment % length) + length) % length) * ((frames.length - 1) / length),
        i = Math.min(Math.floor(at), frames.length - 2)
      const now = frames[i].map((v, n) => mix(v, frames[i + 1][n], at - i))
      m = [0, 4, 8].map((n) => now.slice(n, n + 4))
      if (now.length > 12) material = { ...material, colour: [...now.slice(12).map(linear), 1] } // Unity turns animated colours linear.
    }
    if (spec.force?.world) {
      // A push along the screen, turned to the system's own directions. Its size follows the
      // system's scale like everything else, as in Unity since 2017.1.
      const across = [0, 1, 2].map((j) => [a * m[0][j] + b * m[1][j], c * m[0][j] + d * m[1][j]])
      const square = across.reduce((sum, [u, v]) => sum + u * u + v * v, 0) / 2 || 1
      const scale = Math.sqrt(square)
      system.world = across.map(([u, v]) => [u / scale, v / scale])
    }
    const unit = [0, 1, 2].map((j) => Math.hypot(m[0][j], m[1][j], m[2][j]) || 1)
    // With shape scaling only the emitter follows the scale: particles fly and grow in world units.
    if (spec.scaling === 2) system.free = unit.map((n) => SCREEN / (n * (Math.hypot(a, c) || 1)))
    anchor.matrix = m
    system.home = spec.stays ? anchor : undefined
    if (spec.along && spec.sway) {
      // How far its source has come after some time, in units of the world.
      const { length, frames } = spec.sway
      system.travelled = (time) => {
        const at = (Math.min(Math.max(time, 0), length) / length) * (frames.length - 1)
        let far = 0
        for (let i = 0; i < at; i++) {
          const step = Math.hypot(frames[i + 1][3] - frames[i][3], frames[i + 1][7] - frames[i][7])
          far += step * Math.min(1, at - i)
        }
        return far / SCREEN
      }
    }
    system.seek(age)
    if (!system.particles.length || spec.material.shader === 'none') return
    const apply = (v, w, m = anchor.matrix) => m.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2] + row[3] * w)
    // With local scaling the parents decide only where the system sits. Only its own scale counts.
    const local = spec.scaling === 1
    const screen = spec.rig ? SCREEN / UNIT : SCREEN // One world unit, in the parent's units.
    const place = (point, home = anchor) => {
      if (system.free) point = point.map((n, i) => n * system.free[i])
      const [a, b, c, d, x, y] = home // Where the parent was when the particle was born, if it stays behind.
      let [u, v] = apply(point, 1, home.matrix)
      if (local) {
        ;[u, v] = apply(point.map((n, i) => ((n * spec.own[i]) / unit[i]) * screen), 0)
        u += m[0][3]
        v += m[1][3]
      }
      return [a * u + b * v + x, c * u + d * v + y]
    }
    // Particles set to face the view keep their shape however their emitter is turned.
    const facing = (spec.mode === 0 || spec.mode === 4) && spec.aligned === 0
    const size = (offset, length) => {
      let u, v
      if (facing) {
        const scale = [0, 1].map((i) => {
          // A picture facing the view keeps its proportions, whatever the scale does to the emitter.
          if (spec.scaling === 0 && spec.mode === 0) return unit[0] * Math.hypot(a, c)
          if (spec.scaling === 0) return unit[i] * Math.hypot(i ? b : a, i ? d : c)
          return local ? SCREEN * spec.own[i] : spec.rig ? UNIT : Math.hypot(i ? b : a, i ? d : c)
        })
        return [offset[0] * scale[0], offset[1] * scale[1]]
      }
      if (spec.scaling === 0) [u, v] = apply(offset, 0)
      else {
        // Only the direction of the transforms applies, not their scale.
        ;[u, v] = apply(offset.map((n, i) => (n * (local ? spec.own[i] : 1)) / unit[i]), 0)
        const pixels = local || spec.scaling === 2 ? SCREEN : UNIT
        if (spec.rig || weather || spec.scaling === 2) return length ? offset[0] * (local ? spec.own[0] : 1) * pixels : [u * pixels, v * pixels]
      }
      const result = [a * u + b * v, c * u + d * v]
      return length ? Math.hypot(...result) : result
    }
    const depth = m[2][3] * (spec.rig ? UNIT : 1) + spec.fudge
    items.push({
      order: spec.order,
      queue: spec.material.queue,
      depth,
      draw: () => {
        const out = []
        system.vertices(out, place, size)
        if (out.length) drawBatch(material, out, t, spec.mode === 4)
      },
    })
    if (spec.trail)
      items.push({
        order: spec.order,
        queue: spec.trail.material.queue,
        depth,
        draw: () => {
          const out = []
          system.ribbons(out, place, size)
          if (out.length) drawBatch(spec.trail.material, out, t, false)
        },
      })
  }

  function drawBatch(material, out, t, solid) {
    const simple = material.additive || material.shader === 'blend'
    const shader = programs[simple ? 'plain' : material.shader],
      v = material.values,
      x = material.textures
    gl.useProgram(shader.handle)
    gl.uniform4fv(shader.at('view'), view)
    gl.uniform4fv(shader.at('baseColour'), material.colour)
    gl.uniform1f(shader.at('multiply'), (simple ? !material.additive && v._Float0 : v._Multiply) || 1)
    gl.uniform1f(shader.at('rgba'), v._RGBRGBA ?? 0)
    const bind = (unit, name, texture) => {
      gl.activeTexture(gl.TEXTURE0 + unit)
      gl.bindTexture(gl.TEXTURE_2D, textures.get(texture?.file) ?? null)
      gl.uniform1i(shader.at(name), unit)
      gl.uniform4fv(shader.at(name + 'ST'), texture?.st ?? [1, 1, 0, 0])
    }
    if (material.shader === 'step') {
      // A missing picture or mask reads as white, as Unity's default texture does.
      for (const [unit, name, texture] of [[0, 'art', x._Tex_Main], [1, 'mask', x._Tex_Mask], [2, 'noise', x._Tex_Distort]]) {
        bind(unit, name, texture)
        if (!texture) gl.bindTexture(gl.TEXTURE_2D, blank)
      }
      gl.uniform2f(shader.at('mainSpeed'), v._Main_Speed_X ?? 0, v._Main_Speed_Y ?? 0)
      gl.uniform2f(shader.at('maskSpeed'), v._Mask_Speed_X ?? 0, v._Mask_Speed_Y ?? 0)
      gl.uniform2f(shader.at('noiseSpeed'), v._Dis_Speed_X ?? 0, v._Dis_Speed_Y ?? 0)
      gl.uniform2f(shader.at('power'), v._Distortion_Power_X ?? 0, v._Distortion_Power_Y ?? 0)
      gl.uniform4fv(shader.at('ramp'), material.ramp)
      for (const [name, setting] of Object.entries({
        time: t,
        wobbles: material.wobble ? 1 : 0,
        customPower: v._Custom_Data_Distort_Power_Use,
        mainOffset: v._Custom_Data_Main_Offset_Use,
        maskOffset: material.wobble ? v._Custom_Data_Mask_Offset_Usecustom78 : v._Custom_Data_Mask_Offset_Use,
        ramps: v._UV_Add_Use,
        moving: v._Step_Scroll_Use,
        byAlpha: v._Step_Custom_DataVertex_color_Use,
        limit: v._Step_Power,
        opaque: v._Vertex_Alpha_Use,
        straight: material.straight ? 1 : 0,
      }))
        gl.uniform1f(shader.at(name), setting ?? 0)
    } else if (material.shader === 'smoke') {
      bind(0, 'art', x._Main_TexRGBA)
      gl.uniform2f(shader.at('mainSpeed'), v._Main_Speed_X ?? 0, v._Main_Speed_Y ?? 0)
      gl.uniform4fv(shader.at('hot'), material.hot)
      for (const [name, setting] of Object.entries({
        time: t,
        offsetUse: v._Custom_Data_MainMask_Offset_Use,
        ownHot: v._Color_Custom_Data_Use,
        ownGlow: v._GCustom_Data_Use,
        ownEdge: v._BCustom_Data_Use,
        glowFrom: v._GDisappear_Offset,
        sharp: v._GColor_Sharpness,
        edgeFrom: v._BDisappear_Offset,
        shadow: v._Shadow_Value,
        shadowColour: v._Shadow_Color_Multiply,
      }))
        gl.uniform1f(shader.at(name), setting ?? 0)
    } else if (material.shader === 'splash') {
      bind(0, 'art', x._Tex_Main)
      const none = [0, 0, 0, 0]
      gl.uniform4fv(shader.at('hot'), material.hot)
      gl.uniform4fv(shader.at('offsetFrom'), material.custom.MainOffset_CD1 ?? none)
      gl.uniform4fv(shader.at('stepFrom'), material.custom.StepValue_CD1 ?? none)
      gl.uniform2f(shader.at('mainSpeed'), v._Main_Speed_X ?? 0, v._Main_Speed_Y ?? 0)
      gl.uniform2f(shader.at('edges'), v._GStep_Value ?? 0, v._BStep_Value ?? 0)
      gl.uniform2f(shader.at('shadowAt'), v._Shadow_Offset_X ?? 0, v._Shadow_Offset_Y ?? 0)
      gl.uniform2f(shader.at('hotAt'), v._GColor_Offset_X ?? 0, v._GColor_Offset_Y ?? 0)
      gl.uniform1f(shader.at('multiply'), v._Mutiply ?? 1)
      for (const [name, setting] of Object.entries({
        time: t,
        edgeSharp: v._BStep_Glow_Value,
        hotSharp: v._GColor_Glow_Value,
        shadowSharp: v._Shadow_Glow_Value,
        shadowPower: v._Shadow_Power,
        hotPower: v._GColor_Power,
        shadowColour: v._Shadow_Color_Multiply,
        limit: v._Alphaclip_Value,
      }))
        gl.uniform1f(shader.at(name), setting ?? 0)
    } else if (material.shader === 'blocks') {
      bind(0, 'art', x._Tex_Main)
      if (!x._Tex_Main) gl.bindTexture(gl.TEXTURE_2D, blank)
      gl.uniform4fv(shader.at('hot'), material.hot)
      gl.uniform2f(shader.at('mainSpeed'), v._Main_Speed_X ?? 0, v._Main_Speed_Y ?? 0)
      gl.uniform1f(shader.at('multiply'), v._Mutiply ?? 1)
      for (const [name, setting] of Object.entries({
        time: t,
        offsetUse: v._Custom_Data_Main_Offset_Use,
        ownHot: v._Color_Custom_Data_Use,
        ownGlow: v._GCustom_Data_Use,
        ownEdge: v._BCustom_Data_Use,
        byAlpha: v._Step_Custom_DataVertex_color_Use,
        opaque: v._Vertex_Alpha_Use,
        hotSharp: v._GColor_Glow_Value,
        glowFrom: v._GDisappear_Offset,
        edgeSharp: v._BStep_Glow_Value,
        edgeFrom: v._BDisappear_Offset,
        shadow: v._Shadow_Value,
        shadowSharp: v._Shadow_Glow_Value,
        shadowColour: v._Shadow_Color_Multiply,
      }))
        gl.uniform1f(shader.at(name), setting ?? 0)
    } else if (material.shader === 'wave') {
      for (const [unit, name, texture] of [[0, 'art', x._Main_TexRGBA], [1, 'mask', x._Sub_Tex], [2, 'noise', x._Tex_Distort]]) {
        bind(unit, name, texture)
        if (!texture) gl.bindTexture(gl.TEXTURE_2D, blank)
      }
      gl.uniform4fv(shader.at('hot'), material.hot)
      gl.uniform4fv(shader.at('ramp'), material.ramp)
      gl.uniform2f(shader.at('mainSpeed'), v._Main_Speed_X ?? 0, v._Main_Speed_Y ?? 0)
      gl.uniform2f(shader.at('maskSpeed'), v._Sub_Speed_X ?? 0, v._Sub_Speed_Y ?? 0)
      gl.uniform2f(shader.at('noiseSpeed'), v._Dis_Speed_X ?? 0, v._Dis_Speed_Y ?? 0)
      gl.uniform2f(shader.at('power'), v._Distortion_Power_X ?? 0, v._Distortion_Power_Y ?? 0)
      gl.uniform1f(shader.at('multiply'), v._Mutiply ?? 1)
      for (const [name, setting] of Object.entries({
        time: t,
        soft: material.soft ? 1 : 0,
        customPower: v._Custom_Data_Distort_Power_Offset_Use,
        offsetUse: v._Custom_Data_MainRB_Offset_Use,
        ramps: v._UV_Add_Use,
        ownFoam: v._GCustom_Data_Use,
        ownEdge: v._BCustom_Data_Use,
        ownShadow: v._Custom_Data_Shadow_Value_Use,
        foamFrom: v._GDisappear_Offset,
        edgeFrom: v._BDisappear_Offset,
        shadow: v._Shadow_Value,
        foamSharp: v._GColor_Sharpness,
        edgeSharp: v._BColor_Sharpness,
        shadowSharp: v._Shadow_Glow_Value,
        limit: v._AlphaClip_Value,
      }))
        gl.uniform1f(shader.at(name), setting ?? 0)
    } else if (material.shader === 'swirl') {
      for (const [unit, name, texture] of [[0, 'art', x._Tex_Main], [1, 'mask', x._Tex_Mask], [2, 'noise', x._Tex_DistortRG]]) {
        bind(unit, name, texture)
        if (!texture) gl.bindTexture(gl.TEXTURE_2D, blank)
      }
      gl.uniform2f(shader.at('mainSpeed'), v._Main_Speed_X ?? 0, v._Main_Speed_Y ?? 0)
      gl.uniform2f(shader.at('maskSpeed'), v._Mask_Speed_X ?? 0, v._Mask_Speed_Y ?? 0)
      ;['R', 'G'].forEach((c, i) => {
        gl.uniform4fv(shader.at('noise' + c), material.noises[i])
        const setting = (name) => v[`_${c}Distort_${name}`] ?? 0
        gl.uniform4f(shader.at('speed' + c), setting('Speed_X'), setting('Speed_Y'), setting('Power_X'), setting('Power_Y'))
      })
      for (const [name, setting] of Object.entries({
        time: t,
        offsetUse: v._Custom_Data_MainMask_Offset_Use,
        mainDistort: v._Main_Distort_Use,
        maskR: v._Mask_RDistort_Use,
        maskG: v._Mask_GDistort_Use,
        ownR: v._Custom_Data_RDistort_Power_Use,
        ownG: v._Custom_Data_GDistort_Power_Use,
        inverted: v._GDistort_invert,
      }))
        gl.uniform1f(shader.at(name), setting ?? 0)
    } else if (material.shader === 'water') {
      for (const [unit, name, texture] of [[0, 'art', x._Tex_Main], [1, 'mask', x._Tex_Mask], [2, 'noise', x._Tex_DistortRG]]) {
        bind(unit, name, texture)
        if (!texture) gl.bindTexture(gl.TEXTURE_2D, blank)
      }
      gl.uniform2f(shader.at('mainSpeed'), v._Main_Speed_X ?? 0, v._Main_Speed_Y ?? 0)
      gl.uniform2f(shader.at('maskSpeed'), v._Mask_Speed_X ?? 0, v._Mask_Speed_Y ?? 0)
      ;['R', 'G'].forEach((c, i) => {
        gl.uniform4fv(shader.at('noise' + c), material.noises[i])
        const setting = (name) => v[`_${c}Distort_${name}`] ?? 0
        gl.uniform4f(shader.at('speed' + c), setting('Speed_X'), setting('Speed_Y'), setting('Power_X'), setting('Power_Y'))
      })
      const own = WATER.flatMap((name) => [1, 2].flatMap((set) => material.custom[`${name}_CD${set}`] ?? [0, 0, 0, 0]))
      gl.uniform4fv(shader.at('custom'), own)
      gl.uniform1f(shader.at('time'), t)
      gl.uniform1f(shader.at('mainDistort'), v._Tex_Main_Distort ?? 0)
      gl.uniform1f(shader.at('maskDistort'), v._Tex_Mask_Distort ?? 0)
      gl.uniform1f(shader.at('limit'), v._Alphaclip_Value ?? 0)
    } else if (material.shader !== 'distort' && material.shader !== 'masked') {
      bind(0, 'art', x._Texture ?? x._FX_TEX_FocusLine ?? x._TextureSample0 ?? x._Tex_Main)
      gl.uniform1f(shader.at('offsetUse'), v._Custom_Data_Offset_Use ?? v._Custom_Data_MainMask_Offset_Use ?? 0)
      gl.uniform1f(shader.at('white'), v._Main_Texture_No ?? 0)
      gl.uniform1f(shader.at('additive'), material.solid ? 2 : material.additive ? 1 : 0)
    } else {
      bind(0, 'art', x._Tex_Main)
      bind(1, 'mask', x._Tex_Mask ?? null)
      bind(2, 'noise', x._Tex_Distort)
      // A missing mask reads as white, as Unity's default texture does.
      if (!x._Tex_Mask) {
        gl.activeTexture(gl.TEXTURE1)
        gl.bindTexture(gl.TEXTURE_2D, blank)
      }
      gl.uniform2f(shader.at('mainSpeed'), v._Main_Speed_X ?? 0, v._Main_Speed_Y ?? 0)
      gl.uniform2f(shader.at('maskSpeed'), v._Mask_Speed_X ?? 0, v._Mask_Speed_Y ?? 0)
      gl.uniform2f(shader.at('noiseSpeed'), v._Dis_Speed_X ?? 0, v._Dis_Speed_Y ?? 0)
      gl.uniform2f(shader.at('power'), v._Distortion_Power_X ?? 0, v._Distortion_Power_Y ?? 0)
      gl.uniform1f(shader.at('time'), t)
      gl.uniform1f(shader.at('mainDistort'), v._Main_Distortion_Use ?? 0)
      gl.uniform1f(shader.at('maskDistort'), v._Mask_Distortion_Use ?? 0)
      gl.uniform1f(shader.at('customPower'), v._Custom_Data_Distort_Power_Use ?? 0)
      gl.uniform1f(shader.at('customOffset'), v._Custom_Data_MainMask_Offset_Use ?? 0)
      gl.uniform1f(shader.at('fades'), material.fades ? 1 : 0)
      gl.uniform1f(shader.at('dotted'), material.dotted ? 1 : 0)
    }
    gl.enable(gl.BLEND)
    if (material.shader === 'multiply') gl.blendFuncSeparate(gl.DST_COLOR, gl.ZERO, gl.ZERO, gl.ONE)
    else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.bindVertexArray(array)
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(out), gl.STREAM_DRAW)
    // These shapes hide the far side of their mesh. Unity's front faces run clockwise.
    const sides = solid ? material.sides : 0
    if (sides) {
      gl.enable(gl.CULL_FACE)
      gl.frontFace(gl.CW)
      gl.cullFace(sides === 1 ? gl.FRONT : gl.BACK)
    }
    gl.drawArrays(gl.TRIANGLES, 0, out.length / 16)
    if (sides) {
      gl.disable(gl.CULL_FACE)
      gl.frontFace(gl.CCW)
    }
    gl.bindVertexArray(null)
    gl.activeTexture(gl.TEXTURE0)
  }

  const blank = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, blank)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]))

  // Spine/Skeleton turns each layer's colour linear too (Spine/Skeleton MX Standard does not). How strongly
  // a layer shows or glows is not a colour and stays as it is; recordings of three stories agree.
  function tinted(skeleton, draw) {
    const saved = skeleton.slots.map(({ color }) => [color.r, color.g, color.b, color.a])
    for (const slot of skeleton.slots) {
      // The picture's own colour is multiplied in later, so what it still lacks is added here.
      const own = slot.getAttachment()?.color
      for (const key of ['r', 'g', 'b']) {
        const shade = Math.max(own?.[key] ?? 1, 1e-3)
        slot.color[key] = (linear(slot.color[key]) * linear(shade)) / shade
      }
    }
    draw()
    skeleton.slots.forEach(({ color }, i) => ([color.r, color.g, color.b, color.a] = saved[i]))
  }

  // Draw one skeleton, one material queue at a time so effects can sit between.
  function rigItems(rig, info, items, renderer) {
    // A page the export does not list is drawn at Unity's usual place, never left out.
    const place = (page) => info.queues[page.toLowerCase()] ?? 3000
    const queues = [...new Set(rig.pages.map(({ name }) => place(name)))].sort()
    for (const queue of queues.length ? queues : [3000])
      items.push({
        order: 0,
        queue,
        depth: 0,
        draw: () => {
          const hidden = []
          if (queues.length > 1)
            for (const slot of rig.skeleton.slots) {
              const page = slot.getAttachment()?.region?.page?.name
              if (page && place(page) !== queue) {
                hidden.push([slot, slot.color.a])
                slot.color.a = 0
              }
            }
          // In recordings only the effects glow, never the lights painted into a rig, however bright.
          const lit = bright && rig.skeleton.slots.some(({ data, color }) => data.blendMode === 1 && color.a > 0)
          if (lit) {
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER, picture.frame)
            gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, graded.frame)
            gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST)
            aim(picture)
          }
          renderer.begin()
          for (const page of rig.pages) page.texture.green = info.keyed?.[page.name.toLowerCase()]
          const paint = () => renderer.drawSkeleton(rig.skeleton, rig.pma)
          if (info.plain) paint()
          else tinted(rig.skeleton, paint)
          renderer.end()
          if (lit) {
            gl.useProgram(programs.cap.handle)
            look(programs.cap, 'before', 0, graded)
            gl.enable(gl.BLEND)
            gl.blendEquation(gl.MIN)
            gl.bindVertexArray(empty)
            gl.drawArrays(gl.TRIANGLES, 0, 3)
            gl.bindVertexArray(null)
            gl.blendEquation(gl.FUNC_ADD)
          }
          for (const [slot, alpha] of hidden) slot.color.a = alpha
        },
      })
  }

  return {
    // Only the effects of one layer, `t` seconds after they began, onto whatever is being drawn to.
    // `place` puts it somewhere else than in the middle: x to the right and y up, in units of the canvas.
    paint(layer, t, zoom = 1, place) {
      const { x = 0, y = 0 } = place ?? {}
      view = [CANVAS[0] / zoom, CANVAS[1] / zoom, -x / zoom, -y / zoom]
      const items = []
      for (const system of systems) if (system.spec.layer === layer) drawSystem(system, items, {}, t)
      // Recordings of the glitch show that of equals the first is drawn last.
      if (place) items.reverse()
      items.sort((a, b) => a.order - b.order || a.queue - b.queue || b.depth - a.depth)
      for (const item of items) item.draw()
    },
    layers: new Set(data.systems.map((spec) => spec.layer)),
    // How long all of it lasts.
    lasts: Math.max(0, ...data.systems.map((s) => (s.loop ? Infinity : most(s.delay) + s.length + most(s.life)))),
    width: CANVAS[0],
    sound: data.sound,
    view: VIEW,
    start: (name) => data.rigs[name]?.start ?? 0,
    switches: new Set(data.systems.filter((s) => s.toggle).map((s) => s.toggle[0])),
    // Position each rig for time t and say which are on screen.
    place(rigs, t) {
      for (const [name, rig] of Object.entries(rigs)) {
        const info = data.rigs[name]
        if (!info) {
          rig.visible = !rig.scene || rig.tracks?.some((track) => t <= track.duration)
          continue
        }
        const [x, y] = where(info, t)
        const dx = x - origin[0],
          dy = y - origin[1]
        // Some opening art stops just short of the frame, so enlarge it a touch about the middle.
        const fit = info.start < home.start && info.end < home.end ? 1 / 0.99 : 1
        const [sx, sy] = info.zoom ? info.zoom.map((keys) => track(keys, t)) : [1, 1]
        rig.skeleton.scaleX = sx * fit
        rig.skeleton.scaleY = sy * fit
        rig.skeleton.x = dx * fit
        rig.skeleton.y = VIEW[3] + (dy - VIEW[3]) * fit
        rig.visible = Math.abs(dx) < 2000 && Math.abs(dy) < 2000 && (!info.active || track(info.active, t) > 0.5)
      }
    },
    draw(rigs, t, camera) {
      // Apply the story crop before rendering so the skeleton and particles
      // stay sharp and move together. MemoLobbies use the full viewport.
      if (camera && (camera.width !== 3160 || camera.x || camera.y)) {
        const unit = VIEW[0] / 3160
        view = [camera.width * unit, camera.width * unit * 9 / 16,
          VIEW[2] + camera.x * unit, VIEW[3] + camera.y * unit]
      } else view = VIEW
      renderer.camera.position.set(view[2], view[3], 0)
      renderer.camera.setViewport(view[0], view[1])
      const canvas = renderer.canvas
      if (canvas.width !== width || canvas.height !== height) {
        ;({ width, height } = canvas)
        resize()
      }
      aim(picture)
      gl.clearColor(0, 0, 0, 1)
      gl.clear(gl.COLOR_BUFFER_BIT)
      const items = []
      for (const [name, rig] of Object.entries(rigs))
        if (rig.visible) rigItems(rig, data.rigs[name] ?? { queues: {} }, items, renderer)
      for (const system of systems) drawSystem(system, items, rigs, t)
      // Unity's transparent order: sorting order, render queue, then far to near.
      items.sort((a, b) => a.order - b.order || a.queue - b.queue || b.depth - a.depth)
      for (const item of items) item.draw()

      const gain = [1, 1, 1],
        filter = [1, 1, 1] // Mixed as a screen colour, then turned into light, as in Unity.
      let blur = 0
      for (const volume of data.volumes) {
        const weight = Math.min(1, Math.max(0, track(volume.weight, t)))
        if (volume.blur != null) blur = Math.max(blur, weight * volume.blur)
        else for (let i = 0; i < 3; i++) {
            gain[i] *= 2 ** (volume.exposure * weight)
            filter[i] = mix(filter[i], volume.filter[i], weight)
          }
      }
      filter.forEach((v, i) => (gain[i] *= linear(v)))
      let flash = [1, 1, 1, 0]
      for (const overlay of data.overlays)
        if (!overlay.active || track(overlay.active, t) > 0.5)
          flash = [...overlay.colour, Math.min(1, Math.max(0, track(overlay.alpha, t)))]
      aim(graded)
      gl.useProgram(programs.screen.handle)
      gl.disable(gl.BLEND)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, picture.texture)
      gl.uniform1i(programs.screen.at('image'), 0)
      gl.uniform3fv(programs.screen.at('gain'), gain)
      gl.uniformMatrix3fv(programs.screen.at('grade'), false, (data.grade ?? [[0, 0, 0], [1, 1, 1], [1, 1, 1]]).flat())
      gl.uniform2f(programs.screen.at('blur'), (blur * 2) / 1920, (blur * 2) / 1080)
      gl.uniform4fv(programs.screen.at('flash'), flash)
      gl.bindVertexArray(empty)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      // Smaller screens take fewer halvings, so the glow covers the same share of the picture.
      const size = Math.log2(Math.max(width, height) / 2) + GLOW.spread - 10,
        scale = (0.5 + size - Math.floor(size)) / 2
      // Grading may lift plain white a little. In recordings that alone never glows, so the limit moves with it.
      const white = data.grade ? [0, 1, 2].map((i) => Math.max(data.grade[2][i] + data.grade[0][i], 0) ** data.grade[1][i]) : []
      if (bright) glowing(scale, Math.max(GLOW.limit, ...white))
      aim(null)
      gl.useProgram(programs.finish.handle)
      const level = bright ? (ups[0] ?? downs[0]) : graded
      look(programs.finish, 'image', 0, graded)
      look(programs.finish, 'glow', 1, level)
      gl.uniform2f(programs.finish.at('reach'), scale / level.width, scale / level.height)
      gl.uniform1f(programs.finish.at('strength'), bright ? 2 ** (GLOW.strength / 10) - 1 : 0)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindVertexArray(null)
      gl.enable(gl.BLEND)
    },
    dispose() {
      gl.bindVertexArray(null)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.activeTexture(gl.TEXTURE0)
      gl.disable(gl.CULL_FACE)
      gl.frontFace(gl.CCW)
      gl.blendEquation(gl.FUNC_ADD)
      gl.clearColor(0, 0, 0, 0)
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
      gl.useProgram(null)
      release()
      gl.deleteTexture(blank)
      for (const { texture, frame } of [picture, graded, ...downs, ...ups]) {
        gl.deleteTexture(texture)
        gl.deleteFramebuffer(frame)
      }
      for (const item of [array, empty]) gl.deleteVertexArray(item)
      gl.deleteBuffer(buffer)
    },
  }
}

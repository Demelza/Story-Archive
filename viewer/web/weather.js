// Effects that story scripts lay over ordinary backgrounds: rain, dust, filters, focus lines. The data comes from
// import/weather.py and the particles are drawn by fx.js.
// The page itself shows the picture and the characters. The game mixes effects with them in linear light, which a
// browser cannot do between layers, so both are drawn again here, with and without the effects. What goes on the
// screen is only the difference: wherever nothing is going on, the canvas is clear and the page shows through.
;(() => {
  const canvas = document.getElementById('weather'), // Over the characters, under everything else.
    front = document.getElementById('downpour'), // Some effects come before the dialogue as well.
    glare = document.getElementById('glare'), // The light they add.
    tinted = document.getElementById('tint') // What colours everything below.
  const stage = document.getElementById('stage')
  const BEHIND = 0, // Between the picture and the characters.
    BEFORE = 1, // Before the characters.
    TOP = 2,
    OVER = 3 // Before everything, by multiplying.
  let gl,
    radio = false, // Whether a character is seen over the radio.
    lines = null, // The strip that darkens such a character in lines.
    aired = 0,
    tools, // What all effects share on this canvas.
    available, // Names of the effects that were imported.
    active = [], // { name, effect, clock, audio }
    bursts = [], // Set off at a character or in the middle: { mark, effect, clock, audio, place }
    calls = 0,
    ticket = 0,
    zoom = 1,
    options = () => ({ volume: 0, zoom: 1 }),
    frame = 0,
    last = 0
  // Effects without particles, which the game draws with a shader alone: the brightness of the picture in one colour,
  // in linear light. Measured from recordings. Those ending in _bg leave the characters as they are.
  const EYE = [0.299, 0.587, 0.114], // How much red, green and blue count.
    GRAY = { tone: [0.86, 0.86, 0.86], weights: EYE },
    SEPIA = { tone: [0.972, 0.794, 0.643], weights: EYE },
    NIGHT = { tone: [0.422, 1.54, 0.422], weights: [1 / 3, 1 / 3, 1 / 3] }
  const TONES = {
    shader_gray: { ...GRAY, layer: BEFORE },
    shader_gray_bg: { ...GRAY, layer: BEHIND },
    shader_sepia_brown: { ...SEPIA, layer: BEFORE },
    shader_sepia_brown_bg: { ...SEPIA, layer: BEHIND },
    shader_night_vision: { ...NIGHT, layer: BEFORE },
  }
  const pictures = new Map() // Textures of the pictures on the page.

  const corners = `#version 300 es
  uniform vec4 box, part; out vec2 uv;
  void main() {
    vec2 at = vec2(gl_VertexID & 1, gl_VertexID >> 1);
    uv = part.xy + at * part.zw;
    gl_Position = vec4((box.xy + at * box.zw) * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
  }`
  const whole = `#version 300 es
  out vec2 uv;
  void main() {
    uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
    gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
  }`
  // A picture of the page, dimmed and faded by its style. Mixed in screen colours like the browser does.
  const picture = `#version 300 es
  precision highp float;
  in vec2 uv; out vec4 result; uniform sampler2D art; uniform vec2 shade; uniform float white;
  void main() {
    vec4 c = texture(art, uv);
    // As the filter in index.html.
    if (white > 0.0) c = vec4(clamp(1.055 * pow(c.a, 0.41667) - 0.055, 0.0, 1.0));
    result = vec4(c.rgb * shade.x, c.a) * shade.y;
  }`
  // A character on the radio, by the formula of the game's Skeleton MX Portrait Noise and the settings of its material:
  // blue by brightness, darkened by lines that move, and now and then every other line jumps to the side.
  const radioed = (curves) => `#version 300 es
  precision highp float;
  in vec2 uv; out vec4 result; uniform sampler2D art, strip; uniform vec2 shade, stage; uniform float time, reach;${curves}
  float chance(float t) { return fract(sin(t * 91.2228) * 43758.5453); }
  void main() {
    float y = 1.0 - gl_FragCoord.y / stage.y; // The game counts from the top here.
    bool odd = sin(y * 900.0 + time) < 0.0;
    float jump = chance(odd ? time * 3.0 : time) >= 0.95 ? 0.0025 : 0.0;
    vec4 c = texture(art, uv + vec2(odd ? jump : -jump, 0.0) * reach);
    if (c.a <= 0.0) discard;
    vec3 lit = light(c.rgb / c.a * shade.x);
    vec2 n = texture(strip, vec2(0.5, -y * 10.0 - time * 0.15)).rg;
    float glow = n.r * dot(lit, vec3(0.1701, 0.5722, 0.05776)) + 0.03 * n.g;
    vec3 seen = 0.72 * n.r * lit + glow * vec3(0.2781, 0.7391, 1.3977);
    float alpha = c.a * shade.y;
    // Not cut off at white: what is brighter than that glows.
    result = vec4(mix(12.92 * seen, 1.055 * pow(seen, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, seen)) * alpha, alpha);
  }`
  const CURVES = `
  vec3 light(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
  vec3 screen(vec3 c) {
    c = clamp(c, 0.0, 1.0);
    return mix(12.92 * c, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  }`
  const convert = `#version 300 es
  precision highp float;
  in vec2 uv; out vec4 result; uniform sampler2D art; uniform float back; uniform vec3 tone, weights;${CURVES}
  void main() {
    vec4 c = texture(art, uv);
    vec3 lit = light(c.rgb);
    if (tone.r > 0.0) lit = dot(lit, weights) * tone;
    result = vec4(back > 0.5 ? screen(c.rgb) : lit, c.a);
  }`
  // The colour that turns the picture without effects into the one with them. It is as opaque as the effects are, which
  // the surfaces keep in their alpha, or as it has to be.
  const change = `#version 300 es
  precision highp float;
  in vec2 uv; out vec4 result; uniform sampler2D before, after;${CURVES}
  void main() {
    vec4 whole = texture(after, uv);
    vec3 a = texture(before, uv).rgb, b = screen(whole.rgb), d = b - a;
    vec3 need = mix(-d / max(a, 1e-4), d / max(1.0 - a, 1e-4), step(0.0, d));
    float cover = max(need.r, max(need.g, need.b));
    if (cover < 0.003) discard;
    cover = clamp(max(cover, whole.a), 0.0, 1.0);
    result = vec4(clamp(b - a * (1.0 - cover), 0.0, cover), cover);
  }`

  // Effects in front of the dialogue. The page cannot be read back, so they are worked out for the picture with the
  // dialogue's box over it, and come out right there; letters are only guessed. The effects are split in two: what
  // covers (see #downpour) and the light that comes on top of it (see #glare).
  const above = `#version 300 es
  precision highp float;
  in vec2 uv; out vec4 result; uniform sampler2D art, below; uniform float glare; uniform vec2 box;${CURVES}
  void main() {
    vec4 c = texture(art, uv);
    if (max(c.a, max(c.r, max(c.g, c.b))) < 0.001) discard;
    float cover = clamp(c.a, 0.0, 1.0);
    vec3 paint = cover > 0.0 ? screen(c.rgb / cover) * cover : vec3(0.0);
    if (glare < 0.5) { result = vec4(paint, cover); return; }
    vec3 page = texture(below, uv).rgb;
    float down = box.x > 0.0 ? 1.0 - uv.y / box.x : -1.0; // How far down the box this is.
    if (down > 0.0) page = mix(page, vec3(0.025, 0.083, 0.17), mix(0.808, 0.91, (down - 0.27) / 0.73) * min(down / 0.27, 1.0));
    page *= 1.0 - box.y;
    vec3 target = screen(light(page) * (1.0 - cover) + c.rgb), covered = page * (1.0 - cover) + paint;
    result = vec4(clamp((target - covered) / max(1.0 - covered, 0.004), 0.0, 1.0), 1.0);
  }`

  // The light around whatever is brighter than white.
  const halo = `#version 300 es
  precision highp float;
  in vec2 uv; out vec4 result; uniform sampler2D image; uniform vec2 reach; uniform float strength;
  void main() {
    vec4 d = reach.xyxy * vec4(-1.0, -1.0, 1.0, 1.0);
    result = vec4((texture(image, uv + d.xy).rgb + texture(image, uv + d.zy).rgb
      + texture(image, uv + d.xw).rgb + texture(image, uv + d.zw).rgb) * 0.25 * strength, 0.0);
  }`

  function prepare() {
    gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false })
    if (!gl) throw new Error('WebGL 2 is required')
    gl.getExtension('EXT_color_buffer_float')
    const surface = () => ({ texture: gl.createTexture(), frame: gl.createFramebuffer() })
    tools = {
      effects: liveFx.compile(gl),
      picture: liveFx.program(gl, corners, picture),
      radio: liveFx.program(gl, corners, radioed(CURVES)),
      convert: liveFx.program(gl, whole, convert),
      change: liveFx.program(gl, whole, change),
      above: liveFx.program(gl, whole, above),
      halo: liveFx.program(gl, whole, halo),
      empty: gl.createVertexArray(),
      // The page as it is, the same with effects in screen colours, and in linear light.
      plain: surface(),
      screen: surface(),
      light: surface(),
      downs: [], // Ever smaller copies of the light above white,
      ups: [], // and the same added back together. See fx.js.
    }
  }

  function resize(width, height) {
    canvas.width = front.width = glare.width = tinted.width = width
    canvas.height = front.height = glare.height = tinted.height = height
    for (const { texture, frame } of [...tools.downs.splice(0), ...tools.ups.splice(0)]) {
      gl.deleteTexture(texture)
      gl.deleteFramebuffer(frame)
    }
    const shape = (item, width, height) => {
      Object.assign(item, { width, height })
      const { texture, frame } = item
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null)
      for (const key of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, key, gl.LINEAR)
      for (const key of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, key, gl.CLAMP_TO_EDGE)
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
      return item
    }
    for (const item of [tools.plain, tools.screen, tools.light]) shape(item, width, height)
    const surface = () => ({ texture: gl.createTexture(), frame: gl.createFramebuffer() })
    let w = Math.max(1, width >> 1),
      h = Math.max(1, height >> 1)
    const count = Math.max(1, Math.floor(Math.log2(Math.max(w, h)) + liveFx.GLOW.spread - 10))
    for (let i = 0; i < count; i++) {
      tools.downs.push(shape(surface(), w, h))
      if (i < count - 1) tools.ups.push(shape(surface(), w, h))
      w = Math.max(1, w >> 1)
      h = Math.max(1, h >> 1)
    }
  }

  // The game's glow, as in fx.js. Here only characters on the radio get it: the other effects were checked without.
  function glow(picture) {
    const { downs, ups, halo } = tools,
      { box } = tools.effects
    const size = Math.log2(Math.max(canvas.width, canvas.height) / 2) + liveFx.GLOW.spread - 10,
      scale = (0.5 + size - Math.floor(size)) / 2
    gl.disable(gl.BLEND)
    gl.bindVertexArray(tools.empty)
    gl.useProgram(box.handle)
    const pass = (to, from, reach, limit, below) => {
      look(box, 'image', 0, from.texture)
      look(box, 'below', 1, (below ?? from).texture)
      gl.bindFramebuffer(gl.FRAMEBUFFER, to.frame)
      gl.viewport(0, 0, to.width, to.height)
      gl.uniform2f(box.at('reach'), reach / from.width, reach / from.height)
      gl.uniform1f(box.at('limit'), limit)
      gl.uniform1f(box.at('adds'), below ? 1 : 0)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    downs.forEach((to, i) => pass(to, i ? downs[i - 1] : picture, 1, i ? 0 : liveFx.GLOW.limit))
    for (let i = ups.length - 1; i >= 0; i--) pass(ups[i], ups[i + 1] ?? downs[i + 1], scale, 0, downs[i])
    const level = ups[0] ?? downs[0]
    aim(picture)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE)
    gl.useProgram(halo.handle)
    look(halo, 'image', 0, level.texture)
    gl.uniform2f(halo.at('reach'), scale / level.width, scale / level.height)
    gl.uniform1f(halo.at('strength'), 2 ** (liveFx.GLOW.strength / 10) - 1)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  function aim(surface) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, surface?.frame ?? null)
    gl.viewport(0, 0, canvas.width, canvas.height)
  }

  function look(program, name, unit, texture) {
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.uniform1i(program.at(name), unit)
  }

  function upload(image) {
    let texture = pictures.get(image.src)
    if (!texture) {
      if (!image.complete || !image.naturalWidth) return null
      texture = gl.createTexture()
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
      gl.generateMipmap(gl.TEXTURE_2D)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
      for (const key of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, key, gl.CLAMP_TO_EDGE)
    } else pictures.delete(image.src)
    pictures.set(image.src, texture)
    // Faces change often. Forget those that have not been seen for longest.
    if (pictures.size > 10) {
      const [oldest, unused] = pictures.entries().next().value
      pictures.delete(oldest)
      gl.deleteTexture(unused)
    }
    return texture
  }

  // Draw an element's picture where the page shows it. `fills` crops it to the element, as `background-size: cover` does.
  function draw(element, image, opacity, area, fills, aloud) {
    const texture = image && upload(image)
    if (!texture || opacity <= 0) return
    const { left, top, width, height } = element.getBoundingClientRect()
    if (!width || !height) return
    const own = image.naturalWidth / image.naturalHeight,
      here = width / height
    const wide = fills ? Math.min(1, here / own) : 1,
      tall = fills ? Math.min(1, own / here) : 1
    const program = aloud ? tools.radio : tools.picture
    gl.useProgram(program.handle)
    look(program, 'art', 0, texture)
    if (aloud) {
      look(program, 'strip', 1, lines)
      gl.uniform2f(program.at('stage'), canvas.width, canvas.height)
      gl.uniform1f(program.at('time'), aired)
      gl.uniform1f(program.at('reach'), options().still ? 0 : area.width / width)
    }
    gl.uniform4f(program.at('box'), (left - area.left) / area.width, (top - area.top) / area.height, width / area.width, height / area.height)
    gl.uniform4f(program.at('part'), (1 - wide) / 2, (1 - tall) / 2, wide, tall)
    // White silhouettes are made black and turned around; how white they are stands in the second part.
    const filter = getComputedStyle(element).filter,
      white = /invert\(([\d.]+)\)/.exec(filter)
    const dim = white ?? /brightness\(([\d.]+)\)/.exec(filter)
    if (!aloud) gl.uniform1f(program.at('white'), white ? 1 : 0)
    gl.uniform2f(program.at('shade'), dim ? Number(dim[1]) : 1, opacity)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }

  function transform(to, from, back, { tone, weights } = { tone: [0, 0, 0], weights: [0, 0, 0] }) {
    aim(to)
    gl.disable(gl.BLEND)
    gl.bindVertexArray(tools.empty)
    gl.useProgram(tools.convert.handle)
    look(tools.convert, 'art', 0, from.texture)
    gl.uniform1f(tools.convert.at('back'), back ? 1 : 0)
    gl.uniform3fv(tools.convert.at('tone'), tone)
    gl.uniform3fv(tools.convert.at('weights'), weights)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  // Put the difference between two surfaces on the canvas.
  function show(before, after) {
    aim(null)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.disable(gl.BLEND)
    gl.bindVertexArray(tools.empty)
    gl.useProgram(tools.change.handle)
    look(tools.change, 'before', 0, before.texture)
    look(tools.change, 'after', 1, after.texture)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  const paint = (layer) => active.forEach(({ effect, clock }) => effect.paint(layer, clock, zoom))
  const tint = (layer) => active.findLast(({ effect }) => effect.tone && effect.layers.has(layer))?.effect
  // Of two effects, the second lies over the first (fire over the dark edges of a flashback). With characters between
  // their layers this is not known, so there each layer is drawn for both.
  const stack = () =>
    active.forEach(({ effect, clock }) => {
      effect.paint(BEHIND, clock, zoom)
      effect.paint(BEFORE, clock, zoom)
    })
  const uses = (layer) => [...active, ...bursts].some(({ effect }) => effect.layers.has(layer))

  // Where an effect belongs now. One at a character moves and grows with it, and stays behind if it leaves.
  function settle(item, area) {
    const { slot, place, x, y } = item.mark
    // One in the middle is zoomed with the picture.
    if (!slot) return (item.place = { x: x * zoom, y: y * zoom, scale: zoom })
    const image = document.querySelector(`#cast img[data-slot="${slot}"]`)
    if (image) {
      // Effects start at the character's place, halfway up the screen. The character stands 33 units to the left of it.
      const { left, top, width, height } = image.getBoundingClientRect()
      const unit = item.effect.width / area.width,
        scale = height / area.height / 1.11044
      item.place = {
        x: (left + width / 2 - area.left - area.width / 2) * unit + 33 * scale,
        y: (area.top + area.height / 2 - top - height * 0.52356) * unit,
        scale,
      }
    } else item.place ??= { x: place, y: 0, scale: 1 }
  }
  // They come after all that lies over the picture, night vision included.
  const flare = (layers) =>
    bursts.forEach(({ effect, clock, place }) => {
      for (const layer of layers) effect.paint(layer, clock, place.scale, place)
    })

  function tick(now) {
    frame = requestAnimationFrame(tick)
    const frozen = document.getElementById('modal').open
    const delta = frozen ? 0 : Math.min(Math.max(now - last, 0) / 1000, 0.1)
    last = now
    const { volume } = options()
    zoom = options().zoom
    if (!options().still) aired += delta
    for (const item of [...active, ...bursts]) {
      item.clock += delta
      if (!item.audio) continue
      item.audio.volume = Math.min(1, volume * item.effect.sound.volume)
      if (frozen !== item.held) {
        item.held = frozen
        if (frozen) item.audio.pause()
        else if (!item.audio.ended) item.audio.play().catch(() => {})
      }
    }
    for (const item of bursts.filter(({ clock, effect }) => clock > effect.lasts)) finish(item)
    if (!active.length && !radio && !bursts.length) return rest()
    const area = stage.getBoundingClientRect()
    for (const item of bursts) settle(item, area)
    const width = Math.round(area.width * devicePixelRatio),
      height = Math.round(area.height * devicePixelRatio)
    if (!width || !height) return
    if (canvas.width !== width || canvas.height !== height) resize(width, height)

    const background = document.getElementById('background'),
      former = document.getElementById('former')
    const scene = () => {
      gl.enable(gl.BLEND)
      gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE_MINUS_SRC_ALPHA)
      gl.bindVertexArray(tools.empty)
      draw(background, background.picture, 1, area, true)
      draw(former.firstElementChild, former.firstElementChild.picture, Number(former.style.opacity) || 0, area, true)
    }
    // Characters on the radio are hidden on the page and only drawn here.
    const air = radio && !!lines
    const cast = (all) => {
      gl.enable(gl.BLEND)
      gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE_MINUS_SRC_ALPHA)
      gl.bindVertexArray(tools.empty)
      const images = [...document.querySelectorAll('#cast img')]
      images.sort((a, b) => a.style.zIndex - b.style.zIndex)
      for (const image of images) {
        const aloud = air && image.classList.contains('radio')
        if (all || !aloud) draw(image, image, Number(getComputedStyle(image).opacity), area, false, aloud)
      }
    }
    const { plain, screen, light } = tools
    const empty = !document.querySelector('#cast img'),
      behind = uses(BEHIND) && !empty
    const apart = behind || air
    for (const to of apart ? [plain, screen] : [plain]) {
      aim(to)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      scene()
      if (to === screen && behind) {
        transform(light, screen, false, tint(BEHIND))
        paint(BEHIND)
        flare([BEHIND])
        transform(screen, light, true)
      }
      cast(to === screen)
    }
    transform(light, apart ? screen : plain, false, tint(BEFORE) ?? (empty ? tint(BEHIND) : undefined))
    if (empty) stack()
    else paint(BEFORE)
    flare(behind ? [BEFORE] : [BEHIND, BEFORE])
    if (air || bursts.length) glow(light)
    if (uses(TOP) || uses(OVER)) {
      transform(screen, light, true)
      paintOver(light, screen)
      transform(light, screen)
    } else if (front.shown) {
      front.shown = false
      for (const layer of [front, glare, tinted]) {
        layer.getContext('2d').clearRect(0, 0, layer.width, layer.height)
        layer.hidden = true
      }
    }
    show(plain, light)
    document.getElementById('cast').classList.toggle('airing', air)
  }

  function copy(layer) {
    layer.hidden = false
    const context = layer.getContext('2d')
    context.clearRect(0, 0, layer.width, layer.height)
    context.drawImage(canvas, 0, 0)
  }

  // What comes before the dialogue too is drawn by itself and copied to its own canvases.
  function paintOver(surface, below) {
    aim(surface)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    paint(TOP)
    flare([TOP])
    const dialogue = document.getElementById('dialogue'),
      style = getComputedStyle(dialogue)
    const shaded = style.backgroundImage !== 'none'
    const dark = dialogue.hidden || shaded ? 0 : Number(/, ([\d.]+)\)$/.exec(style.backgroundColor)?.[1] ?? 0)
    const program = tools.above
    for (const [index, layer] of [front, glare].entries()) {
      aim(null)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.disable(gl.BLEND)
      gl.bindVertexArray(tools.empty)
      gl.useProgram(program.handle)
      look(program, 'art', 0, surface.texture)
      look(program, 'below', 1, below.texture)
      gl.uniform1f(program.at('glare'), index)
      gl.uniform2f(program.at('box'), dialogue.hidden || !shaded ? 0 : dialogue.offsetHeight / stage.offsetHeight, dark)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      copy(layer)
    }
    tinted.hidden = !uses(OVER)
    if (!tinted.hidden) {
      aim(surface)
      gl.clearColor(1, 1, 1, 1)
      gl.clear(gl.COLOR_BUFFER_BIT)
      paint(OVER)
      transform(null, surface, true)
      copy(tinted)
    }
    front.shown = true
  }

  function stop(item) {
    item.audio?.pause()
    item.effect?.dispose()
  }

  // Show these effects from now on. One that goes on is not started again.
  async function set(names, settings, speaking = false) {
    if (settings) options = settings
    const stamp = ++ticket
    radio = speaking
    if (names.length) available ??= await fetch('/live/weather.json')
      .then((r) => (r.ok ? r.json() : []))
      .catch(() => [])
    if (stamp !== ticket) return
    names = names.filter((name) => available.includes(name) || name in TONES)
    for (const item of active.filter(({ name }) => !names.includes(name))) stop(item)
    active = active.filter(({ name }) => names.includes(name))
    if (!names.length && !radio && !bursts.length) return rest()
    if (!tools) prepare()
    if (radio && !lines) {
      const strip = new Image()
      strip.src = '/live/scanlines.png'
      await strip.decode().then(() => tune(strip), () => (radio = false))
      if (stamp !== ticket) return
    }
    const fresh = names.filter((name) => !active.some((item) => item.name === name))
    const loaded = await Promise.all(
      fresh.map((name) => {
        if (name in TONES) {
          const { tone, weights, layer } = TONES[name]
          return { name, clock: 0, effect: { tone, weights, layers: new Set([layer]), paint() {}, dispose() {} } }
        }
        return liveFx.load(gl, `/live/weather_${name}.json`, tools.effects).then(
          (effect) => ({ name, effect, clock: 0 }),
          (error) => console.warn('Effect unavailable', name, error),
        )
      }),
    )
    if (stamp !== ticket) return loaded.forEach((item) => item && stop(item))
    for (const item of loaded.filter(Boolean)) {
      sing(item)
      active.push(item)
    }
    active.sort((a, b) => names.indexOf(a.name) - names.indexOf(b.name))
    if (!active.length && !radio && !bursts.length) return rest()
    wake()
  }

  function wake() {
    canvas.hidden = false
    if (frame) return
    last = performance.now()
    frame = requestAnimationFrame(tick)
  }

  // Sounds that come from a character: how loud beside other sounds, and how far to the side, measured from a recording.
  const DISTANT = 0.385
  let listener
  function sing(item) {
    const { sound } = item.effect
    if (!sound) return
    const files = [sound.file, ...(sound.others ?? [])]
    item.audio = new Audio('/live/' + files[Math.floor(Math.random() * files.length)])
    item.audio.loop = sound.loop
    item.audio.volume = Math.min(1, options().volume * sound.volume * (sound.placed ? DISTANT : 1))
    if (sound.higher) {
      // In steps of half a semitone.
      const [low, high] = sound.higher
      item.audio.preservesPitch = false
      item.audio.playbackRate = 2 ** ((low + Math.floor(Math.random() * ((high - low) * 2 + 1)) / 2) / 12)
    }
    if (sound.placed) {
      listener ??= new AudioContext()
      if (listener.state === 'suspended') listener.resume()
      const side = new StereoPannerNode(listener, { pan: ((item.mark?.place ?? 0) / 925) * 0.36 })
      listener.createMediaElementSource(item.audio).connect(side).connect(listener.destination)
    }
    item.audio.play().catch(() => {})
  }

  function finish(item) {
    if (!item.audio || item.audio.ended || item.effect.sound.loop) item.audio?.pause()
    item.effect.dispose()
    bursts = bursts.filter((other) => other !== item)
  }

  // What is set off now, each { effect, key } with { slot, position } or { x, y }. Those that never end by themselves
  // go when they are no longer listed; the others play to their end. `quiet` stops everything that is not listed.
  async function burst(marks, settings, quiet) {
    const call = ++calls
    if (settings) options = settings
    for (const item of [...bursts])
      if ((quiet || item.effect.lasts === Infinity) && !marks.some(({ key }) => key === item.mark.key)) finish(item)
    marks = marks.filter(({ key }) => !bursts.some((item) => item.mark.key === key))
    if (!marks.length) return
    available ??= await fetch('/live/weather.json')
      .then((r) => (r.ok ? r.json() : []))
      .catch(() => [])
    if (!tools) prepare()
    const loaded = await Promise.all(
      marks
        .filter(({ effect }) => available.includes(effect))
        .map((mark) =>
          liveFx.load(gl, `/live/weather_${mark.effect}.json`, tools.effects).then(
            (effect) => ({ mark, effect, clock: 0 }),
            (error) => console.warn('Effect unavailable', mark.effect, error),
          ),
        ),
    )
    for (const item of loaded.filter(Boolean))
      if (call !== calls) item.effect.dispose()
      else {
        sing(item)
        bursts.push(item)
      }
    if (bursts.length) wake()
  }

  function tune(strip) {
    lines = gl.createTexture()
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, lines)
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, strip)
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  }

  function rest() {
    document.getElementById('cast').classList.remove('airing')
    cancelAnimationFrame(frame)
    frame = 0
    canvas.hidden = front.hidden = glare.hidden = tinted.hidden = true
    front.shown = false
    for (const texture of pictures.values()) gl.deleteTexture(texture)
    pictures.clear()
  }

  window.weather = {
    burst: (marks, settings, quiet) => burst(marks, settings, quiet).catch((error) => console.warn('Effects unavailable', error)),
    show: (names, settings, speaking) => set(names, settings, speaking).catch((error) => console.warn('Effects unavailable', error)),
  }
})()

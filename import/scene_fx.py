"""Export MemoLobby timelines, particle systems and lighting from the supplied game.

Adapted from Moffein’s scene_fx.py in Story-Archive PR #2.
"""
import json, math, re, struct, sys, zlib
from pathlib import Path

import lz4.block

from extract import root, load_bundle

out = Path('Assets/memo-fx')
cache = Path('.import/cab-index.json')
# Shaders that viewer/web/fx.js reproduces.
SHADERS = {'DSFX/FX_SHADER_AlphaBlend_Add': 'add', 'DSFX/FX_SHADER_Additive_0': 'add',
           'FX/FX_SHADER_Lobby_Order': 'add', 'DSFX/FX_SHADER_AlphaBlend_Add_Distort_0': 'distort',
           'DSFX/FX_SHADER_AlphaBlend_Add_Distort_1a': 'distort', 'DSFX/FX_SHADER_AlphaBlend_2_Roz': 'blend',
           'DSFX/FX_SHADER_AlphaBlend_0': 'cover', 'DSFX/FX_SHADER_AlphaBlend_Add_Mask_0': 'masked',
           'DSFX/FX_SHADER_AlphaBlend_Add_Mask_Channel_0': 'masked', 'DSFX/FX_SHADER_AlwaysView_Add': 'add',
           'DSFX/FX_SHADER_Step_0': 'step', 'DSFX/FX_SHADER_Step_Distort_0': 'step', 'DSFX/FX_SHADER_Step_0_MXChar': 'step',
           'DSFX/FX_SHADER_AlphaBlend_Add_Double_Distort_1a': 'water', 'DSFX/FX_SHADER_Multiplicative_0': 'multiply',
           'DSFX/FX_SHADER_Explosion_Smoke_0': 'smoke', 'DSFX/FX_SHADER_Explosion_Smoke_Blur_1a': 'splash',
           'DSFX/FX_SHADER_Explosion_Smoke_Blur_0': 'blocks',
           'DSFX/FX_SHADER_AlphaBlend_Add_Double_Distort_0': 'swirl',
           'DSFX/FX_SHADER_Water_Distortion_0': 'wave', 'DSFX/FX_SHADER_Water_Distortion_Blur_0': 'wave'}
# Effects first drawn after bursts were understood, so they get the same exact treatment.
EXACT = ('Distort_1a', 'AlphaBlend_2_Roz', 'AlphaBlend_0', 'AlphaBlend_Add_Mask_0', 'Step_0', 'Step_Distort_0',
         'Step_0_MXChar', 'Double_Distort_0')
# Unity's own unit square, which is not part of the game's bundles.
QUAD, QUAD_ID = [[x - 0.5, y - 0.5, 0, x, y] for x, y in ((0, 0), (1, 1), (1, 0), (0, 0), (0, 1), (1, 1))], 10210
IS_ACTIVE, ALPHA, WEIGHT = zlib.crc32(b'm_IsActive'), zlib.crc32(b'm_Color.a'), zlib.crc32(b'weight')


def cab_names(path):
    """The names of the files inside a bundle, read from its directory block only."""
    with open(path, 'rb') as stream:
        head = stream.read(512)
        if not head.startswith(b'UnityFS\0'):
            return []
        version = struct.unpack_from('>I', head, 8)[0]
        at = 12
        for _ in range(2):
            at = head.index(b'\0', at) + 1
        size, packed, unpacked, flags = struct.unpack_from('>qIII', head, at)
        at += 20
        if version >= 7:
            at = (at + 15) & ~15
        stream.seek(size - packed if flags & 0x80 else at)
        block = stream.read(packed)
    if flags & 0x3f in (2, 3):
        block = lz4.block.decompress(block, uncompressed_size=unpacked)
    elif flags & 0x3f:
        return [k for f in load_bundle(path).files.values() for k in getattr(f, 'files', {})]
    at = 16
    at += 4 + struct.unpack_from('>i', block, at)[0] * 10
    count = struct.unpack_from('>i', block, at)[0]
    at += 4
    names = []
    for _ in range(count):
        end = block.index(b'\0', at + 20)
        names.append(block[at + 20:end].decode())
        at = end + 1
    return names


def cab_index():
    bundles = sorted(root.glob('*/Windows/*.bundle'))
    stamp = [str(root), len(bundles), sum(p.stat().st_size for p in bundles)]
    if cache.is_file():
        saved = json.loads(cache.read_text())
        if saved['stamp'] == stamp:
            return saved['files']
    print(f'Indexing {len(bundles)} game files (first run only)', flush=True)
    files = {}
    for path in bundles:
        try:
            for name in cab_names(path):
                files[name.lower()] = str(path)
        except Exception as error:
            print('Unreadable bundle', path.name, error, flush=True)
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps({'stamp': stamp, 'files': files}))
    return files


class Game:
    """One prefab bundle together with everything it links to."""

    def __init__(self, path, index):
        self.objects = {}
        queue, seen = [str(path)], set()
        while queue:
            bundle = queue.pop()
            if bundle in seen:
                continue
            seen.add(bundle)
            try:
                env = load_bundle(bundle)
                objects = env.objects
            except Exception as error:
                print('Unreadable bundle', Path(bundle).name, error, flush=True)
                continue
            for obj in objects:
                self.objects[obj.assets_file.name.lower(), obj.path_id] = obj
            for serialized in {o.assets_file.name: o.assets_file for o in objects}.values():
                for external in serialized.externals:
                    name = external.path.split('/')[-1].lower()
                    if name in index and 'unitybuiltin' not in index[name]:
                        queue.append(index[name])
        self.trees = {}

    def deref(self, source, pointer):
        if not pointer or not pointer['m_PathID']:
            return None
        serialized = source.assets_file
        name = serialized.name if not pointer['m_FileID'] else serialized.externals[pointer['m_FileID'] - 1].path.split('/')[-1]
        return self.objects.get((name.lower(), pointer['m_PathID']))

    def tree(self, obj):
        key = obj.assets_file.name, obj.path_id
        if key not in self.trees:
            self.trees[key] = obj.read_typetree()
        return self.trees[key]

    def follow(self, obj, field):
        return self.deref(obj, self.tree(obj).get(field))


class Node:
    def __init__(self, game, transform, parent=None):
        tree = game.tree(transform)
        self.object = game.follow(transform, 'm_GameObject')
        data = game.tree(self.object)
        self.name, self.active, self.parent = data['m_Name'], bool(data['m_IsActive']), parent
        read = lambda key, axes: [tree[key][a] for a in axes]
        self.position = read('m_LocalPosition', 'xyz')
        self.rotation = read('m_LocalRotation', 'xyzw')
        self.scale = read('m_LocalScale', 'xyz')
        self.parts = {}
        for item in data['m_Component']:
            part = game.deref(self.object, item['component'])
            if part is None:
                continue
            kind = part.type.name
            if kind == 'MonoBehaviour':
                script = game.follow(part, 'm_Script')
                kind = game.tree(script)['m_ClassName'] if script else kind
            self.parts[kind] = part
        self.children = [Node(game, game.deref(transform, c), self) for c in tree['m_Children']]

    def walk(self):
        yield self
        for child in self.children:
            yield from child.walk()

    def chain(self):
        return (self.parent.chain() if self.parent else []) + [self]


# Affine transforms as 3 rows of (x, y, z, offset).
def matrix(position, rotation, scale):
    x, y, z, w = rotation
    r = [[1 - 2*(y*y + z*z), 2*(x*y - z*w), 2*(x*z + y*w)],
         [2*(x*y + z*w), 1 - 2*(x*x + z*z), 2*(y*z - x*w)],
         [2*(x*z - y*w), 2*(y*z + x*w), 1 - 2*(x*x + y*y)]]
    return [[r[i][j]*scale[j] for j in range(3)] + [position[i]] for i in range(3)]


def multiply(a, b):
    return [[sum(a[i][k]*b[k][j] for k in range(3)) + (a[i][3] if j == 3 else 0) for j in range(4)] for i in range(3)]


def combine(nodes):
    result = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0]]
    for node in nodes:
        result = multiply(result, matrix(node.position, node.rotation, node.scale))
    return result


def undo(m):
    """The transform that reverses this one, or None if it flattens space."""
    minor = lambda i, j: m[(i+1) % 3][(j+1) % 3]*m[(i+2) % 3][(j+2) % 3] - m[(i+1) % 3][(j+2) % 3]*m[(i+2) % 3][(j+1) % 3]
    size = sum(m[0][j]*minor(0, j) for j in range(3))
    if abs(size) < 1e-12:
        return None
    turn = [[minor(i, j)/size for i in range(3)] for j in range(3)]
    return [row + [-sum(row[k]*m[k][3] for k in range(3))] for row in turn]


def clean(value):
    if isinstance(value, float):
        return round(value, 5) if math.isfinite(value) else 0
    if isinstance(value, dict):
        return {k: clean(v) for k, v in value.items()}
    if isinstance(value, list):
        return [clean(v) for v in value]
    return value


def curve(value):
    """A Unity MinMaxCurve: a constant, a random range, a curve or a range of curves."""
    mode, scale = value['minMaxState'], value['scalar']
    keys = lambda name: [[k['time'], k['value']*scale, k['inSlope']*scale, k['outSlope']*scale]
                         for k in value[name]['m_Curve']]
    if mode == 0:
        return scale
    if mode == 3:
        return {'r': [value['minScalar'], scale]}
    if mode == 1:
        return {'k': keys('maxCurve')}
    return {'k': keys('minCurve'), 'K': keys('maxCurve')}


def gradient(value):
    rgba = lambda c: [c['r'], c['g'], c['b'], c['a']]
    def stops(source):
        colours = [[source[f'ctime{i}']/65535] + rgba(source[f'key{i}'])[:3] for i in range(source['m_NumColorKeys'])]
        alphas = [[source[f'atime{i}']/65535, source[f'key{i}']['a']] for i in range(source['m_NumAlphaKeys'])]
        return {'c': colours, 'a': alphas}
    mode = value['minMaxState']
    if mode == 0:
        return {'v': rgba(value['maxColor'])}
    if mode == 2:
        return {'r': [rgba(value['minColor']), rgba(value['maxColor'])]}
    result = {'g': stops(value['maxGradient'])}
    if mode == 3:
        result['h'] = stops(value['minGradient'])  # Each particle gets its own mix of two gradients.
    if mode == 4:
        result['any'] = True  # Each particle gets one colour from anywhere on the gradient.
    return result


def system(data, renderer, unsupported):
    """The settings fx.js simulates. Anything else that is switched on is reported."""
    first, emission = data['InitialModule'], data['EmissionModule']
    result = {
        'length': data['lengthInSec'], 'loop': data['looping'], 'prewarm': data['prewarm'],
        'delay': curve(data['startDelay']), 'speed': data['simulationSpeed'], 'scaling': data['scalingMode'],
        'max': first['maxNumParticles'], 'seed': data['randomSeed'], 'life': curve(first['startLifetime']),
        'velocity': curve(first['startSpeed']), 'size': curve(first['startSize']),
        'sizeY': curve(first['startSizeY']) if first['size3D'] else None,
        'sizeZ': curve(first['startSizeZ']) if first['size3D'] else None,
        'rotation': curve(first['startRotation']), 'colour': gradient(first['startColor']),
        'rate': curve(emission['rateOverTime']) if emission['enabled'] else 0,
        'bursts': [[b['time'], curve(b['countCurve']), b['cycleCount'], b['repeatInterval']]
                   for b in emission['m_Bursts']] if emission['enabled'] else [],
    }
    if data['moveWithTransform'] == 1:
        result['stays'] = True  # Particles keep their place in the world when their emitter moves on.
    known = {'InitialModule', 'EmissionModule'}
    on = lambda name: (known.add(name) or data[name]) if data.get(name, {}).get('enabled') else None
    if m := on('ShapeModule'):
        if m['type'] not in (0, 2, 4, 5, 8, 10, 12, 16, 18):
            unsupported.add(f'emitter shape {m["type"]}')
        xyz = lambda v: [v['x'], v['y'], v['z']]
        result['shape'] = {'type': m['type'], 'radius': m['radius']['value'], 'arc': m['arc']['value'],
                           'thickness': m['radiusThickness'], 'position': xyz(m['m_Position']),
                           'rotation': xyz(m['m_Rotation']), 'scale': xyz(m['m_Scale']),
                           'angle': m['angle'], 'length': m['length'],
                           # Random shifts of the starting place and direction, and how much it points outwards.
                           'jitter': m['randomPositionAmount'], 'stray': m['randomDirectionAmount'],
                           'outward': m['sphericalDirectionAmount']}
        # A line is filled along its radius, round shapes along their arc.
        fill = m['radius'] if m['type'] == 12 else m['arc'] if m['type'] in (4, 8, 10) else {'mode': 0}
        if fill['mode'] == 3:
            result['shape']['spread'] = True  # Each burst is fanned out evenly.
        elif fill['mode'] == 1 and fill['speed']['minMaxState'] == 0:
            result['shape']['sweep'] = fill['speed']['scalar']  # The place moves along, this often per cycle.
    if m := on('SizeModule'):
        result['grow'] = [curve(m['curve']), curve(m['y']) if m['separateAxes'] else None]
    if m := on('RotationModule'):
        result['spin'] = curve(m['curve'])
        if m['separateAxes'] and any(curve(m[a]) != 0 for a in 'xy'):
            result['tumble'] = [curve(m[a]) for a in 'xy']
    if m := on('UVModule'):
        result['sheet'] = {'tiles': [m['tilesX'], m['tilesY']], 'frame': curve(m['frameOverTime']),
                           'start': curve(m['startFrame']), 'cycles': m['cycles']}
    if m := on('VelocityModule'):
        result['drift'] = [curve(m[a]) for a in 'xyz']
        result['pace'] = curve(m['speedModifier'])
        result['orbit'] = curve(m['orbitalZ'])
        # Circling about the other two axes, round a point of its own, and flying away from that point.
        still = (0, {'r': [0, 0]})
        swing = [curve(m['orbitalX']), curve(m['orbitalY'])]
        centre = [curve(m[f'orbitalOffset{a}']) for a in 'XYZ']
        radial = curve(m['radial'])
        if any(v not in still for v in swing):
            result['swing'] = swing
        if any(v not in still for v in centre):
            result['centre'] = centre
        if radial not in still:
            result['radial'] = radial
    on('SubModule')  # Linked up in Scene.particles.
    if ring := data.get('ringBufferMode'):
        # Particles stay until newer ones push them out: 1 holds their last moment, 2 repeats a part of their life.
        span = data['ringBufferLoopRange']
        result['ring'] = [span['x'], span['y']] if ring == 2 else [1, 1]
    if first['rotation3D'] and any(curve(first[f'startRotation{a}']) != 0 for a in 'XY'):
        result['tilt'] = [curve(first[f'startRotation{a}']) for a in 'XY']
    if m := on('ForceModule'):
        result['force'] = {'xyz': [curve(m[a]) for a in 'xyz'], 'world': m['inWorldSpace']}
    if m := on('ClampVelocityModule'):
        result['limit'] = [curve(m['magnitude']), m['dampen']]
    if m := on('ColorModule'):
        result['fade'] = gradient(m['gradient'])
    if m := on('ColorBySpeedModule'):
        result['hue'] = [gradient(m['gradient']), m['range']['x'], m['range']['y']]
    if m := on('SizeBySpeedModule'):
        result['swell'] = [curve(m['curve']), curve(m['y']) if m['separateAxes'] else None, m['range']['x'], m['range']['y']]
    if m := on('TrailModule'):
        # A ribbon along the way each particle has come. Its picture is the renderer's second material.
        if m['mode'] or m['worldSpace'] or m['textureMode'] or m['ratio'] < 1 or not m['dieWithParticles']:
            unsupported.add('TrailModule settings')
        result['trail'] = {'life': curve(m['lifetime']), 'gap': m['minVertexDistance'], 'width': curve(m['widthOverTrail']),
                           'sized': m['sizeAffectsWidth'], 'tinted': m['inheritParticleColor'],
                           'fade': gradient(m['colorOverLifetime']), 'along': gradient(m['colorOverTrail'])}
    if m := on('CustomDataModule'):
        result['custom'] = [[curve(m[f'vector{a}_{b}']) if m[f'mode{a}'] == 1 else 0 for b in range(4)] for a in (0, 1)]
        if any(m[f'mode{a}'] == 2 for a in (0, 1)):
            # Colours instead of numbers.
            result['shades'] = [gradient(m[f'color{a}']) if m[f'mode{a}'] == 2 else None for a in (0, 1)]
    unsupported.update(k for k, v in data.items() if isinstance(v, dict) and v.get('enabled') and k not in known)
    mode = renderer['m_RenderMode']
    if mode not in (0, 1, 4, 5):  # The last one shows nothing.
        unsupported.add(f'render mode {mode}')
    pivot = renderer['m_Pivot']
    result.update(mode=mode, aligned=renderer['m_RenderAlignment'], pivot=[pivot['x'], pivot['y'], pivot['z']],
                  stretch=[renderer['m_LengthScale'], renderer['m_VelocityScale']], flip=renderer['m_Flip']['y'],
                  order=renderer['m_SortingOrder'], fudge=renderer['m_SortingFudge'],
                  # Whether Unity turns the particle colours linear before the shader sees them.
                  convert=bool(renderer.get('m_ApplyActiveColorSpace', True)))
    return result


def still(renderer):
    """A plain mesh, such as running water: drawn like one particle that is always there."""
    return {
        'length': 1e9, 'loop': False, 'prewarm': False, 'delay': 0, 'speed': 1, 'scaling': 0, 'max': 1, 'seed': 1,
        'life': 1e9, 'velocity': 0, 'size': 1, 'sizeY': None, 'sizeZ': None, 'rotation': 0,
        'colour': {'v': [1, 1, 1, 1]}, 'rate': 0, 'bursts': [[0, 1, 1, 1]], 'mode': 4, 'aligned': 2,
        'pivot': [0, 0, 0], 'stretch': [1, 0], 'flip': 0, 'order': renderer['m_SortingOrder'], 'fudge': 0,
        'convert': True}


def animation(game, obj):
    """{(path hash, attribute): curve} where a curve is [[time, a, b, c, value], ...]."""
    tree = game.tree(obj)
    clip = tree['m_MuscleClip']['m_Clip']['data']
    words = clip['m_StreamedClip']['data']
    raw, at, streamed = struct.pack(f'<{len(words)}I', *words), 0, {}
    while at < len(raw):
        time, count = struct.unpack_from('<fi', raw, at)
        at += 8
        for _ in range(count):
            index, a, b, c, value = struct.unpack_from('<iffff', raw, at)
            at += 20
            if math.isfinite(time) and time < 1e9:
                streamed.setdefault(index, []).append([max(time, -1), a, b, c, value])
    constants = clip['m_ConstantClip']['data']
    first_constant = clip['m_StreamedClip']['curveCount'] + clip['m_DenseClip']['m_CurveCount']
    result, position = {}, 0
    for binding in tree['m_ClipBindingConstant']['genericBindings']:
        width = {1: 3, 2: 4, 3: 3, 4: 3}[binding['attribute']] if binding['typeID'] == 4 else 1
        curves = []
        for index in range(position, position + width):
            if index >= first_constant:
                curves.append([[-1, 0, 0, 0, constants[index - first_constant]]])
            else:
                curves.append(streamed.get(index, []))
        position += width
        result[binding['path'], binding['attribute']] = curves if width > 1 else curves[0]
    return result


def at(curve, time):
    """The value of an animation curve at a moment."""
    start, a, b, c, value = next((key for key in reversed(curve) if key[0] <= time), curve[0])
    time -= start
    return ((a*time + b)*time + c)*time + value


def channel(tint, i):
    """How animations name one channel of a material's colour: a hash with the channel in its top bits."""
    return zlib.crc32(tint.encode()) & 0xFFFFFFF | (4 + i) << 28


def turn(degrees):
    """Unity's Euler angles as a quaternion: about z first, then x, then y."""
    (sx, cx), (sy, cy), (sz, cz) = [(math.sin(math.radians(d)/2), math.cos(math.radians(d)/2)) for d in degrees]
    return [cy*sx*cz + sy*cx*sz, sy*cx*cz - cy*sx*sz, cy*cx*sz - sy*sx*cz, cy*cx*cz + sy*sx*sz]


class Scene:
    def __init__(self, game, prefab, director, output=out):
        self.output = output
        self.game, self.root = game, prefab
        self.nodes = list(prefab.walk())
        self.by_object = {(n.object.assets_file.name, n.object.path_id): n for n in self.nodes}
        self.director = director
        self.textures, self.meshes, self.unsupported = {}, {}, set()
        self.exact, self.blocky = False, set()

    def node(self, obj):
        return obj and self.by_object.get((obj.assets_file.name, obj.path_id))

    def timeline(self):
        """Control windows, Spine clips and animator curves from the director's timeline."""
        game, director = self.game, self.director
        data = game.tree(director)
        asset = game.follow(director, 'm_PlayableAsset')
        exposed = {name: self.node(game.deref(director, p)) for name, p in data['m_ExposedReferences']['m_References']}
        binds = {}
        for item in data['m_SceneBindings']:
            key, value = game.deref(director, item['key']), game.deref(director, item['value'])
            if key and value:
                owner = game.follow(value, 'm_GameObject') if value.type.name != 'GameObject' else value
                binds[key.path_id] = self.node(owner)
        self.windows, self.clips, self.curves = {}, [], {}
        self.idles = {}
        for pointer in game.tree(asset)['m_Tracks']:
            track = game.deref(asset, pointer)
            tree = game.tree(track) if track else {}
            if not tree or tree.get('m_Muted'):
                continue
            bound = binds.get(track.path_id)
            infinite = game.deref(track, tree.get('m_InfiniteClip')) or game.deref(track, tree.get('m_AnimClip'))
            if infinite and bound:
                paths = {}
                for n in bound.walk():
                    relative = '/'.join(x.name for x in n.chain()[len(bound.chain()):])
                    paths[zlib.crc32(relative.encode())] = n
                for (path, attribute), value in animation(game, infinite).items():
                    if path in paths:
                        self.curves[paths[path], attribute] = value
            for clip in tree.get('m_Clips', []):
                played = game.deref(track, clip['m_Asset'])
                if not played:
                    continue
                settings = game.tree(played)
                start, end = clip['m_Start'], clip['m_Start'] + clip['m_Duration']
                if source := settings.get('sourceGameObject'):
                    target = exposed.get(source['exposedName'])
                    if target:
                        self.windows.setdefault(target, []).append([start, end])
                elif 'template' in settings and bound:
                    self.clips.append((bound, start, end))
                    # The scenario table calls every opening Idle_01. Some
                    # backgrounds use a different loop on the Unity timeline.
                    name = clip.get('m_DisplayName', '').split('-')[-1]
                    if re.fullmatch(r'Idle_(?:BG)?\d+', name, re.I):
                        self.idles[bound] = (name, start)

    def texture(self, material, pointer):
        obj = self.game.deref(material, pointer['m_Texture'])
        if obj is None:
            return None
        key = f'{zlib.crc32(obj.assets_file.name.encode()):08x}{obj.path_id & 0xffffffffffffffff:016x}'
        name = f'fxtex_{key}.png'
        if name not in self.textures:
            data = obj.read()
            data.image.save(self.output/name)
            tree = self.game.tree(obj)
            wraps = tree['m_TextureSettings']
            if self.exact and wraps.get('m_FilterMode') == 0:
                self.blocky.add(name)  # Enlarged without smoothing.
            self.textures[name] = [wraps.get(f'm_Wrap{a}', 0) == 1 for a in 'UV'], tree.get('m_ColorSpace', 1)
        scale, offset = pointer['m_Scale'], pointer['m_Offset']
        # Some materials store a tiling of zero, which their shader never reads.
        tiling = [scale['x'], scale['y']] if scale['x'] or scale['y'] else [1, 1]
        clamps, colour = self.textures[name]
        # Noise and masks hold plain numbers; everything else is a picture in sRGB.
        return {'file': name, **({'blocky': True} if name in self.blocky else {}), 'clamp': clamps[0], 'clampY': clamps[1], 'srgb': colour == 1, 'st': tiling + [offset['x'], offset['y']]}

    def material(self, renderer, first=0):
        for pointer in self.game.tree(renderer)['m_Materials'][first:]:
            obj = self.game.deref(renderer, pointer)
            if obj is None:
                continue
            data = self.game.tree(obj)
            shader = self.game.follow(obj, 'm_Shader')
            label = shader.read().m_ParsedForm.m_Name if shader else 'unknown'
            if label not in SHADERS:
                self.unsupported.add(f'shader {label}')
                return None
            saved = data['m_SavedProperties']
            textures = {k: self.texture(obj, v) for k, v in saved['m_TexEnvs'] if v['m_Texture']['m_PathID']}
            queue = data['m_CustomRenderQueue']
            order = label.endswith('Lobby_Order')
            tint = '_Color0' if SHADERS[label] == 'blend' or order else '_Color'
            colours = {k: [c['r'], c['g'], c['b'], c['a']] for k, c in saved['m_Colors']}
            extra = {}
            if label.endswith('Mask_Channel_0'):
                extra = {'dotted': True}  # The mask is read at the mesh's second set of coordinates.
            elif SHADERS[label] == 'step':
                values = dict(saved['m_Floats'])
                extra = {'wobble': label.endswith('Distort_0'), 'ramp': colours.get('_UV_Add_TilingOffset', [1, 1, 0, 0]),
                         'sides': values.get('_Cull' if label.endswith('MXChar') else '_Cull_Mode', 2),
                         # MXChar materials choose their own blending; the others are always premultiplied.
                         'straight': label.endswith('MXChar') and values.get('_SrcBlend') == 5}
            elif SHADERS[label] == 'water':
                extra = {'sides': dict(saved['m_Floats']).get('_Cull', 2),
                         'noises': [colours.get(f'_{c}TilingxyOffsetzw', [1, 1, 0, 0]) for c in 'RG'],
                         # Which of the particle's own numbers move, stretch or strengthen each picture.
                         'custom': {k[12:].replace('XYXY', ''): c for k, c in colours.items()
                                    if k.startswith('_CustomData_') and k.endswith('XYXY') and any(c)}}
            elif SHADERS[label] == 'swirl':
                extra = {'sides': dict(saved['m_Floats']).get('_Cull_Mode', 2),
                         'noises': [colours.get(f'_{c}_Tilingxy_Offsetzw', [1, 1, 0, 0]) for c in 'RG']}
            elif SHADERS[label] == 'splash':
                custom = {k[12:].replace('XYXY', ''): c for k, c in colours.items()
                          if k.startswith('_CustomData_') and k.endswith('XYXY') and any(c)}
                extra = {'custom': custom}
                if set(custom) - {'MainOffset_CD1', 'StepValue_CD1'} or '_VERTEX_ALPHA_USE_ON' in (data.get('m_ValidKeywords') or []):
                    self.unsupported.add(f'settings of shader {label}')
            elif SHADERS[label] == 'wave':
                if queue < 0:
                    queue = 3070  # A recording shows the foam before the wave (3067), though by its queue it would be behind.
                extra = {'soft': label.endswith('Blur_0'), 'ramp': colours.get('_UV_Add_TilingOffset', [1, 1, 0, 0])}
            main, second = {'smoke': ('_MainColor', '_GColor'), 'splash': ('_RColor', '_GColor'), 'blocks': ('_RColor', '_GColor'),
                            'wave': ('_MainColor', '_SubColor')}.get(SHADERS[label], (tint, None))
            return {'shader': SHADERS[label], 'queue': queue if queue >= 0 else 3000, **extra,
                    'additive': order or label.endswith(('Additive_0', 'AlwaysView_Add')), 'exact': label.endswith(EXACT),
                    'values': dict(saved['m_Floats']),
                    'colour': colours.get(main, [1]*4), 'tint': tint,
                    **({'hot': colours[second]} if second else {}),
                    **({'solid': True} if order else {}),  # Takes no notice of the picture's opacity.
                    'textures': textures}
        return None

    def mesh(self, renderer, dotted=False):
        obj = self.game.follow(renderer, 'm_Mesh')
        if obj is None:
            return {'points': QUAD} if self.game.tree(renderer)['m_Mesh']['m_PathID'] == QUAD_ID else None
        from UnityPy.helpers.MeshHelper import MeshHandler
        handler = MeshHandler(obj.read())
        handler.process()
        triangles = [i for part in handler.get_triangles() for face in part for i in face]
        sets = [handler.m_UV0] + [handler.m_UV1]*dotted
        return {'points': [sum((list(uvs[i][:2]) if uvs is not None else [0, 0] for uvs in sets), list(handler.m_Vertices[i][:3]))
                           for i in triangles]}

    def sway(self, nodes, tint, which=None):
        """The endless animation of a plain mesh, as samples of its place and colour. None if it has none, False if
        it is of a kind not handled here. With `which`, that one of several animations, endless or not."""
        curves, length = {}, 0
        for node in nodes:
            controller = self.game.follow(node.parts['Animator'], 'm_Controller') if 'Animator' in node.parts else None
            if not controller:
                continue
            clips = self.game.tree(controller).get('m_AnimationClips', [])
            if not clips:
                continue
            clip = self.game.deref(controller, clips[which or 0]) if len(clips) == 1 or which is not None else None
            muscle = self.game.tree(clip)['m_MuscleClip'] if clip else {}
            if not (muscle.get('m_LoopTime') or which is not None) or length not in (0, muscle['m_StopTime']):
                return False
            length = muscle['m_StopTime']
            paths = {zlib.crc32('/'.join(n.name for n in nodes[nodes.index(node) + 1:i + 1]).encode()): n
                     for i, n in enumerate(nodes) if i >= nodes.index(node)}
            curves.update({(paths[path], name): c for (path, name), c in animation(self.game, clip).items() if path in paths})
        if not curves:
            return None
        def place(node, time):
            read = lambda name, usual: [at(c, time) for c in curves[node, name]] if (node, name) in curves else usual
            return matrix(read(1, node.position), turn(read(4, None)) if (node, 4) in curves else read(2, node.rotation),
                          read(3, node.scale))
        shade = lambda i: curves.get((nodes[-1], channel(tint, i)))
        count = max(2, round(length*20))
        frames = []
        for time in (length*i/count for i in range(count + 1)):
            whole = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0]]
            for node in nodes:
                whole = multiply(whole, place(node, time))
            frames.append(sum(whole, []) + ([at(shade(i), time) for i in range(3)] if shade(0) else []))
        return {'length': length, 'frames': frames, **({} if muscle['m_LoopTime'] else {'once': True})}

    def shown(self, nodes):
        """When the timeline has all of these switched on: [[start, end], ...], or None if it never touches them."""
        curves = [self.curves[n, IS_ACTIVE] for n in nodes if (n, IS_ACTIVE) in self.curves]
        if not all(n.active for n in nodes if (n, IS_ACTIVE) not in self.curves):
            return []
        if not curves:
            return None
        times = sorted({0} | {max(key[0], 0) for c in curves for key in c})
        windows = []
        for start, end in zip(times, times[1:] + [1e9]):
            if all([key for key in c if key[0] <= start][-1][4] > 0.5 for c in curves):
                if windows and windows[-1][1] == start:
                    windows[-1][1] = end
                else:
                    windows.append([start, end])
        return windows

    def toggles(self):
        """Objects the closeup switches with EnableObject and DisableObject events: {node: [rig, number]}."""
        found = {}
        for rig in self.nodes:
            part = rig.parts.get('SpineEventToggleObjects')
            if part and 'SkeletonAnimation' in rig.parts:
                for number, pointer in enumerate(self.game.tree(part)['toggleObjects']):
                    target = self.node(self.game.deref(part, pointer))
                    if target:
                        found[target] = [rig.name.lower(), number]
        return found

    def spawned(self, places):
        """Link effects that the particles of another effect give birth to. They never start by themselves."""
        nodes = {n.parts['ParticleSystem'].path_id: n for n in self.nodes if 'ParticleSystem' in n.parts}
        for node in nodes.values():
            module = self.game.tree(node.parts['ParticleSystem'])['SubModule']
            for entry in module['subEmitters'] if module['enabled'] else []:
                child = nodes.get(entry['emitter']['m_PathID'])
                if child not in places:
                    continue
                own = places[child][1]
                source = own.setdefault('from', [])
                if node not in places:
                    continue  # The parent is not in the scene, so nothing is born.
                parent = places[node][1]
                same = (parent['rig'], parent['bone']) == (own['rig'], own['bone'])
                if entry['type'] != 0 or entry['properties'] & ~6 not in (0, ~6) or not same:
                    self.unsupported.add(f"sub-emitter {entry['type']}/{entry['properties']}")
                    continue
                # Takes the parent's own coordinates to the child's.
                back = undo(own['matrix'])
                if back is None:
                    continue
                source.append({'system': places[node][0], 'matrix': multiply(back, parent['matrix']),
                               'chance': entry.get('emitProbability', 1), 'size': bool(entry['properties'] & 2),
                               'turn': bool(entry['properties'] & 4),
                               # Everything is handed down: colour and time left to live as well.
                               **({'all': True} if entry['properties'] == -1 else {})})

    def particles(self, gravity=False):
        result, places = [], {}
        toggles = self.toggles()
        for node in self.nodes:
            flat = 'MeshRenderer' in node.parts and not {'ParticleSystem', 'SkeletonAnimation'} & set(node.parts)
            if 'ParticleSystem' not in node.parts and not flat:
                continue
            chain = node.chain()
            # The event's object starts switched off, so its own state does not count.
            switched = next((n for n in reversed(chain) if n in toggles), None)
            controlled = next((n for n in reversed(chain) if n in self.windows), None)
            if controlled:
                windows = self.windows[controlled]
                if not all(n.active for n in chain[chain.index(controlled) + 1:]):
                    continue
            rig = next((n for n in chain if 'SkeletonAnimation' in n.parts), None)
            if switched:
                if not all(n.active for n in chain if n is not switched):
                    continue
                windows = None
            elif not controlled:
                # The rig's own switching is handled where the rig is drawn.
                split = chain.index(rig) + 1 if rig else 0
                windows = self.shown(chain[split:])
                if windows == [] or not all(n.active or (n, IS_ACTIVE) in self.curves for n in chain[:split]):
                    continue
            bone = next((n for n in reversed(chain) if 'SkeletonUtilityBone' in n.parts), None)
            if flat:
                renderer = node.parts['MeshRenderer']
                if 'MeshFilter' not in node.parts or not self.game.tree(renderer)['m_Enabled']:
                    continue
            else:
                data = self.game.tree(node.parts['ParticleSystem'])
                renderer = node.parts.get('ParticleSystemRenderer')
                if renderer is None or not (data['EmissionModule']['enabled']):
                    continue
            material = self.material(renderer)
            if material is None and gravity and not flat and data['SubModule']['enabled']:
                # Not seen itself, but others are born from its particles.
                material = {'shader': 'none', 'queue': 3000, 'values': {}, 'textures': {}, 'colour': [1]*4, 'tint': '_Color', 'exact': False}
            if material is None:
                continue
            settings = still(self.game.tree(renderer)) if flat else system(data, self.game.tree(renderer), self.unsupported)
            if settings['mode'] == 4:
                settings['mesh'] = self.mesh(node.parts['MeshFilter'] if flat else renderer, 'dotted' in material)
                if not settings['mesh']:
                    if flat:
                        self.unsupported.add('plain mesh of a built-in shape')
                    continue
            tint = material.pop('tint')
            if 'trail' in settings:
                # Without a second material Unity draws no ribbon.
                ribbon = self.material(renderer, 1)
                if ribbon:
                    settings['trail']['material'] = {k: v for k, v in ribbon.items() if k not in ('tint', 'exact')}
                else:
                    del settings['trail']
            local = chain[chain.index(bone or rig or self.root) + 1:] if (bone or rig) else chain[1:]
            if gravity:
                # An opening animation, then perhaps an endless one.
                opening, sway = self.sway(local, tint, 0), self.sway(local, tint, -1)
                if sway:
                    settings['sway'] = {**sway, 'first': opening} if opening and opening.get('once') and not sway.get('once') else sway
            elif flat and (sway := self.sway(local, tint)) is not None:
                if not sway:
                    # Shown standing still it could be wrong the whole time, so rather leave it out.
                    self.unsupported.add('plain mesh with its own animation')
                    continue
                settings['sway'] = sway
            # Bursts keep their shape and rise with gravity. Other effects stay as they are.
            burst = bool(material.pop('exact') or switched) and not flat
            if burst:
                # Gravity pulls down in the world however the emitter is turned; bubbles have it negative.
                settings['lift'] = -data['InitialModule']['gravityModifier']['scalar'] * 9.81 / 2
            if all((node, channel(tint, i)) in self.curves for i in range(3)):
                settings['shade'] = [self.curves[node, channel(tint, i)] for i in range(3)]
            settings.update(name=node.name, material=material, windows=windows, matrix=combine(local),
                            own=node.scale, rig=rig.name.lower() if rig else None,
                            bone=bone.name if bone else None, toggle=toggles.get(switched), burst=burst)
            if gravity:
                settings['node'] = node
                if not flat and (along := data['EmissionModule']['rateOverDistance']['scalar']):
                    settings['along'] = along  # Particles for each unit of the world its source moves.
                # How likely each particle is to be mirrored, sideways and upside down.
                if not flat and any(flips := [self.game.tree(renderer)['m_Flip'][a] for a in 'xy']):
                    settings['flips'] = flips
                weight = data['InitialModule']['gravityModifier'] if not flat else None
                if weight and weight['minMaxState'] == 3 and (weight['scalar'] or weight['minScalar']):  # Every particle gets its own.
                    settings['lift'] = {'r': [-weight[side]*9.81/2 for side in ('minScalar', 'scalar')]}
                elif weight and weight['scalar']:
                    settings['lift'] = -weight['scalar']*9.81/2
            places[node] = len(result), settings
            result.append(settings)
        self.spawned(places)
        return result

    def grade(self, volume):
        """The colour grading that is always on, worked out as Unity does: [lift, gamma, gain], each red, green, blue."""
        tree = self.game.tree(volume)
        profile = self.game.follow(volume, 'sharedProfile')
        if tree['weight'] < 1 or not profile:
            return None
        for pointer in self.game.tree(profile)['components']:
            effect = self.game.deref(profile, pointer)
            wheel = self.game.tree(effect) if effect else {}
            if 'lift' not in wheel or not wheel['active']:
                continue
            def balance(name, strength, base):
                value = wheel[name]['m_Value'] if wheel[name]['m_OverrideState'] else dict(x=1, y=1, z=1, w=0)
                rgb = [strength*(v/12.92 if v <= 0.04045 else ((v + 0.055)/1.055)**2.4) for v in (value[a] for a in 'xyz')]
                grey = 0.2126729*rgb[0] + 0.7151522*rgb[1] + 0.0721750*rgb[2]
                return [v - grey + base + value['w'] for v in rgb]
            return [balance('lift', 0.15, 0), [1/max(v, 1e-3) for v in balance('gamma', 0.8, 1)], balance('gain', 0.8, 1)]
        return None

    def export(self, models):
        self.timeline()
        rigs = [n for n in self.nodes if 'SkeletonAnimation' in n.parts]
        home = next((r for r in rigs if r.name.lower() in models), None)
        if not home:
            return None
        data = {'rigs': {}, 'overlays': [], 'volumes': []}
        for rig in rigs:
            world = combine(rig.chain()[1:])
            starts = sorted(s for n, s, _ in self.clips if n is rig)
            ends = [e for n, _, e in self.clips if n is rig]
            queues, plain, keyed = {}, False, {}
            renderer = rig.parts.get('MeshRenderer')
            sources = [(renderer, self.game.tree(renderer)['m_Materials'])] if renderer else []
            # The renderer lists only the pages the closeup starts with; the atlas knows them all.
            skeleton = self.game.follow(rig.parts['SkeletonAnimation'], 'skeletonDataAsset')
            for pointer in self.game.tree(skeleton)['atlasAssets'] if skeleton else []:
                atlas = self.game.deref(skeleton, pointer)
                if atlas:
                    sources.insert(0, (atlas, self.game.tree(atlas).get('materials', [])))
            for source, pointer in [(source, p) for source, pointers in sources for p in pointers]:
                material = self.game.deref(source, pointer)
                if material:
                    tree = self.game.tree(material)
                    shader = self.game.follow(material, 'm_Shader')
                    if shader and self.game.tree(shader)['m_ParsedForm']['m_Name'] == 'Spine/Skeleton MX Standard':
                        plain = True
                    for key, value in tree['m_SavedProperties']['m_TexEnvs']:
                        page = self.game.deref(material, value['m_Texture'])
                        if key == '_MainTex' and page:
                            queue = tree['m_CustomRenderQueue']
                            queues[self.game.tree(page)['m_Name'].lower() + '.png'] = queue if queue >= 0 else 3000
                            if shader and self.game.tree(shader)['m_ParsedForm']['m_Name'].endswith('Chromakey Glow'):
                                keyed[self.game.tree(page)['m_Name'].lower() + '.png'] = green_screen(tree)
            info = data['rigs'][rig.name.lower()] = {
                'position': [world[0][3], world[1][3]], 'move': self.curves.get((rig, 1)),
                'start': starts[0] if starts else 0, 'end': max(ends) if ends else 0, 'queues': queues,
                # Newer rigs use a shader that takes layer colours as they are.
                'plain': plain,
                # When the game shows the rig, and its size next to the closeup's (x and y).
                'active': self.curves.get((rig, IS_ACTIVE)),
                'zoom': [scaled(self.curves.get((rig, 3)), rig, i, home.scale[i]) for i in (0, 1)]}
            if rig in self.idles and re.fullmatch(r'sc[0-9_]+', rig.name, re.I):
                info['idle'], info['idleStart'] = self.idles[rig]
            if keyed:  # Pages whose pure green stands for a glowing colour.
                info['keyed'] = keyed
        for node in self.nodes:
            sprite = node.parts.get('SpriteRenderer')
            if sprite and (node, ALPHA) in self.curves:
                tree = self.game.tree(sprite)
                colour = tree['m_Color']
                data['overlays'].append({'colour': [colour['r'], colour['g'], colour['b']],
                                         'alpha': self.curves[node, ALPHA],
                                         'active': self.curves.get((node, IS_ACTIVE))})
            volume = node.parts.get('Volume')
            if volume and (node, WEIGHT) not in self.curves and all(n.active for n in node.chain()):
                data['grade'] = self.grade(volume) or data.get('grade')
            if volume and (node, WEIGHT) in self.curves:
                profile = self.game.follow(volume, 'sharedProfile')
                for pointer in self.game.tree(profile)['components'] if profile else []:
                    effect = self.game.deref(profile, pointer)
                    tree = self.game.tree(effect) if effect else {}
                    entry = {'weight': self.curves[node, WEIGHT]}
                    if 'postExposure' in tree:
                        tint = tree['colorFilter']
                        entry['exposure'] = tree['postExposure']['m_Value'] if tree['postExposure']['m_OverrideState'] else 0
                        entry['filter'] = [tint['m_Value'][a] for a in 'rgb'] if tint['m_OverrideState'] else [1, 1, 1]
                    elif 'gaussianMaxRadius' in tree:
                        entry['blur'] = tree['gaussianMaxRadius']['m_Value']
                    else:
                        continue
                    data['volumes'].append(entry)
        data['systems'] = self.particles()
        return clean(data)


def green_screen(material):
    """Spine/Skeleton MX Standard Chromakey Glow: [the glowing colour in linear light, threshold, smoothness]."""
    saved = material['m_SavedProperties']
    number, colour = dict(saved['m_Floats']), dict(saved['m_Colors'])['_MainColor']
    # A noise picture, white where there is none, only makes the glow flicker a little. Its middle does as well.
    noise = any(name == '_NoiseTex' and value['m_Texture']['m_PathID'] for name, value in saved['m_TexEnvs'])
    strength = 100*number['_NoiseIntensity'] + (0.5 if noise else 1)
    rgb = [strength*(v/12.92 if v <= 0.04045 else ((v + 0.055)/1.055)**2.4) for v in (colour[a] for a in 'rgb')]
    return [rgb, number['_Threshold'], number['_Smoothness']]


def scaled(curves, node, axis, unit):
    """One axis of a node's scale over time, as a multiple of unit."""
    keys = curves[axis] if curves else [[-1, 0, 0, 0, node.scale[axis]]]
    return [[key[0]] + [v/unit for v in key[1:]] for key in keys]


def extra_backgrounds(game, rigs, folder=out):
    """Some background rigs (Hoshino's aquarium) use a separate *_background atlas."""
    layers = {}
    for name in rigs:
        if not re.fullmatch(r'[a-z0-9_-]+_background', name):
            continue
        texts, textures = {}, {}
        for obj in game.objects.values():
            if obj.type.name not in ('TextAsset', 'Texture2D'):
                continue
            asset = obj.read()
            key = asset.m_Name.lower()
            if key in (name+'.skel', name+'.atlas'):
                texts[key] = asset.m_Script.encode('utf-8', 'surrogateescape')
            elif obj.type.name == 'Texture2D' and key.startswith(name):
                textures[key] = asset
        if len(texts) != 2:
            raise ValueError(f'Missing background rig {name}')
        pages = [line.strip().lower()[:-4] for line in texts[name+'.atlas'].decode().splitlines()
                 if line.strip().lower().endswith('.png')]
        for page in pages:
            if not re.fullmatch(r'[a-z0-9_-]+', page):
                raise ValueError(f'Unexpected page {page}')
            textures[page].image.save(folder/(page+'.webp'), quality=94, method=2)
        for filename, content in texts.items():
            (folder/filename).write_bytes(content)
        layers[name] = {'pages': pages}
    return layers


def export_bundle(path, index, models, folder=out):
    """Export every directed scene in one prefab bundle. Returns {closeup rig: file}."""
    probe = load_bundle(path)
    if not any(o.type.name == 'PlayableDirector' for o in probe.objects):
        return {}
    game = Game(path, index)
    own = {o.assets_file.name for o in probe.objects}
    done = {}
    for transform in [o for o in game.objects.values() if o.type.name in ('Transform', 'RectTransform')]:
        if transform.assets_file.name not in own or game.follow(transform, 'm_Father'):
            continue
        prefab = Node(game, transform)
        directors = [n.parts['PlayableDirector'] for n in prefab.walk() if 'PlayableDirector' in n.parts]
        if not directors:
            continue
        try:
            scene = Scene(game, prefab, directors[0], folder)
            data = scene.export(models)
        except Exception as error:
            print('Skipping effects of', prefab.name, repr(error), flush=True)
            continue
        if not data:
            continue
        closeup = next((n for n in data['rigs'] if n in models), None)
        if not closeup:
            continue
        file = f'fx_{closeup}.json'
        if not scene.clips and (folder/file).is_file():
            continue  # Two prefabs share this rig. The one with an opening counts.
        if layers := extra_backgrounds(game, data['rigs'], folder):
            data['backgrounds'] = layers
        (folder/file).write_text(json.dumps(data, separators=(',', ':')))
        done[closeup] = file
        if scene.unsupported:
            print(f'{prefab.name}: not reproduced yet: {", ".join(sorted(scene.unsupported))}', flush=True)
    return done


def main(gallery):
    models = {entry['model'] for entry in json.loads(gallery.read_text(encoding='utf-8'))
              if re.fullmatch(r'[a-z0-9_-]+', entry['model'])}
    out.mkdir(parents=True, exist_ok=True)
    index = cab_index()
    scenes = {}
    paths = sorted(root.glob('*/Windows/uis-03_scenario-01_background-*.bundle'))
    for number, path in enumerate(paths, 1):
        try:
            scenes.update(export_bundle(path, index, models))
        except Exception as error:
            print('Skipping', path.name, repr(error), flush=True)
        if number % 50 == 0:
            print(f'Effects: checked {number}/{len(paths)}', flush=True)
    if not scenes:
        raise RuntimeError('No MemoLobby effects found for this library.')
    (out/'index.json').write_text(json.dumps(scenes, sort_keys=True))
    print(f'Found effects for {len(scenes)}/{len(models)} MemoLobbies')


if __name__ == '__main__':
    main(Path(sys.argv[1]) if len(sys.argv) > 1 else Path('Assets/lobbies/index.json'))

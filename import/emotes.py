"""Export the emotes that pop up beside a character's head in stories ("!", "...", a drop of sweat) with their sounds.

Reads the game, writes Assets/live/emotes.json, emote_*.png and emote_*.wav. Drawn by viewer/web/emotes.js."""
import json
import math

import UnityPy

from scene_fx import Game, Node, cab_index, out, root
from weather import decode

RATE = 60  # Samples per second, as in the game's own animations.
# NGUI's pivots, from the top left: where the point of a picture that is placed lies, from its left and top edge.
PIVOTS = [(x, y) for y in (0, 0.5, 1) for x in (0, 0.5, 1)]


def value(keys, time):
    """A Unity animation curve, held before its first and after its last key."""
    if time <= keys[0]['time']:
        return keys[0]['value']
    for a, b in zip(keys, keys[1:]):
        if time > b['time']:
            continue
        span = b['time'] - a['time']
        t = (time - a['time'])/span if span else 1
        def mix(p, m, n, q):
            if not (math.isfinite(m) and math.isfinite(n)):
                return p if t < 1 else q  # A step.
            return ((2*t**3 - 3*t*t + 1)*p + (t**3 - 2*t*t + t)*span*m + (3*t*t - 2*t**3)*q + (t**3 - t*t)*span*n)
        if isinstance(a['value'], dict):
            return {k: mix(a['value'][k], a['outSlope'][k], b['inSlope'][k], b['value'][k]) for k in a['value']}
        return mix(a['value'], a['outSlope'], b['inSlope'], b['value'])
    return keys[-1]['value']


def multiply(a, b):
    """Two flat transforms, as in CSS: x' = a x + c y + e, y' = b x + d y + f."""
    return [a[0]*b[0] + a[2]*b[1], a[1]*b[0] + a[3]*b[1], a[0]*b[2] + a[2]*b[3], a[1]*b[2] + a[3]*b[3],
            a[0]*b[4] + a[2]*b[5] + a[4], a[1]*b[4] + a[3]*b[5] + a[5]]


def place(position, rotation, scale):
    turn = 2*math.atan2(rotation['z'], rotation['w'])
    c, s = math.cos(turn), math.sin(turn)
    return [c*scale['x'], s*scale['x'], -s*scale['y'], c*scale['y'], position['x'], position['y']]


def atlas(game, widget, name, done):
    """Cut a picture out of the sheet it is on."""
    file = f'emote_{name.lower()}.png'
    if file not in done:
        sheet = game.follow(widget, 'mAtlas')
        tree = game.tree(sheet)
        spot = next(s for s in tree['mSprites'] if s['name'] == name)
        if any(spot[f'padding{side}'] for side in ('Left', 'Right', 'Top', 'Bottom')):
            print('Emote picture with a margin, which is left out:', name, flush=True)
        material = game.follow(sheet, 'material')
        texture = dict(game.tree(material)['m_SavedProperties']['m_TexEnvs'])['_MainTex']['m_Texture']
        image = game.deref(material, texture).read().image
        x, y = spot['x'], spot['y']
        image.crop((x, y, x + spot['width'], y + spot['height'])).save(out/file)
        done.add(file)
    return file


def widgets(node):
    """Everything below the animated object, with its path in the animation."""
    def walk(node, path):
        for child in node.children:
            here = f'{path}/{child.name}' if path else child.name
            yield here, child
            yield from walk(child, here)
    return list(walk(node, ''))


def export(game, prefab, done):
    stage = next(n for n in prefab.walk() if 'Animation' in n.parts)
    clip = game.tree(game.follow(stage.parts['Animation'], 'm_Animation'))
    curves = {}
    for kind in ('Position', 'Rotation', 'Scale'):
        for curve in clip[f'm_{kind}Curves']:
            curves[curve['path'], kind] = curve['curve']['m_Curve']
    for curve in clip['m_FloatCurves']:
        curves[curve['path'], curve['attribute']] = curve['curve']['m_Curve']
    if clip['m_EulerCurves'] or clip['m_CompressedRotationCurves']:
        print(prefab.name, 'turns in a way that is not reproduced', flush=True)
    length = max(keys[-1]['time'] for keys in curves.values())
    count = round(length*RATE)
    def state(path, node, time):
        tree = game.tree(node.parts['Transform'])
        get = lambda kind, usual: value(curves[path, kind], time) if (path, kind) in curves else usual
        flat = place(get('Position', tree['m_LocalPosition']), get('Rotation', tree['m_LocalRotation']),
                     get('Scale', tree['m_LocalScale']))
        alpha = get('mColor.a', game.tree(node.parts['UISprite'])['mColor']['a']) if 'UISprite' in node.parts else 1
        return flat, max(0, min(1, alpha))
    home = prefab.parts['Transform'], stage.parts['Transform']
    base = [1, 0, 0, 1, 0, 0]
    for part in home:
        tree = game.tree(part)
        base = multiply(base, place(tree['m_LocalPosition'], tree['m_LocalRotation'], tree['m_LocalScale']))
    nodes = dict(widgets(stage))
    parts = []
    for path, node in nodes.items():
        if 'UISprite' not in node.parts:
            continue
        sprite = node.parts['UISprite']
        tree = game.tree(sprite)
        frames = []
        for i in range(count + 1):
            flat, alpha = base, 1
            steps = path.split('/')
            for depth in range(len(steps)):
                key = '/'.join(steps[:depth + 1])
                own, seen = state(key, nodes[key], i/RATE)
                flat, alpha = multiply(flat, own), alpha*seen  # Children fade with their parent.
            a, b, c, d, x, y = flat
            frames.append([round(v, 4) for v in (a, -b, -c, d, x, -y, alpha)])  # y points down on a page.
        parts.append({'image': atlas(game, sprite, tree['mSpriteName'], done), 'size': [tree['mWidth'], tree['mHeight']],
                      'pivot': PIVOTS[tree['mPivot']], 'depth': tree['mDepth'], 'frames': frames})
    parts.sort(key=lambda part: part.pop('depth'))
    result = {'length': round(count/RATE, 4), 'parts': parts}
    source = prefab.parts.get('AudioSource')
    sound = source and game.follow(source, 'm_audioClip')
    wav = sound and decode(sound)
    if wav:
        name = prefab.name.lower().removeprefix('emoticon_')
        (out/f'emote_{name}.wav').write_bytes(wav)
        result['sound'] = {'file': f'emote_{name}.wav', 'volume': round(game.tree(source)['m_Volume'], 3)}
    else:
        print('No sound for', prefab.name, flush=True)
    return result


def main():
    out.mkdir(parents=True, exist_ok=True)
    index, found, done = cab_index(), {}, set()
    for path in sorted(root.glob('*/Windows/*uis-03_scenario-03_emoticon-*.bundle')):
        own = {o.assets_file.name for o in UnityPy.load(str(path)).objects if o.type.name == 'GameObject'}
        if not own:
            continue
        game = Game(path, index)
        for transform in [o for o in game.objects.values() if o.type.name == 'Transform']:
            if transform.assets_file.name not in own or game.follow(transform, 'm_Father'):
                continue
            prefab = Node(game, transform)
            if not prefab.name.lower().startswith('emoticon_'):
                continue
            try:
                found[prefab.name.lower().removeprefix('emoticon_')] = export(game, prefab, done)
            except Exception as error:
                print('Skipping', prefab.name, repr(error), flush=True)
    (out/'emotes.json').write_text(json.dumps(found, separators=(',', ':')))
    print(len(found), 'emotes')


if __name__ == '__main__':
    main()

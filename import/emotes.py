"""Export story emotes, short sound effects and character motion from the user's game.

The NGUI animation sampler is adapted from Moffein's Story-Archive PR #2.
"""
import json
import math
import re
import sys
from pathlib import Path
from threading import Lock

from scene_fx import Game, Node, animation, at, cab_index
from extract import load_bundle, root, tables

out = Path('Assets/emotes')

RATE = 60  # Samples per second, as in the game's own animations.
# NGUI stores sprite pivots in row order from top left to bottom right.
PIVOTS = [(x, y) for y in (0, 0.5, 1) for x in (0, 0.5, 1)]


def decode(clip):
    """Use FMOD's silent output, also on a headless server."""
    from fmod_toolkit.fmod import pyfmodex, SYSTEM_INSTANCES
    data = clip.read()
    key = data.m_Channels or 2, pyfmodex.flags.INIT_FLAGS.NORMAL
    if key not in SYSTEM_INSTANCES:
        system = pyfmodex.System()
        system.output = pyfmodex.enums.OUTPUTTYPE.NOSOUND_NRT
        system.init(*key, None)
        SYSTEM_INSTANCES[key] = system, Lock()
    return next((bytes(v) for v in data.samples.values() if bytes(v[:4]) == b'RIFF'), None)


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
    if not re.fullmatch('[a-z0-9_-]+', name.lower()):
        raise ValueError(f'Unexpected emote sprite {name}')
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


# Script commands and the corresponding clips in UIAnim_SC.
MOTIONS = {'jump': 'jump', 'flipping': 'hophop', 'greeting': 'greeting', 'shake_1': 'stiff',
           'shake_2': 'shake', 'falldownl': 'falldownl', 'falldownr': 'falldownr'}


def motion_css(game, clip, name):
    curves = animation(game, clip)
    x, y, _ = curves[0, 1]
    rotation, scale = curves.get((0, 2)), curves.get((0, 3))
    count = round(game.tree(clip)['m_MuscleClip']['m_StopTime'] * RATE)
    frames = []
    for frame in range(count + 1):
        t = frame / RATE
        dx, dy = at(x, t), at(y, t)
        angle = math.degrees(2 * math.atan2(at(rotation[2], t), at(rotation[3], t))) if rotation else 0
        tall = at(scale[1], t) if scale else 1
        # The controller blends back into idle over its last quarter-second.
        weight = 1 if name.startswith('fall') else min(1, (count-frame)/(RATE/4))
        move = f'translate({dx*weight/29.6:.5f}cqw,{-dy*weight/29.6:.5f}cqw)'
        frames.append(f'{frame*100/count:.5f}%{{transform:{move} rotate({-angle*weight:.3f}deg) scaleY({1+(tall-1)*weight:.5f})}}')
    return (f'#cast .actor.{name}{{animation:sc-{name} {count/RATE:.6f}s linear both}}\n'
            f'@keyframes sc-{name}{{' + ''.join(frames) + '}\n')


def export_motions(index):
    styles = {}
    for path in sorted(root.glob('*/Windows/*-uis-_mxcommon-*.bundle')):
        clips = [o for o in load_bundle(path).objects if o.type.name == 'AnimationClip'
                 and (o.peek_name() or '').lower().startswith('uiani_sc_char_')]
        if not clips:
            continue
        game = Game(path, index)
        for obj in clips:
            name = MOTIONS.get(obj.peek_name().lower().removeprefix('uiani_sc_char_'))
            if name:
                styles[name] = motion_css(game, obj, name)
        if len(styles) == len(MOTIONS):
            break
    if missing := set(MOTIONS.values()) - styles.keys():
        raise ValueError(f'Missing character motions: {sorted(missing)}')
    (out/'motions.css').write_text(''.join(styles.values()))


def main():
    out.mkdir(parents=True, exist_ok=True)
    index, found, done = cab_index(), {}, set()
    for path in sorted(root.glob('*/Windows/*uis-03_scenario-03_emoticon-*.bundle')):
        own = {o.assets_file.name for o in load_bundle(path).objects if o.type.name == 'GameObject'}
        if not own:
            continue
        game = Game(path, index)
        for transform in [o for o in game.objects.values() if o.type.name == 'Transform']:
            if transform.assets_file.name not in own or game.follow(transform, 'm_Father'):
                continue
            prefab = Node(game, transform)
            if not re.fullmatch('emoticon_[a-z0-9_-]+', prefab.name.lower()):
                continue
            try:
                found[prefab.name.lower().removeprefix('emoticon_')] = export(game, prefab, done)
            except Exception as error:
                print('Skipping', prefab.name, repr(error), flush=True)
    if not found:
        raise ValueError('No story emotes found in this installation.')
    (out/'index.json').write_text(json.dumps(found, separators=(',', ':'), allow_nan=False))
    export_motions(index)
    print(len(found), 'emotes')


if __name__ == '__main__':
    if '--tables' in sys.argv:
        tables(['Localize', 'LocalizeEtc', 'ScenarioCharacterName', 'ScenarioCharacterEmotion',
                'ScenarioBGName', 'ScenarioBGEffect', 'BGM','BGM_Global', 'ScenarioScript'])
    main()

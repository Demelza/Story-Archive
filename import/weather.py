"""Export the effects that story scripts lay over ordinary backgrounds (rain, dust, filters...) or set off at a
character (gunshots, glitches), and their sounds.

Reads the game, writes Assets/live/weather*. Each effect is a set of particle systems, drawn by viewer/web/weather.js."""
import json
from threading import Lock

import UnityPy

from scene_fx import Game, Node, Scene, cab_index, clean, out, root

LAYERS = ('AboveBg', 'AboveCharacter', 'AboveAll')


def layers(game, prefab):
    """What each object lies in front of: 0 the background, 1 the characters, 2 everything. Children follow their parent."""
    found = {}
    if control := prefab.parts.get('UIScenarioEffectDepthControl'):
        tree = game.tree(control)
        for number, name in enumerate(LAYERS):
            for pointer in tree[name]:
                if target := game.deref(control, pointer):
                    found[target.assets_file.name, target.path_id] = number
    def layer(node):
        own = found.get((node.object.assets_file.name, node.object.path_id))
        return own if own is not None else layer(node.parent) if node.parent else 0
    return layer


def sound(game, prefab):
    """The sound that starts with the effect: (clips to pick from, volume, whether it repeats, how it varies)."""
    if player := prefab.parts.get('AudioPlayer'):
        tree = game.tree(player)
        for data in tree['AudioSourceDatas'] if tree['PlayOnEnable'] else []:
            clips = [found for pointer in data['AudioClips'] if (found := game.deref(player, pointer))]
            if clips:
                # Heard from where the character stands, up to so many semitones higher.
                varied = {'placed': data['SpatialBlend'] > 0, 'higher': [data['RandomPitchMin'], data['RandomPitchMax']]}
                return clips, data['Volume'], bool(data['Loop']), varied
    source = prefab.parts.get('AudioSource')
    clip = source and game.follow(source, 'm_audioClip')
    if not clip:
        return None
    tree = game.tree(source)
    return [clip], tree['m_Volume'], bool(tree['Loop']), {}


def decode(clip):
    """The clip as a WAV file, without opening an audio device."""
    from fmod_toolkit.fmod import pyfmodex, SYSTEM_INSTANCES
    data = clip.read()
    key = (data.m_Channels or 2, pyfmodex.flags.INIT_FLAGS.NORMAL)
    if key not in SYSTEM_INSTANCES:
        system = pyfmodex.System()
        system.output = pyfmodex.enums.OUTPUTTYPE.NOSOUND_NRT
        system.init(*key, None)
        SYSTEM_INSTANCES[key] = (system, Lock())
    return next((bytes(v) for v in data.samples.values() if bytes(v[:4]) == b'RIFF'), None)


def handed(game, node, settings):
    """The particle's own numbers as its shader receives them. Unity packs them behind the texture coordinates."""
    renderer = game.tree(node.parts['ParticleSystemRenderer'])
    streams = [ord(s) if isinstance(s, str) else s for s in renderer['m_VertexStreams']]
    if 'custom' not in settings:
        return
    if not renderer['m_UseCustomVertexStreams'] or 34 not in streams:  # 34 and 38: both sets, four numbers each.
        del settings['custom']
    elif 5 not in streams and 'shades' not in settings:  # Without a second pair of coordinates all move up by two.
        numbers = settings['custom'][0] + (settings['custom'][1] if 38 in streams else [0]*4)
        settings['custom'] = [numbers[2:6], numbers[6:] + [0, 0]]


def export(game, prefab, name, burst=False):
    scene = Scene(game, prefab, None)
    scene.windows, scene.clips, scene.curves = {}, [], {}
    scene.exact = burst
    layer = layers(game, prefab)
    systems = scene.particles(gravity=True)
    for settings in systems:
        node = settings.pop('node')
        if burst:
            settings['apart'] = True  # Width and height are picked separately. Not yet checked for the others.
            if game.tree(node.parts['ParticleSystem'])['autoRandomSeed']:
                settings['seed'] = None  # Different every time.
        settings['layer'] = layer(node)
        if settings['layer'] == 2 and settings['material']['shader'] == 'multiply':
            settings['layer'] = 3  # Colours everything, text included. The player does that in a step of its own.
        if 'ParticleSystemRenderer' in node.parts:
            handed(game, node, settings)
    data = {'systems': systems}
    if heard := sound(game, prefab):
        clips, volume, loop, varied = heard
        files = []
        for number, clip in enumerate(clips):
            try:
                wav = decode(clip)
            except Exception as error:
                print('No sound for', name, repr(error), flush=True)
                continue
            if wav:
                files.append(f'weather_{name}{f"_{number + 1}" if number else ""}.wav')
                (out/files[-1]).write_bytes(wav)
        if files:
            data['sound'] = {'file': files[0], 'volume': volume, 'loop': loop and not burst, **varied}
            if files[1:]:
                data['sound']['others'] = files[1:]  # One of them is heard each time.
    (out/f'weather_{name}.json').write_text(json.dumps(clean(data), separators=(',', ':')))
    if scene.unsupported:
        print(f'{prefab.name}: not reproduced yet: {", ".join(sorted(scene.unsupported))}', flush=True)


def scanlines():
    """The strip that darkens characters on the radio in lines. It lies in the game's own resources, not in a bundle."""
    try:
        for obj in UnityPy.load(str(root.parents[2]/'resources.assets')).objects:
            if obj.type.name == 'Texture2D' and obj.peek_name() == 'tex_spine_scan_lines':
                obj.read().image.save(out/'scanlines.png')
                return
        print('No lines for characters on the radio', flush=True)
    except Exception as error:
        print('No lines for characters on the radio', repr(error), flush=True)


def main():
    out.mkdir(parents=True, exist_ok=True)
    scanlines()
    index, done = cab_index(), []
    for path in sorted(p for kind in ('bgfx', 'scenariofx') for p in root.glob(f'*/Windows/*effect-ui-{kind}-*.bundle')):
        try:
            own = {o.assets_file.name for o in UnityPy.load(str(path)).objects if o.type.name == 'GameObject'}
            if not own:
                continue
            game = Game(path, index)
        except Exception as error:
            print('Skipping', path.name, repr(error), flush=True)
            continue
        for transform in [o for o in game.objects.values() if o.type.name in ('Transform', 'RectTransform')]:
            if transform.assets_file.name not in own or game.follow(transform, 'm_Father'):
                continue
            prefab = Node(game, transform)
            name = prefab.name.lower().removeprefix('ui_fx_')
            # Swipes are drawn by the page itself.
            burst = name.startswith(('p_', 'nk_')) or name.endswith(('_touch', '_emotion'))
            if not burst and not name.startswith('bg_'):
                continue
            try:
                export(game, prefab, name, burst)
                done.append(name)
            except Exception as error:
                print('Skipping', prefab.name, repr(error), flush=True)
    (out/'weather.json').write_text(json.dumps(sorted(done)))
    print(len(done), 'background and character effects')


if __name__ == '__main__':
    main()

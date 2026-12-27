"""Keep playable Spine assets alongside the fallback Memorial Lobby stills."""
from concurrent.futures import ProcessPoolExecutor
import json
import os
from pathlib import Path
import shutil
import struct
from PIL import Image

source = Path('.import/memories')
dest = Path('Assets/lobbies')


def texture(page, folder=dest):
    with (source/(page+'.rgba')).open('rb') as stream:
        size = struct.unpack('<II', stream.read(8))
        image = Image.frombytes('RGBA', size, stream.read())
    image.save(folder/(page+'.webp'), quality=94, method=2)


def prepare_lobby(model, rigs, voices):
    # Some rigs emit both a sound path and a speech marker (sometimes
    # with a legacy alias) for the same recording at the same instant.
    audio = {}
    for info in rigs.values():
        for animation, clips in info['speech'].items():
            markers = {}
            for clip in clips:
                key = clip['key'].split('/')[-1]
                if key in voices:
                    markers[clip['time']] = key
            info['speech'][animation] = [
                {'key': key, 'time': t} for t, key in sorted(markers.items())
            ]
            for key in markers.values():
                audio[key] = voices[key]
    (dest/(model+'.json')).write_text(json.dumps({'rigs': rigs, 'voices': audio}))


def export():
    voices = json.loads((dest/'voices.json').read_text())
    pages = set()
    count = 0
    for home in sorted(source.glob('*_home.rig')):
        name = home.stem.removesuffix('_home')
        rigs = {}
        openings = sorted(p.stem for pattern in ('_scene_[0-9]*.rig', '_[0-9][0-9].rig')
                          for p in source.glob(name+pattern))
        for model in (name+'_bg', name+'bg_home', home.stem, name+'_scene', *openings):
            metadata = source/(model+'.rig')
            if not metadata.exists():
                continue
            info = json.loads(metadata.read_text())
            if not all((source/(p+'.rgba')).is_file() for p in info['pages']):
                print('Missing animation textures for', model, flush=True)
                continue
            for ext in ('.skel', '.atlas'):
                shutil.copyfile(source/(model+ext), dest/(model+ext))
            rigs[model] = info
            pages.update(info['pages'])
        if home.stem in rigs:
            prepare_lobby(home.stem, rigs, voices)
            count += 1
    print(f'Packing {count} Memorial Lobbies and {len(pages)} texture sheets', flush=True)
    with ProcessPoolExecutor(max_workers=min(os.cpu_count() or 2, 5)) as pool:
        for i, _ in enumerate(pool.map(texture, sorted(pages)), 1):
            if i % 100 == 0:
                print(f'Lobby textures {i}/{len(pages)}', flush=True)


if __name__ == '__main__':
    export()
